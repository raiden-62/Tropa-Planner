from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field
from sqlalchemy import JSON, Column, DateTime, ForeignKey, Integer, String, delete, select
from sqlalchemy.orm import Session

from .access import envelope, membership, require_permission
from .ai_meals import preview_meals, propose_meals
from .auth import database, identity
from .db import Base, TripRecord, User
from .domain import PlanningError, cargo, distribute, generate, present, targets
from .models import Model, Trip, new_id
from .plan_state import assert_version, persist_trip, require_active


class PlanOption(Base):
    __tablename__ = "plan_options"
    id = Column(String(80), primary_key=True)
    trip_id = Column(String(80), ForeignKey("trips.id"), nullable=False, index=True)
    author_id = Column(String(80), ForeignKey("users.id"), nullable=False)
    source_version = Column(Integer, nullable=False)
    kind = Column(String(20), nullable=False)
    payload = Column(JSON, nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False)


PROFILES = (
    ("balanced", "Сбалансированный", "Учитывает предпочтения группы и разнообразие блюд."),
    ("light", "Меньше веса", "Предпочитает более лёгкие рецепты."),
    ("simple", "Проще готовить", "Предпочитает меньшую трудоёмкость."),
)

router = APIRouter(prefix="/api/trips/{trip_id}/proposals", tags=["Предложения плана"])


class RequestOption(Model):
    version: int = Field(ge=1)
    kind: Literal["generation", "distribution", "gear_only", "food_only", "food_balance", "equipment"]


def option_signature(trip):
    return (
        tuple((m.day, m.kind, m.title, tuple((i.name, i.grams) for i in m.ingredients), tuple(m.eater_ids or ())) for m in trip.meals),
        tuple((g.name, g.category, g.adjusted_weight_g) for g in trip.gear),
    )


def describe_option(trip, option_id, profile, label, explanation):
    from .equipment import get_equipment_report
    from .food import meal_issues

    report = present(trip)
    equipment = get_equipment_report(trip)
    warnings = [i["message"] for i in (*equipment["issues"], *meal_issues(trip))]
    nutritional_labels = {"protein": "белки", "fat": "жиры", "carbs": "углеводы", "kcal": "калорийность"}
    for metric, state in report["nutrition"]["comparisons"].items():
        if state == "unknown":
            warnings.append(f"Нельзя проверить целевой диапазон: {nutritional_labels[metric]}.")
        elif state in {"below", "above"}:
            warnings.append(f"За пределами заданного диапазона: {nutritional_labels[metric]}.")
    return {
        "id": option_id, "profile": profile, "label": label, "explanation": explanation,
        "food_g": report["summary"]["food_g"],
        "gear_g": report["summary"]["gear_g"],
        "fuel_g": None if any(i["code"] in {"fuel_plan_missing", "fuel_input_unknown", "cylinder_weight_unknown"} for i in equipment["issues"]) else sum(g.weight_g or 0 for g in trip.gear if g.category == "Топливо"),
        "weight_incomplete": bool(report["summary"]["unknown_weight_ids"]),
        "cooking_minutes": sum(meal.cooking_minutes for meal in trip.meals),
        "kcal_per_person_day": report["summary"]["kcal_per_person_day"],
        "nutrition": report.get("nutrition"),
        "meals": [{"title": m.title, "day": m.day, "kind": m.kind} for m in trip.meals],
        "gear": [{"name": g.name, "weight_g": g.adjusted_weight_g} for g in trip.gear],
        "warnings": list(dict.fromkeys(warnings)),
    }


def authorize(db, member, kind):
    from .access import permissions_for
    if kind in {"food_only", "food_balance"} and "food" in permissions_for(db, member):
        return
    require_permission(db, member, "equipment" if kind == "equipment" else "distribution")


