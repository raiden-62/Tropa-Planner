from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .db import Membership, TripRecord
from .domain import present
from .models import Trip


def membership(db: Session, trip_id: str, user_id: str, edit: bool = False):
    member = db.get(Membership, (trip_id, user_id))
    if member is None or db.get(TripRecord, trip_id) is None:
        raise HTTPException(404, "Поход не найден")
    if edit and member.role != "organizer":
        raise HTTPException(403, "Изменять план может только организатор")
    return member


def envelope(trip: Trip, member: Membership, db: Session):
    result = present(trip)
    result["access"] = {"role": member.role, "participant_id": member.participant_id, "can_edit": member.role == "organizer"}
    if member.role == "organizer":
        result["access"]["linked_participant_ids"] = list(db.scalars(select(Membership.participant_id).where(Membership.trip_id == trip.id)))
    if member.role != "organizer":
        for person in result["trip"]["participants"]:
            # The own profile is readable; other people's restrictions never leave the server.
            if person["id"] != member.participant_id:
                person.pop("exclusions", None)
                person["exclusions_hidden"] = True
        if any("исключённые" in warning for warning in result["summary"]["warnings"]):
            result["summary"]["warnings"] = [w for w in result["summary"]["warnings"] if "исключённые" not in w]
            result["summary"]["warnings"].append("В меню есть несовместимости с пищевыми ограничениями группы. Организатору нужно проверить план.")
    return result


def check_linked_participants(db: Session, trip: Trip):
    linked = set(db.scalars(select(Membership.participant_id).where(Membership.trip_id == trip.id)))
    if not linked.issubset({p.id for p in trip.participants}):
        raise HTTPException(409, "Нельзя удалить участника с доступом к походу. Управление исключением из группы будет добавлено отдельно.")
