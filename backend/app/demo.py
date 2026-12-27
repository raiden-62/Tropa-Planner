import secrets
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy.orm import Session

from .access import MemberAccess
from .auth import database, guard_credentials, hasher, issue_session
from .db import Membership, TripRecord, User
from .expenses import ExpenseRecord
from .models import Model, Participant, Trip
from .presentation import PRESENTATION_TRIP_ID, presentation_expenses, presentation_trip
from .summer import ACCOUNTS, summer_trip

USER_PREFIX = "demo-login-"
router = APIRouter(prefix="/api/auth/demo", tags=["Демонстрация"])


def menu_test_trip() -> Trip:
    # Fictional dietary profiles with at least one common catalog option for every meal.
    diets = {
        "organizer": ("молоко", "Сухое молоко", "Гречневая каша с изюмом", "love", "13"),
        "food": ("орехи", "Орехи", "Рисовая каша с курагой", "love", "17"),
        "finance": ("глютен", "Макароны", "Картофель с сушёными грибами", "love", "14"),
        "medic": ("рыба", "Рыба", "Рис с чечевицей и овощами", "love", "15"),
        "repair": ("молоко", "Сыр", "Чечевичный суп", "love", "16"),
        "member": ("глютен", "Галеты", "Картофель с сушёными грибами", "dislike", "17"),
        "member2": ("орехи", "Шоколад тёмный", "Мюсли с фруктами без варки", "love", "18"),
    }
    participants = []
    for key, (name, role, participant_id, _) in ACCOUNTS.items():
        exclusion, allergen, dish, rating, question = diets[key]
        participants.append(Participant(
            id=participant_id, name=name, role=role, questionnaire_complete=True,
            exclusions=[exclusion],
            preferences=[
                {"kind": "product", "name": allergen, "rating": "allergy"},
                {"kind": "meal", "name": dish, "rating": rating},
            ],
            food_answers={question: {"rating": "eat"}},
        ))
    return Trip(id="demo-login-menu-test", title="menu creation test trip", start_date="2027-07-23",
                end_date="2027-07-25", participants=participants)


def seed_demo(db: Session):
    for key, (name, _, _, _) in ACCOUNTS.items():
        user_id = USER_PREFIX + key
        if db.get(User, user_id) is None:
            db.add(User(id=user_id, name=name, email=f"{key}@tropa.example.test",
                        password_hash=hasher.hash(secrets.token_urlsafe(32))))
    db.flush()
    for trip_id, create_trip in (
        ("demo-login-summer", summer_trip),
        ("demo-login-menu-test", menu_test_trip),
        (PRESENTATION_TRIP_ID, presentation_trip),
    ):
        if db.get(TripRecord, trip_id) is not None:
            continue
        trip = create_trip()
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
        if trip_id == PRESENTATION_TRIP_ID:
            people = {person.id: person.name for person in trip.participants}
            for expense in presentation_expenses(trip):
                payload = expense.model_dump(mode="json", exclude={"id", "version"})
                involved = set(expense.shares)
                if expense.payer is not None:
                    involved.add(expense.payer)
                db.add(ExpenseRecord(plan_id=trip.id, id=expense.id, author_id=USER_PREFIX + "finance",
                                     version=1, payload={**payload, "names": {pid: people[pid] for pid in involved}}))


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
