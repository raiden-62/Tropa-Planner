from datetime import date, datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from .access import envelope, membership
from .audit import record_event
from .auth import database, identity
from .db import Outing, TripRecord, User
from .models import Model, Trip, new_id
from .plan_state import assert_version, persist_trip, require_active
from .profile_models import Tickets


router = APIRouter(prefix="/api/trips/{trip_id}/outings", tags=["Выезды"])


def outing_records(db: Session, trip_id: str):
    return db.scalars(select(TripRecord).join(Outing, Outing.id == TripRecord.id)
                      .where(Outing.trip_id == trip_id).order_by(TripRecord.id)).all()


def outing_context(db: Session, trip_id: str) -> dict:
    root = db.get(TripRecord, trip_id)
    records = sorted(outing_records(db, trip_id), key=lambda row: (row.payload["start_date"], row.id))
    return {
        "trip_id": trip_id,
        "archived": root.payload.get("status") == "archived",
        "entries": [
            {"id": row.id, "title": row.payload["title"], "start_date": row.payload["start_date"], "end_date": row.payload["end_date"],
             "status": row.payload.get("status", "preparation")}
            for row in [root, *records]
        ],
    }


class OutingRoster(Model):
    participant_ids: list[str] = Field(min_length=1, max_length=40)

    @model_validator(mode="after")
    def unique_roster(self):
        if len(set(self.participant_ids)) != len(self.participant_ids):
            raise ValueError("Участники выезда должны быть уникальны")
        return self


class OutingInput(OutingRoster):
    title: str = Field(min_length=1, max_length=100)
    start_date: date
    end_date: date

    @model_validator(mode="after")
    def check_period(self):
        if not 0 <= (self.end_date - self.start_date).days < 30:
            raise ValueError("Укажите период выезда от 1 до 30 дней")
        return self


class RosterUpdate(OutingRoster):
    version: int = Field(ge=1)
    unassign: bool = False


def pick_people(group: Trip, keys: list[str]):
    people = {person.id: person for person in group.participants}
    if not set(keys).issubset(people):
        raise HTTPException(422, "Выберите участников из состава похода.")
    return [people[key].model_copy(deep=True, update={"tickets": Tickets()}) for key in keys]


def store_outing(db: Session, group_id: str, plan: Trip):
    plan.version = 1
    db.add(TripRecord(id=plan.id, version=1, payload=plan.model_dump(mode="json"), updated_at=datetime.now(timezone.utc)))
    db.flush()
    db.add(Outing(id=plan.id, trip_id=group_id))
    db.flush()


@router.post("", status_code=201)
def create_outing(trip_id: str, data: OutingInput, user: User = Depends(identity), db: Session = Depends(database)):
    root = db.get(TripRecord, trip_id, with_for_update=True)
    member = membership(db, trip_id, user.id, edit=True, group_only=True)
    group = Trip.model_validate(root.payload)
    require_active(group)
    plan = Trip(
        id=new_id(), title=data.title, region=group.region, start_date=data.start_date, end_date=data.end_date,
        participants=pick_people(group, data.participant_ids),
        carry_categories=group.carry_categories,
        utc_offset_minutes=group.utc_offset_minutes,
    )
    store_outing(db, trip_id, plan)
    record_event(db, trip_id, user, "outing_created", f"Создан выезд: {plan.title}")
    db.commit()
    return envelope(plan, member, db)


@router.put("/{outing_id}/roster")
def update_roster(trip_id: str, outing_id: str, data: RosterUpdate, user: User = Depends(identity), db: Session = Depends(database)):
    from .members import prune_participant

    member = membership(db, trip_id, user.id, edit=True, group_only=True)
    root = db.get(TripRecord, trip_id, with_for_update={"read": True}, populate_existing=True)
    group = Trip.model_validate(root.payload)
    require_active(group)
    registered = db.get(Outing, outing_id)
    if registered is None or registered.trip_id != trip_id:
        raise HTTPException(404, "Выезд не найден.")
    before = Trip.model_validate(db.get(TripRecord, outing_id).payload)
    require_active(before)
    assert_version(before, data.version)
    available = pick_people(group, data.participant_ids)
    after = before.model_copy(deep=True)
    wanted = set(data.participant_ids)
    for person in before.participants:
        if person.id not in wanted:
            prune_participant(after, person.id, data.unassign)
    current = {person.id: person for person in after.participants}
    after.participants = [current.get(person.id, person) for person in available]
    categories = {entry.id: entry for entry in after.carry_categories}
    for person in after.participants:
        category = categories.get(person.load_category, after.carry_categories[0])
        person.load_category = category.id
        person.load_factor = category.factor
    after = Trip.model_validate(after.model_dump())
    persist_trip(db, before, after, user, "outing_roster", "Изменён состав выезда")
    db.commit()
    return envelope(after, member, db)
