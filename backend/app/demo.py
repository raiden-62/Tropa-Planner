import secrets
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy.orm import Session

from .access import MemberAccess
from .auth import database, guard_credentials, hasher, issue_session
from .db import Membership, TripRecord, User
from .models import Model
from .summer import ACCOUNTS, summer_trip

USER_PREFIX = "demo-login-"
router = APIRouter(prefix="/api/auth/demo", tags=["Демонстрация"])


def seed_demo(db: Session):
    for key, (name, _, _, _) in ACCOUNTS.items():
        user_id = USER_PREFIX + key
        if db.get(User, user_id) is None:
            db.add(User(id=user_id, name=name, email=f"{key}@tropa.example.test",
                        password_hash=hasher.hash(secrets.token_urlsafe(32))))
    db.flush()
    if db.get(TripRecord, "demo-login-summer") is not None:
        return
    trip = summer_trip()
    trip.version = 1
    db.add(TripRecord(id=trip.id, version=1, payload=trip.model_dump(mode="json"), updated_at=datetime.now(timezone.utc)))
    db.flush()
    for key, (_, _, participant_id, duties) in ACCOUNTS.items():
        user_id = USER_PREFIX + key
        db.add(Membership(trip_id=trip.id, user_id=user_id, participant_id=participant_id,
                          role="organizer" if key == "organizer" else "member"))
        if duties:
            db.flush()
            db.add(MemberAccess(trip_id=trip.id, user_id=user_id, duties=duties, grants=[]))


@router.get("")
def demo_accounts(request: Request):
    return {"accounts": [
        {"id": key, "name": name, "role": label} for key, (name, label, _, _) in ACCOUNTS.items()
    ] if request.app.state.demo_mode else []}


class DemoLogin(Model):
    account: Literal["organizer", "food", "finance", "medic", "repair", "member", "member2"]


@router.post("")
def demo_login(payload: DemoLogin, request: Request, response: Response, db: Session = Depends(database)):
    if not request.app.state.demo_mode:
        raise HTTPException(404, "Демонстрационный вход отключён")
    guard_credentials(request, db)
    user = db.get(User, USER_PREFIX + payload.account)
    if user is None:
        raise HTTPException(503, "Демонстрационный аккаунт недоступен")
    return issue_session(db, user, request, response)
