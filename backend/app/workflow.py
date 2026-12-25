from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import Field, ValidationError
from sqlalchemy import JSON, Column, DateTime, ForeignKey, String, delete, select
from sqlalchemy.orm import Session

from .access import delete_access_data, envelope, membership, permissions_for, require_permission
from .audit import AuditEvent
from .auth import database, identity, utc
from .db import Base, Invitation, InvitationDetails, Membership, MigrationBackup, Outing, TripRecord, User
from .domain import cargo
from .expenses import ExpenseInput, ExpenseRecord, expense_posted
from .medical import MedicalRecord
from .models import FoodPacking, Gear, Model, Trip, new_id
from .personal_kit import KitRecord, deserialize, kit_summary
from .plan_state import assert_version, persist_trip, require_active
from .workflow_state import plan_tasks, readiness


class ChangeSuggestion(Base):
    __tablename__ = "change_suggestions"
    id = Column(String(80), primary_key=True)
    trip_id = Column(String(80), ForeignKey("trips.id"), nullable=False, index=True)
    author = Column(String(80), nullable=False)
    section = Column(String(20), nullable=False)
    item_id = Column(String(80), nullable=False)
    baseline = Column(JSON, nullable=False)
    changes = Column(JSON, nullable=False)
    reason = Column(String(500), nullable=False)
    status = Column(String(20), nullable=False)
    decision_comment = Column(String(500), nullable=False, default="")
    created_at = Column(DateTime(timezone=True), nullable=False)


router = APIRouter(prefix="/api/trips/{trip_id}", tags=["Подготовка"])


class VersionInput(Model):
    version: int = Field(ge=1)


class StatusInput(VersionInput):
    status: Literal["preparation", "finalized", "ready", "archived"]


def trip_document(db, trip_id):
    return Trip.model_validate(db.get(TripRecord, trip_id).payload)


@router.get("/preparation")
def preparation(trip_id: str, request: Request, user: User = Depends(identity), db: Session = Depends(database)):
    member = membership(db, trip_id, user.id)
    trip = trip_document(db, trip_id)
    organizer = member.role == "organizer"
    people = [person for person in trip.participants if organizer or person.id == member.participant_id]
    ids = [person.id for person in people]
    kits = {record.participant_id: record for record in db.scalars(select(KitRecord).where(
        KitRecord.plan_id == trip_id, KitRecord.participant_id.in_(ids),
    ))}
    medical_available = request.app.state.medical_enabled and member.trip_id == trip_id
    medical = dict(db.execute(select(MedicalRecord.participant_id, MedicalRecord.submitted).where(
        MedicalRecord.trip_id == trip_id, MedicalRecord.participant_id.in_(ids),
    )).all()) if medical_available else {}
    members = [person.id for person in trip.participants]
    rows = []
    for person in people:
        kit = kit_summary(deserialize(kits.get(person.id), trip.kit_requirements))
        tasks = [todo for todo in trip.todos if person.id in todo.targets(members)]
        submitted = medical.get(person.id)
        food_draft = bool(person.food_answers or person.preferences or person.preference_comment or person.exclusions)
        rows.append({
            "id": person.id, "name": person.name, "profile": person.profile.ready(),
            "food": "submitted" if person.questionnaire_complete else "draft" if food_draft else "empty",
            "medical": ("submitted" if submitted else "draft" if submitted is False else "empty") if medical_available else None,
            "kit": {"done": kit["ready"], "total": kit["total"]},
            "todos": {"done": sum(todo.statuses.get(person.id) == "done" for todo in tasks), "total": len(tasks)},
        })
    draft_count = None
    if organizer:
        drafts = db.scalars(select(ExpenseRecord.payload).where(ExpenseRecord.plan_id == trip_id))
        draft_count = sum(not expense_posted(ExpenseInput.model_validate({key: value for key, value in draft.items() if key != "names"}))
                          for draft in drafts)
    return {"rows": rows, "draft_expenses": draft_count}


