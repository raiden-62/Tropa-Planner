from datetime import date as CalendarDate
from decimal import Decimal
from fractions import Fraction
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import Field, field_validator
from sqlalchemy import JSON, Column, ForeignKey, Integer, String, delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .access import membership
from .audit import record_event
from .auth import database, identity
from .db import Base, Outing, TripRecord, User
from .models import Model, Trip
from .plan_state import require_active


class ExpenseRecord(Base):
    __tablename__ = "expenses"
    plan_id = Column(String(80), ForeignKey("trips.id"), primary_key=True)
    id = Column(String(80), primary_key=True)
    author_id = Column(String(80), ForeignKey("users.id"), nullable=False)
    version = Column(Integer, nullable=False)
    payload = Column(JSON, nullable=False)


Share = Annotated[Decimal, Field(ge=0, max_digits=10, decimal_places=4, allow_inf_nan=False)]


class ExpenseInput(Model):
    version: int = Field(default=0, ge=0)
    date: CalendarDate | None = None
    title: str = Field(default="", max_length=160)
    amount: int | None = Field(default=None, gt=0, le=100_000_000_00)
    payer: str | None = Field(default=None, max_length=80)
    shares: dict[str, Share] = Field(default_factory=dict, max_length=40)


class ExpenseChange(ExpenseInput):
    id: str = Field(pattern=r"^[a-f0-9]{32}$")


class ExpenseBatch(Model):
    changes: list[ExpenseChange] = Field(min_length=1, max_length=500)

    @field_validator("changes")
    @classmethod
    def unique_expenses(cls, changes):
        if len({item.id for item in changes}) != len(changes):
            raise ValueError("Указывайте каждый расход в пакете только один раз.")
        return changes


def split_cost(amount: int, shares: dict[str, Decimal]) -> dict[str, int]:
    weights = {person: Fraction(share) for person, share in shares.items() if share > 0}
    total = sum(weights.values())
    if not total:
        return {}
    exact = {person: amount * weight / total for person, weight in weights.items()}
    charges = {person: int(charge) for person, charge in exact.items()}
    remaining = amount - sum(charges.values())
    order = sorted(charges, key=lambda person: (charges[person] - exact[person], person))
    for person in order[:remaining]:
        charges[person] += 1
    return charges


def expense_posted(expense: ExpenseInput) -> bool:
    return bool(expense.title and expense.payer and expense.amount and any(share > 0 for share in expense.shares.values()))


router = APIRouter(prefix="/api/trips/{plan_id}/expenses", tags=["Расходы"])
CONFLICT = "Расход изменился. Обновите список перед сохранением."


def manages_expenses(db, member):
    from .access import MemberAccess
    access = db.get(MemberAccess, (member.trip_id, member.user_id))
    return member.role == "organizer" or bool(access and "finance" in access.duties)


def edit_context(db, plan_id, user):
    member = membership(db, plan_id, user.id)
    root = db.get(TripRecord, member.trip_id, with_for_update={"read": True}, populate_existing=True)
    require_active(Trip.model_validate(root.payload))
    record = db.get(TripRecord, plan_id, with_for_update={"read": True}, populate_existing=True)
    trip = Trip.model_validate(record.payload)
    require_active(trip)
    people = {person.id: person.name for person in trip.participants}
    if not manages_expenses(db, member) and member.participant_id not in people:
        raise HTTPException(403, "Вносить расходы могут участники этого выезда.")
    return member, people


@router.get("")
def list_expenses(plan_id: str, all_outings: bool = False, user: User = Depends(identity), db: Session = Depends(database)):
    member = membership(db, plan_id, user.id)
    root = db.get(TripRecord, member.trip_id)
    selected = db.get(TripRecord, plan_id)
    people = {row["id"]: row["name"] for row in selected.payload["participants"]}
    plan_ids = [plan_id]
    if all_outings:
        plan_ids = [root.id, *db.scalars(select(Outing.id).where(Outing.trip_id == root.id))]
    entries = []
    balances = {}
    recorded = posted = 0

    def balance(person, names):
        return balances.setdefault(person, {"name": people.get(person, names.get(person, person)), "paid": 0, "charged": 0})

    records = db.scalars(select(ExpenseRecord).where(ExpenseRecord.plan_id.in_(plan_ids))).all()
    for row in records:
        data = ExpenseInput.model_validate({key: value for key, value in row.payload.items() if key != "names"})
        amount = data.amount or 0
        recorded += amount
        charges = split_cost(amount, data.shares) if expense_posted(data) else {}
        names = row.payload.get("names", {})
        if charges:
            posted += amount
            balance(data.payer, names)["paid"] += amount
            for person, charge in charges.items():
                balance(person, names)["charged"] += charge
        entries.append({
            **data.model_dump(mode="json"), "version": row.version, "id": row.id, "plan_id": row.plan_id,
            "posted": bool(charges), "charges": charges, "names": names,
            "can_edit": manages_expenses(db, member) or row.author_id == user.id,
        })
    entries.sort(key=lambda entry: (entry["date"] or "", entry["id"]), reverse=True)
    for person in balances.values():
        person["balance"] = person["paid"] - person["charged"]
    return {
        "entries": entries, "balances": balances, "people": people,
        "recorded": recorded, "posted": posted, "draft": recorded - posted,
        "can_add": not all_outings and root.payload.get("status") != "archived"
        and selected.payload.get("status") != "archived"
        and (manages_expenses(db, member) or member.participant_id in people),
    }


