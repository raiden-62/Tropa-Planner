from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field, model_validator
from sqlalchemy import JSON, Column, ForeignKey, Integer, String, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .access import membership
from .auth import database, identity
from .db import Base, TripRecord, User
from .models import Model, Trip
from .plan_state import require_active


class KitRecord(Base):
    __tablename__ = "personal_kits"
    plan_id = Column(String(80), ForeignKey("trips.id"), primary_key=True)
    participant_id = Column(String(80), primary_key=True)
    version = Column(Integer, nullable=False)
    payload = Column(JSON, nullable=False)


class KitItem(Model):
    id: str = Field(default_factory=lambda: uuid4().hex, pattern=r"^[a-zA-Z0-9_-]{1,80}$")
    title: str = Field(min_length=1, max_length=120)
    status: Literal["unchecked", "ready", "needed", "missing", "skip"] = "unchecked"
    quantity: int = Field(default=1, ge=1, le=999)
    unit_weight_g: int | None = Field(default=None, ge=0, le=100000)
    packed: bool = False
    note: str = Field(default="", max_length=500)

    @model_validator(mode="after")
    def packed_implies_ready(self):
        if self.status != "ready":
            self.packed = False
        return self


class KitInput(Model):
    version: int = Field(default=0, ge=0)
    actual_weight_g: int | None = Field(default=None, ge=0, le=100000)
    items: list[KitItem] = Field(default_factory=list, max_length=200)

    @model_validator(mode="after")
    def item_ids_unique(self):
        if len({item.id for item in self.items}) != len(self.items):
            raise ValueError("Идентификаторы вещей должны быть уникальны")
        return self


KIT_TEMPLATE = (
    ("pack", "Рюкзак", True, "80–100 л", "Переноска"),
    ("sleep", "Спальник", False, "1", "Сон"),
    ("mat", "Коврик", True, "1", "Сон"),
    ("boots", "Походная обувь", True, "1 пара", "Переходы"),
    ("rain", "Защита от дождя", True, "1", "Защита от осадков"),
    ("warm", "Тёплый слой", False, "1", "Утепление на стоянках"),
    ("socks", "Треккинговые носки", True, "2 пары", "Смена"),
    ("lamp", "Налобный фонарь", True, "1", "Освещение"),
    ("bottle", "Ёмкость для воды", True, "1", "Питьё в дороге"),
)


def starter_kit():
    return KitInput(items=[KitItem(id=key, title=title, quantity=2 if key == "socks" else 1)
                           for key, title, *_ in KIT_TEMPLATE])


def kit_summary(kit):
    ready = [item for item in kit.items if item.status == "ready"]
    return {
        "ready": len(ready), "total": sum(item.status != "skip" for item in kit.items),
        "weight_g": sum(item.quantity * item.unit_weight_g for item in ready if item.unit_weight_g is not None),
        "packed_g": sum(item.quantity * item.unit_weight_g for item in ready if item.packed and item.unit_weight_g is not None),
        "unknown": sum(item.unit_weight_g is None for item in ready),
    }


def deserialize(row, required=None):
    kit = KitInput.model_validate({**row.payload, "version": row.version}) if row else starter_kit()
    required = required or {}
    standard = {row[0] for row in KIT_TEMPLATE}
    present = {item.id for item in kit.items}
    for item in kit.items:
        original = item.id.removeprefix("required_")
        if item.id not in required and original in standard and original not in present:
            item.id = original
    kit.items = [i for i in kit.items if not i.id.startswith("required_") or i.id in required]
    existing = {item.id: item for item in kit.items}
    for key, title in required.items():
        original = key.removeprefix("required_")
        if key not in existing and original in standard and original in existing and original not in required:
            existing[original].id = key
            existing[original].title = title
            existing[key] = existing[original]
        elif key not in existing:
            kit.items.append(KitItem(id=key, title=title))
        else:
            existing[key].title = title
        if key in existing and existing[key].status == "skip":
            existing[key].status = "unchecked"
    return kit


router = APIRouter(prefix="/api/trips/{plan_id}/personal-kit", tags=["Личное снаряжение"])
CONFLICT = "Личный список изменился. Обновите его перед сохранением."


@router.get("")
def read_kit(plan_id: str, user: User = Depends(identity), db: Session = Depends(database)):
    member = membership(db, plan_id, user.id)
    plan = db.get(TripRecord, plan_id)
    group = db.get(TripRecord, member.trip_id)
    required = plan.payload.get("kit_requirements", {})
    roster = plan.payload["participants"]
    owns_kit = any(person["id"] == member.participant_id for person in roster)
    own = deserialize(db.get(KitRecord, (plan_id, member.participant_id)), required) if owns_kit else None
    readiness = []
    matrix = {}
    if member.role == "organizer":
        rows = {row.participant_id: row for row in db.scalars(select(KitRecord).where(KitRecord.plan_id == plan_id))}
        template_ids = {row[0] for row in KIT_TEMPLATE} | set(required)
        for person in roster:
            kit = deserialize(rows.get(person["id"]), required)
            readiness.append({"id": person["id"], "name": person["name"], **kit_summary(kit)})
            matrix[person["id"]] = {item.id: {
                "status": item.status, "quantity": item.quantity, "packed": item.packed,
                "weight_g": item.quantity * item.unit_weight_g if item.unit_weight_g is not None else None,
            } for item in kit.items if item.id in template_ids}
    return {
        "own": own, "summary": kit_summary(own) if own else None, "group": readiness,
        "template": [{"id": key, "title": title, "weekend": weekend, "norm": norm, "purpose": purpose}
                     for key, title, weekend, norm, purpose in KIT_TEMPLATE if "required_" + key not in required] + [dict(id=k, title=v, weekend=True, norm="1", purpose="Обязательно") for k,v in required.items()],
        "matrix": matrix,
        "can_edit": owns_kit and plan.payload.get("status") != "archived" and group.payload.get("status") != "archived",
    }


@router.put("")
def save_kit(plan_id: str, data: KitInput, user: User = Depends(identity), db: Session = Depends(database)):
    member = membership(db, plan_id, user.id)
    group = db.get(TripRecord, member.trip_id, with_for_update={"read": True}, populate_existing=True)
    require_active(Trip.model_validate(group.payload))
    record = db.get(TripRecord, plan_id, with_for_update={"read": True}, populate_existing=True)
    trip = Trip.model_validate(record.payload)
    require_active(trip)
    actual = {item.id: item.title for item in data.items if item.status != "skip"}
    if any(actual.get(key) != title for key, title in trip.kit_requirements.items()):
        raise HTTPException(422, "Обязательные вещи нельзя пропускать, удалять или переименовывать.")
    participant = member.participant_id
    if not any(person.id == participant for person in trip.participants):
        raise HTTPException(403, "Личный список доступен участникам этого выезда.")
    row = db.get(KitRecord, (plan_id, participant))
    if data.version != (row.version if row else 0):
        raise HTTPException(409, CONFLICT)
    payload = data.model_dump(mode="json", exclude={"version"})
    try:
        if row is None:
            db.add(KitRecord(plan_id=plan_id, participant_id=participant, version=1, payload=payload))
        else:
            result = db.execute(update(KitRecord).where(KitRecord.plan_id == plan_id,
                KitRecord.participant_id == participant, KitRecord.version == data.version,
            ).values(payload=payload, version=data.version + 1))
            if result.rowcount != 1:
                raise HTTPException(409, CONFLICT)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, CONFLICT)
    return read_kit(plan_id, user, db)
