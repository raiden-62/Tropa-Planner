from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field
from sqlalchemy.orm import Session

from .access import envelope, membership
from .auth import database, identity
from .calendar_models import Attendance, CalendarEvent, EventSpec
from .db import TripRecord, User
from .models import Model, Trip
from .plan_state import assert_version, persist_trip, require_active


router = APIRouter(prefix="/api/trips/{trip_id}/calendar", tags=["Календарь"])


class EventInput(EventSpec):
    version: int = Field(ge=1)


class AttendanceInput(Model):
    version: int = Field(ge=1)
    attending: Attendance | None


def current_trip(db, trip_id, version):
    before = Trip.model_validate(db.get(TripRecord, trip_id).payload)
    require_active(before)
    assert_version(before, version)
    return before


def save_event(trip_id, event_id, data, user, db):
    actor = membership(db, trip_id, user.id, edit=True, group_only=True)
    before = current_trip(db, trip_id, data.version)
    after = before.model_copy(deep=True)
    if event_id is None:
        if len(before.calendar) >= 100:
            raise HTTPException(422, "Достигнут предел количества событий.")
        after.calendar.append(CalendarEvent(**data.model_dump(exclude={"version"})))
    else:
        found = next((event for event in after.calendar if event.id == event_id), None)
        if found is None:
            raise HTTPException(404, "Событие не найдено.")
        fields = data.model_dump(exclude={"version"})
        if (found.start_on, found.end_on, found.alternate_on) != (data.start_on, data.end_on, data.alternate_on):
            fields["responses"] = {}
        after.calendar = [event.model_copy(update=fields) if event.id == event_id else event for event in after.calendar]
    persist_trip(db, before, after, user, "calendar_updated", "Сохранено событие календаря")
    db.commit()
    return envelope(after, actor, db)


@router.post("")
def create_event(trip_id: str, data: EventInput, user: User = Depends(identity), db: Session = Depends(database)):
    return save_event(trip_id, None, data, user, db)


@router.put("/{event_id}")
def update_event(trip_id: str, event_id: str, data: EventInput, user: User = Depends(identity), db: Session = Depends(database)):
    return save_event(trip_id, event_id, data, user, db)


@router.delete("/{event_id}")
def remove_event(trip_id: str, event_id: str, version: int, user: User = Depends(identity), db: Session = Depends(database)):
    actor = membership(db, trip_id, user.id, edit=True, group_only=True)
    before = current_trip(db, trip_id, version)
    after = before.model_copy(update={"calendar": [event for event in before.calendar if event.id != event_id]})
    if len(after.calendar) == len(before.calendar):
        raise HTTPException(404, "Событие не найдено.")
    persist_trip(db, before, after, user, "calendar_updated", "Удалено событие календаря")
    db.commit()
    return envelope(after, actor, db)


@router.post("/{event_id}/attendance")
def update_attendance(trip_id: str, event_id: str, data: AttendanceInput, user: User = Depends(identity), db: Session = Depends(database)):
    actor = membership(db, trip_id, user.id, group_only=True)
    before = current_trip(db, trip_id, data.version)
    after = before.model_copy(deep=True)
    event = next((row for row in after.calendar if row.id == event_id), None)
    if event is None:
        raise HTTPException(404, "Событие не найдено.")
    if data.attending == "alternate" and event.alternate_on is None:
        raise HTTPException(422, "У события одна дата.")
    if data.attending is None:
        event.responses.pop(actor.participant_id, None)
    else:
        event.responses[actor.participant_id] = data.attending
    persist_trip(db, before, after, user, "calendar_attendance", "Участник отметил участие в событии")
    db.commit()
    return envelope(after, actor, db)