@router.put("/{expense_id}")
def save_expense(plan_id: str, expense_id: str, data: ExpenseInput, user: User = Depends(identity), db: Session = Depends(database)):
    if len(expense_id) != 32 or any(ch not in "0123456789abcdef" for ch in expense_id):
        raise HTTPException(422, "Неверный ID расхода.")
    return save_expense_changes(plan_id, [(expense_id, data)], user, db, replayable=False)


@router.post("/batch")
def save_expense_batch(plan_id: str, data: ExpenseBatch, user: User = Depends(identity), db: Session = Depends(database)):
    return save_expense_changes(plan_id, [(change.id, change) for change in data.changes], user, db, replayable=True)


def prepare_expense(db, plan_id, member, people, user, expense_id, data, replayable):
    row = db.get(ExpenseRecord, (plan_id, expense_id))
    previous = row.payload if row else {}
    if row and row.author_id != user.id and not manages_expenses(db, member):
        raise HTTPException(403, "Можно изменять только свои расходы.")
    payload = data.model_dump(mode="json", exclude={"version", "id"})
    if data.version != (row.version if row else 0):
        if replayable and row and row.version == data.version + 1 and payload == {
            key: value for key, value in previous.items() if key != "names"
        }:
            return None
        raise HTTPException(409, CONFLICT)
    if not manages_expenses(db, member) and data.payer not in {None, member.participant_id, previous.get("payer")}:
        raise HTTPException(403, "Укажите себя как плательщика.")
    if data.payer is not None and data.payer not in people and data.payer != previous.get("payer"):
        raise HTTPException(422, "Плательщик должен участвовать в выезде.")
    if any(person not in people and str(share) != previous.get("shares", {}).get(person) for person, share in data.shares.items()):
        raise HTTPException(422, "Новые доли можно назначить только участникам выезда.")
    # Keep historical display names after roster changes.
    involved = set(data.shares) | ({data.payer} if data.payer else set())
    names = {person: people.get(person, previous.get("names", {}).get(person, person)) for person in involved}
    return row, {**payload, "names": names}


def save_expense_changes(plan_id, changes, user, db, *, replayable):
    member, people = edit_context(db, plan_id, user)
    prepared = []
    for expense_id, data in sorted(changes, key=lambda change: change[0]):
        write = prepare_expense(db, plan_id, member, people, user, expense_id, data, replayable)
        if write is not None:
            prepared.append((expense_id, data.version, *write))
    try:
        for expense_id, version, row, payload in prepared:
            if row is None:
                db.add(ExpenseRecord(plan_id=plan_id, id=expense_id, author_id=user.id, version=1, payload=payload))
            else:
                result = db.execute(update(ExpenseRecord).where(
                    ExpenseRecord.plan_id == plan_id, ExpenseRecord.id == expense_id, ExpenseRecord.version == version,
                ).values(payload=payload, version=version + 1))
                if result.rowcount != 1:
                    raise HTTPException(409, CONFLICT)
            record_event(db, plan_id, user, "expense_saved", "Сохранён расход")
        db.commit()
    except (HTTPException, IntegrityError) as issue:
        db.rollback()
        if isinstance(issue, HTTPException):
            raise
        raise HTTPException(409, CONFLICT) from issue
    return list_expenses(plan_id, False, user, db)


@router.delete("/{expense_id}", status_code=204)
def remove_expense(plan_id: str, expense_id: str, version: int, user: User = Depends(identity), db: Session = Depends(database)):
    member, _ = edit_context(db, plan_id, user)
    row = db.get(ExpenseRecord, (plan_id, expense_id))
    if row is None:
        raise HTTPException(404, "Расход не найден.")
    if row.author_id != user.id and not manages_expenses(db, member):
        raise HTTPException(403, "Можно удалять только свои расходы.")
    result = db.execute(delete(ExpenseRecord).where(
        ExpenseRecord.plan_id == plan_id, ExpenseRecord.id == expense_id, ExpenseRecord.version == version,
    ))
    if result.rowcount != 1:
        raise HTTPException(409, CONFLICT)
    record_event(db, plan_id, user, "expense_deleted", "Удалён расход")
    db.commit()
    return Response(status_code=204)