@router.post("/status")
def set_status(trip_id: str, data: StatusInput, user: User = Depends(identity), db: Session = Depends(database)):
    member = membership(db, trip_id, user.id, edit=True)
    before = trip_document(db, trip_id)
    assert_version(before, data.version)
    after = before.model_copy(deep=True)
    if before.status == "archived" and data.status != "preparation":
        raise HTTPException(409, "Верните архивный поход в подготовку.")
    if data.status in {"finalized", "ready"}:
        check = readiness(before)
        if not check["can_finalize"]:
            raise HTTPException(409, " ".join(check["blockers"]))
        if data.status == "ready" and (before.status != "finalized" or not check["can_depart"]):
            raise HTTPException(409, "Сначала зафиксируйте план и завершите обязательные задачи.")
    after.status = data.status
    label = {"archived": "Поход архивирован", "preparation": "Поход возвращён в подготовку",
             "finalized": "План зафиксирован", "ready": "Поход готов к выходу"}[data.status]
    persist_trip(db, before, after, user, "trip_status", label)
    db.commit()
    return envelope(after, member, db)


@router.delete("", status_code=204)
def remove_trip(trip_id: str, version: int, user: User = Depends(identity), db: Session = Depends(database)):
    from .expenses import ExpenseRecord
    from .medical import MedicalRecord
    from .personal_kit import KitRecord
    from .proposals import PlanOption
    from .plan_state import CONFLICT

    membership(db, trip_id, user.id, edit=True)
    before = trip_document(db, trip_id)
    assert_version(before, version)
    # Lock via CAS first so a racing save or join cannot be partially discarded.
    persist_trip(db, before, before.model_copy(deep=True), user, "trip_status", "Поход удалён")
    db.flush()
    if db.scalar(select(Outing.id).where(Outing.trip_id == trip_id).limit(1)) is not None:
        raise HTTPException(409, "Сначала удалите выезды этого похода.")
    delete_access_data(db, trip_id)
    for model in (InvitationDetails, Invitation, AuditEvent, ChangeSuggestion, PlanOption, Membership):
        db.execute(delete(model).where(model.trip_id == trip_id))
    db.execute(delete(MigrationBackup).where(MigrationBackup.id.startswith(trip_id + ":", autoescape=True)))
    db.execute(delete(Outing).where(Outing.id == trip_id))
    db.execute(delete(ExpenseRecord).where(ExpenseRecord.plan_id == trip_id))
    db.execute(delete(MedicalRecord).where(MedicalRecord.trip_id == trip_id))
    db.execute(delete(KitRecord).where(KitRecord.plan_id == trip_id))
    result = db.execute(delete(TripRecord).where(TripRecord.id == trip_id, TripRecord.version == version + 1))
    if result.rowcount != 1:
        raise HTTPException(409, CONFLICT)
    db.commit()
    return Response(status_code=204)


@router.get("/history")
def history(trip_id: str, user: User = Depends(identity), db: Session = Depends(database)):
    membership(db, trip_id, user.id)
    events = db.scalars(select(AuditEvent).where(
        AuditEvent.trip_id == trip_id, AuditEvent.action != "medical_viewed",
    ).order_by(AuditEvent.created_at.desc()).limit(200))
    return [{"id": e.id, "actor": e.actor, "action": e.action, "summary": e.summary, "created_at": utc(e.created_at)} for e in events]


@router.get("/tasks")
def tasks(trip_id: str, user: User = Depends(identity), db: Session = Depends(database)):
    member = membership(db, trip_id, user.id)
    trip = trip_document(db, trip_id)
    rights = permissions_for(db, member)
    result = plan_tasks(trip)
    for task in result:
        task["can_update"] = task["kind"] != "stock" and trip.status != "archived" and (
            task["assignee"] == member.participant_id or task["permission"] in rights or member.role == "organizer"
        )
    return {"version": trip.version, "tasks": result, "readiness": readiness(trip, tasks=result)}


class TaskInput(VersionInput):
    task_id: str = Field(max_length=400)
    done: bool