@router.post("")
def create_options(trip_id: str, data: RequestOption, user: User = Depends(identity), db: Session = Depends(database)):
    member = membership(db, trip_id, user.id, edit=data.kind == "generation")
    if data.kind != "generation":
        authorize(db, member, data.kind)
    trip = Trip.model_validate(db.get(TripRecord, trip_id).payload)
    require_active(trip)
    assert_version(trip, data.version)
    options = []
    messages = []
    # Keep only the latest set per author and kind, and discard obsolete snapshots.
    db.execute(delete(PlanOption).where(
        PlanOption.trip_id == trip_id, (PlanOption.source_version != trip.version) |
        ((PlanOption.author_id == user.id) & (PlanOption.kind == data.kind)),
    ))

    def store(candidate):
        row = PlanOption(
            id=new_id(), trip_id=trip.id, author_id=user.id, source_version=trip.version,
            kind=data.kind, payload=candidate.model_dump(mode="json"), created_at=datetime.now(timezone.utc),
        )
        db.add(row)
        return row.id

    if data.kind == "equipment":
        candidate = generate(trip, "balanced", equipment_only=True)
        options.append(describe_option(candidate, store(candidate), "balanced", "Общее снаряжение",
                                       "Дополняет список. Меню и назначения сохраняются."))
    elif data.kind == "generation":
        seen = set()
        for profile, label, explanation in PROFILES:
            try:
                candidate = generate(trip, profile)
            except PlanningError as exc:
                messages.append(str(exc))
                continue
            signature = option_signature(candidate)
            if signature in seen:
                continue
            seen.add(signature)
            options.append(describe_option(candidate, store(candidate), profile, label, explanation))
        if len(options) < len(PROFILES):
            messages.append(f"Для текущих условий и каталога доступно различающихся вариантов: {len(options)}.")
        if any(not p.questionnaire_complete for p in trip.participants):
            messages.append("Часть анкет не подтверждена. Варианты считаются черновиками.")
    else:
        candidate = distribute(trip, data.kind)
        labels = {"distribution": "Весь груз", "gear_only": "Снаряжение без продуктов",
                  "food_only": "Продукты без снаряжения", "food_balance": "Продукты с учётом снаряжения"}
        kind = {"gear_only": "gear", "food_only": "food"}.get(data.kind)
        items = [i for i in cargo(candidate) if not kind or i["kind"] == kind]
        loads = {p.id: 0 for p in trip.participants}
        locked = loads.copy()
        for item in items:
            key = item["id"]
            owner = candidate.assignments[key]
            loads[owner] += item["weight_g"]
            if key in trip.locked_ids or data.kind == "food_balance" and item["kind"] == "gear":
                locked[owner] += item["weight_g"]
        goals = targets(candidate, sum(loads.values()), locked)
        options.append({
            "id": store(candidate), "profile": "distribution", "label": labels[data.kind],
            "loads": [{
                "name": person.name, "actual": loads[person.id], "target": round(goals[person.id]),
            } for person in trip.participants],
            "assignments": [{"name": row["name"], "person": next(p.name for p in trip.participants if p.id == candidate.assignments[row["id"]])} for row in items],
        })
    db.commit()
    return {"source_plan_version": trip.version, "options": options, "messages": list(dict.fromkeys(messages))}


class ApplyOption(Model):
    version: int = Field(ge=1)


class RequestMealOption(ApplyOption):
    brief: str = Field(default="", max_length=500)


@router.post("/ai-meals")
def create_meal_option(trip_id: str, data: RequestMealOption, user: User = Depends(identity), db: Session = Depends(database)):
    user_id = user.id
    require_permission(db, membership(db, trip_id, user_id), "food")
    trip = Trip.model_validate(db.get(TripRecord, trip_id).payload)
    require_active(trip)
    assert_version(trip, data.version)
    # Release the read transaction while the external request is in flight.
    db.rollback()
    meals, unfilled, messages = propose_meals(trip, data.brief)

    require_permission(db, membership(db, trip_id, user_id), "food")
    current = Trip.model_validate(db.get(TripRecord, trip_id).payload)
    require_active(current)
    assert_version(current, trip.version)
    result = {"source_plan_version": trip.version, "id": None, "meals": [], "unfilled": unfilled, "messages": messages}
    if not meals:
        return result
    candidate = Trip.model_validate({**current.model_dump(), "meals": [*current.meals, *meals]})
    row = PlanOption(
        id=new_id(), trip_id=trip_id, author_id=user_id, source_version=trip.version,
        kind="ai_meals", payload=candidate.model_dump(mode="json"), created_at=datetime.now(timezone.utc),
    )
    db.execute(delete(PlanOption).where(
        PlanOption.trip_id == trip_id, PlanOption.author_id == user_id, PlanOption.kind == "ai_meals",
    ))
    db.add(row)
    db.commit()
    return {**result, "id": row.id, "meals": preview_meals(candidate, meals)}


@router.post("/{option_id}/apply")
def apply_option(trip_id: str, option_id: str, data: ApplyOption, user: User = Depends(identity), db: Session = Depends(database)):
    member = membership(db, trip_id, user.id)
    before = Trip.model_validate(db.get(TripRecord, trip_id).payload)
    require_active(before)
    assert_version(before, data.version)
    row = db.scalar(select(PlanOption).where(PlanOption.id == option_id, PlanOption.trip_id == trip_id, PlanOption.author_id == user.id))
    if row is None:
        raise HTTPException(404, "Предложение не найдено. Выполните расчёт снова.")
    if row.kind == "generation":
        membership(db, trip_id, user.id, edit=True)
    elif row.kind == "ai_meals":
        require_permission(db, member, "food")
    else:
        authorize(db, member, row.kind)
    assert_version(before, row.source_version)
    after = Trip.model_validate(row.payload)
    summary = {
        "generation": "Применён вариант подготовки",
        "ai_meals": "Применён черновик меню от ИИ",
    }.get(row.kind, "Применено распределение груза")
    persist_trip(db, before, after, user, "plan_option_applied", summary)
    db.commit()
    return envelope(after, member, db)
