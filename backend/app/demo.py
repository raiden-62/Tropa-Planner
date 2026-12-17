import secrets
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import HttpUrl
from sqlalchemy.orm import Session

from .access import MemberAccess
from .auth import database, guard_credentials, hasher, issue_session
from .db import Membership, TripRecord, User
from .domain import cargo, demo_trip, distribute, generate
from .equipment import EquipmentRules
from .food import shopping_rows
from .food_models import PurchaseSettings
from .models import FoodPacking, Model, Trip
from .outings import store_outing

ACCOUNTS = {
    "organizer": ("Алексей", "Организатор", "p0", []),
    "food": ("Мария", "Завпит", "p1", ["food_lead"]),
    "member": ("София", "Участник", "p5", []),
}
USER_PREFIX = "demo-login-"
router = APIRouter(prefix="/api/auth/demo", tags=["Демонстрация"])


def demo_trips():
    hiking = demo_trip()
    hiking.id = "demo-login-khibiny"
    hiking.title = "Хибины · учебный поход"
    hiking.route_url = HttpUrl("https://www.openstreetmap.org/#map=10/67.72/33.78")
    hiking.notes = (
        "Учебный маршрут: старт в долине → ночёвка у ручья → переход через перевал → "
        "две стоянки в долине → выход к дороге. Точки условные. "
        "На карте показан район похода."
    )
    hiking.season = "summer"
    for participant in hiking.participants:
        participant.questionnaire_complete = participant.id != "p5"
    for row in shopping_rows(hiking):
        hiking.purchase_settings[row["id"]] = PurchaseSettings(in_stock_g=0, buyer_id="p5")
    for index, row in enumerate(item for item in cargo(hiking) if item["kind"] == "food"):
        hiking.food_packing[row["id"]] = FoodPacking(
            packaging_g=row["packaging_g"], packer_id="p1", portioned=index < 5,
        )

    weekend = Trip(
        id="demo-login-ladoga", title="Ладога · учебный выход", region="Приладожье",
        start_date="2027-08-07", end_date="2027-08-07", overnights=0, season="summer", hot_meals="none",
        route_url="https://www.openstreetmap.org/#map=10/61.48/30.54",
        notes="Учебный маршрут: станция → берег озера → обед на стоянке → станция. На карте показан район выхода.",
        participants=[person.model_copy(deep=True) for person in hiking.participants if person.id in {"p0", "p1", "p5"}],
        equipment_rules=EquipmentRules(require_first_aid=False, require_repair=False),
    )
    return hiking, distribute(generate(weekend, "simple"))


def seed_demo(db: Session):
    for key, (name, _, _, _) in ACCOUNTS.items():
        user_id = USER_PREFIX + key
        if db.get(User, user_id) is None:
            db.add(User(id=user_id, name=name, email=f"{key}@tropa.example.test",
                        password_hash=hasher.hash(secrets.token_urlsafe(32))))
    db.flush()
    hiking, weekend = demo_trips()
    new_group = db.get(TripRecord, hiking.id) is None
    for trip in (hiking, weekend):
        if db.get(TripRecord, trip.id) is not None:
            continue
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
    training = weekend.model_copy(update={"id": "demo-login-khibiny-training", "title": "Хибины · тренировочный выезд"})
    if new_group:
        store_outing(db, hiking.id, training)


@router.get("")
def demo_accounts(request: Request):
    return {"accounts": [
        {"id": key, "name": name, "role": label} for key, (name, label, _, _) in ACCOUNTS.items()
    ] if request.app.state.demo_mode else []}


class DemoLogin(Model):
    account: Literal["organizer", "food", "member"]


@router.post("")
def demo_login(payload: DemoLogin, request: Request, response: Response, db: Session = Depends(database)):
    if not request.app.state.demo_mode:
        raise HTTPException(404, "Демонстрационный вход отключён")
    guard_credentials(request, db)
    user = db.get(User, USER_PREFIX + payload.account)
    if user is None:
        raise HTTPException(503, "Демонстрационный аккаунт недоступен")
    return issue_session(db, user, request, response)