@router.post("/tasks")
def set_task(trip_id: str, data: TaskInput, user: User = Depends(identity), db: Session = Depends(database)):
    from .food_models import PurchaseSettings

    member = membership(db, trip_id, user.id)
    before = trip_document(db, trip_id)
    require_active(before)
    assert_version(before, data.version)
    task = next((task for task in plan_tasks(before) if task["id"] == data.task_id), None)
    if task is None:
        raise HTTPException(404, "Задача не найдена")
    if task["kind"] == "stock":
        raise HTTPException(422, "Фактический запас указывается в списке закупки.")
    if task["assignee"] != member.participant_id:
        require_permission(db, member, task["permission"])
    after = before.model_copy(deep=True)
    kind, key = task["kind"], task["key"]
    if kind == "buy":
        after.purchase_settings.setdefault(key, PurchaseSettings()).purchased = data.done
    else:
        item = next(i for i in cargo(after) if i["id"] == key)
        if item["kind"] == "food":
            packing = after.food_packing.setdefault(key, FoodPacking(packaging_g=item["packaging_g"]))
            attribute = {"portion": "portioned", "handoff": "handed_over", "pack": "packed"}[kind]
            setattr(packing, attribute, data.done)
        else:
            gear = next(g for g in after.gear if f"gear_{g.id}" == key)
            if kind == "find":
                mark_equipment_found(after, gear, data.done)
            elif kind == "pack":
                gear.packed = data.done
            else:
                after.handoffs = [value for value in after.handoffs if value != key]
                if data.done:
                    after.handoffs.append(key)
                    holder = next((person.name for person in after.participants if person.id == task["assignee"]), None)
                    if holder:
                        gear.holder = holder
                        gear.returned_on = None
    if not data.done and before.status in {"ready", "finalized"}:
        after.status = "preparation" if kind == "portion" else "finalized"
    summary = "Отмечено выполнение задачи" if data.done else "Снята отметка о выполнении задачи"
    persist_trip(db, before, after, user, "task_completed", summary)
    db.commit()
    return envelope(after, member, db)


def mark_equipment_found(trip, gear, found):
    from .equipment import set_units

    if gear.equipment.set_id is None:
        gear.equipment.found = found
        return
    group = next(row for row in trip.equipment_sets if row.id == gear.equipment.set_id)
    if group.carry_mode == "whole":
        parts = group.parts
    else:
        parts = [next(row for row in group.parts if gear.id.startswith(f"set_{group.id}_{row.id}_"))]
    for part in parts:
        part.found = found
        if part.availability is not None:
            part.availability = "all" if found else "none"
    updated = {row.id: row for row in set_units(group, trip.gear)}
    trip.gear = [updated.get(row.id, row) for row in trip.gear]


class SuggestionInput(VersionInput):
    section: Literal["food", "equipment"]
    item_id: str = Field(max_length=80)
    changes: dict = Field(max_length=4)
    reason: str = Field(min_length=1, max_length=500)


class PortionChange(Model):
    ingredient_id: str = Field(max_length=80)
    grams: float = Field(gt=0, le=5000)


def suggestion_target(trip, section, item_id):
    rows = trip.meals if section == "food" else trip.gear
    return next((row for row in rows if row.id == item_id), None)


def suggestion_permission(target, section):
    if section == "food":
        return "food"
    return {"Ремнабор": "repair", "Аптечка": "first_aid"}.get(target.category, "equipment")


def is_current_target(target, baseline):
    if target is None:
        return False
    snapshot = target.model_dump(mode="json")
    return all(snapshot.get(key) == value for key, value in baseline.items())


def is_kit_row(target):
    return isinstance(target, Gear) and target.equipment.set_id is not None


def proposed_target(target, section, changes):
    if is_kit_row(target):
        raise HTTPException(422, "Название и вес комплекта меняются в его параметрах.")
    simple = {"title", "cooking_minutes"} if section == "food" else {"name", "weight_g"}
    allowed = simple | ({"ingredient_grams"} if section == "food" else set())
    if not changes or not changes.keys() <= allowed:
        raise HTTPException(422, "Выберите поддерживаемое поле для правки.")
    snapshot = target.model_dump(mode="json")
    snapshot.update({key: value for key, value in changes.items() if key in simple})
    normalized = {}
    if "ingredient_grams" in changes:
        portion = PortionChange.model_validate(changes["ingredient_grams"])
        ingredient = next((row for row in snapshot["ingredients"] if row["id"] == portion.ingredient_id), None)
        if ingredient is None:
            raise HTTPException(404, "Ингредиент не найден")
        ingredient["grams"] = portion.grams
        normalized["ingredient_grams"] = portion.model_dump()
    result = type(target).model_validate(snapshot)
    normalized.update({key: getattr(result, key) for key in changes if key in simple})
    return result, normalized


def describe_suggestion(suggestion, trip, member, rights):
    target = suggestion_target(trip, suggestion.section, suggestion.item_id)
    status = suggestion.status
    if status == "pending":
        if is_kit_row(target):
            status = "kit_edit_required"
        elif not is_current_target(target, suggestion.baseline):
            status = "needs_review"
    return {
        "id": suggestion.id, "author": suggestion.author, "section": suggestion.section,
        "item_id": suggestion.item_id, "changes": suggestion.changes, "reason": suggestion.reason,
        "status": status,
        "can_decide": trip.status != "archived" and (
            member.role == "organizer" or target is not None and suggestion_permission(target, suggestion.section) in rights
        ),
        "decision_comment": suggestion.decision_comment, "created_at": suggestion.created_at,
    }


@router.get("/suggestions")
def suggestions(trip_id: str, user: User = Depends(identity), db: Session = Depends(database)):
    member = membership(db, trip_id, user.id)
    trip = trip_document(db, trip_id)
    rights = permissions_for(db, member)
    rows = db.scalars(select(ChangeSuggestion).where(ChangeSuggestion.trip_id == trip_id).order_by(ChangeSuggestion.created_at.desc()).limit(200))
    return [describe_suggestion(row, trip, member, rights) for row in rows]


@router.post("/suggestions", status_code=201)
def suggest(trip_id: str, data: SuggestionInput, user: User = Depends(identity), db: Session = Depends(database)):
    from .audit import record_event

    member = membership(db, trip_id, user.id)
    trip = trip_document(db, trip_id)
    require_active(trip)
    assert_version(trip, data.version)
    target = suggestion_target(trip, data.section, data.item_id)
    if target is None:
        raise HTTPException(404, "Позиция не найдена")
    try:
        changed, normalized = proposed_target(target, data.section, data.changes)
    except ValidationError:
        raise HTTPException(422, "Проверьте предложенные значения.")
    if changed == target:
        raise HTTPException(422, "Предложение не изменяет выбранную позицию.")
    row = ChangeSuggestion(
        id=new_id(), trip_id=trip.id, author=user.name, section=data.section, item_id=data.item_id,
        baseline=target.model_dump(mode="json"), changes=normalized, reason=data.reason, status="pending", created_at=datetime.now(timezone.utc),
    )
    db.add(row)
    record_event(db, trip.id, user, "suggestion", "Предложена правка плана")
    db.commit()
    return describe_suggestion(row, trip, member, permissions_for(db, member))


class DecisionInput(VersionInput):
    accept: bool
    comment: str = Field(default="", max_length=500)


@router.post("/suggestions/{suggestion_id}/decision")
def decide(trip_id: str, suggestion_id: str, data: DecisionInput, user: User = Depends(identity), db: Session = Depends(database)):
    from sqlalchemy import update
    from .audit import record_event

    member = membership(db, trip_id, user.id)
    before = trip_document(db, trip_id)
    require_active(before)
    assert_version(before, data.version)
    row = db.get(ChangeSuggestion, suggestion_id)
    if row is None or row.trip_id != trip_id:
        raise HTTPException(404, "Предложение не найдено")
    target = suggestion_target(before, row.section, row.item_id)
    if target is None:
        if member.role != "organizer":
            raise HTTPException(403, "Решение доступно организатору.")
    else:
        require_permission(db, member, suggestion_permission(target, row.section))
    result = db.execute(update(ChangeSuggestion).where(
        ChangeSuggestion.id == row.id, ChangeSuggestion.status == "pending",
    ).values(status="accepted" if data.accept else "rejected", decision_comment=data.comment))
    if result.rowcount != 1:
        raise HTTPException(409, "Предложение уже рассмотрено.")
    after = before.model_copy(deep=True)
    if data.accept:
        if not is_current_target(target, row.baseline):
            raise HTTPException(409, "Исходная позиция изменилась. Попросите обновить предложение.")
        try:
            changed, _ = proposed_target(target, row.section, row.changes)
            if row.section == "food":
                after.meals = [changed if entry.id == target.id else entry for entry in after.meals]
            else:
                after.gear = [changed if entry.id == target.id else entry for entry in after.gear]
            after = Trip.model_validate(after.model_dump())
        except ValidationError:
            raise HTTPException(422, "Предложение несовместимо с текущим планом.")
        persist_trip(db, before, after, user, "suggestion_accepted", "Предложенная правка применена")
    else:
        record_event(db, trip_id, user, "suggestion_rejected", "Предложенная правка отклонена")
    db.commit()
    return envelope(after, member, db)
