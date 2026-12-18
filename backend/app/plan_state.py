from datetime import datetime, timezone

from fastapi import HTTPException
from sqlalchemy import update

from .audit import record_event
from .db import Membership, Outing, TripRecord
from .domain import cargo, fingerprint
from .food import shopping_rows
from .models import Trip

CONFLICT = "Поход изменился. Ваши правки остались на экране. Обновите план и повторите действие."

STATUS_FIELDS = {"version", "status"}
PREPARATION_ACTIONS = {"task_completed", "trip_status"}
PLAN_SECTIONS = {
    "Условия похода": {"title", "region", "start_date", "end_date", "overnights", "season", "conditions", "notes", "hot_meals", "route_url", "itinerary"},
    "Участники": {"participants", "carry_categories"},
    "Меню и каталог": {"meals", "meal_reserve", "skipped_meals", "recipes", "products", "nutrition_targets", "use_builtin_recipes", "food_norms", "food_second_period_day", "food_mixtures", "food_attendance"},
    "Закупка и фасовка": {"purchase_settings", "food_packing"},
    "Снаряжение и топливо": {"gear", "equipment_rules", "equipment_sets", "equipment_offers", "fuel_plan"},
    "Распределение": {"assignments", "locked_ids", "distribution_hash", "handoffs"},
}


def require_active(trip: Trip) -> None:
    if trip.status == "archived":
        raise HTTPException(409, "Поход в архиве. Сначала верните его в подготовку.")


def assert_version(before: Trip, expected: int) -> None:
    if before.version != expected:
        raise HTTPException(409, CONFLICT)


def reset_changed_cargo(before: Trip, after: Trip) -> bool:
    old_items = {item["id"]: item for item in cargo(before)}
    new_items = {item["id"]: item for item in cargo(after)}
    changed = set()
    replaced = set()
    for key, current in new_items.items():
        old = old_items.get(key)
        if old is None:
            continue
        if (
            old["weight_g"] != current["weight_g"]
            or old.get("uses") != current.get("uses")
            or old.get("content_g") != current.get("content_g")
            or old.get("product") != current.get("product")
        ):
            replaced.add(key)
        if key in replaced or before.assignments.get(key) != after.assignments.get(key):
            changed.add(key)
    for gear in after.gear:
        if f"gear_{gear.id}" in changed:
            gear.packed = False
    for key, packing in after.food_packing.items():
        if key in changed:
            if key in replaced:
                packing.packed = False
                if hasattr(packing, "portioned"):
                    packing.portioned = False
            elif before.assignments.get(key) != after.assignments.get(key):
                packing.packed = False
            if hasattr(packing, "handed_over"):
                packing.handed_over = False
    after.handoffs = [key for key in after.handoffs if key in new_items and key not in changed]
    previous_purchases = {row["id"]: row for row in shopping_rows(before)}
    for row in shopping_rows(after):
        old = previous_purchases.get(row["id"])
        if old is not None and row["id"] in after.purchase_settings and any(
            old[field] != row[field] for field in ("required_g", "purchase_g", "buyer_id")
        ):
            after.purchase_settings[row["id"]].purchased = False
    return bool(replaced)


def persist_trip(db, before: Trip, after: Trip, user, action: str, summary: str | None = None) -> Trip:
    """Write the document and its audit event in the caller's transaction."""
    assert_version(before, after.version)
    outing = db.get(Outing, before.id)
    if outing:
        group = db.get(TripRecord, outing.trip_id, with_for_update={"read": True}, populate_existing=True)
        if db.get(Membership, (outing.trip_id, user.id), populate_existing=True) is None:
            raise HTTPException(404, "Поход не найден")
        if group.payload.get("status") == "archived":
            raise HTTPException(409, "Поход в архиве. Сначала верните его в подготовку.")
    if action != "trip_status":
        require_active(before)
    if action not in PREPARATION_ACTIONS:
        after.status = before.status
    if action not in PREPARATION_ACTIONS:
        cargo_replaced = reset_changed_cargo(before, after)
        if after.distribution_hash and (cargo_replaced or after.distribution_hash != fingerprint(after)):
            after.distribution_hash = None
        baseline = before.model_dump(exclude=STATUS_FIELDS)
        updated = after.model_dump(exclude=STATUS_FIELDS)
        changed = {key for key, value in baseline.items() if value != updated[key]}
        if action == "plan_saved" and summary is None:
            sections = [label for label, fields in PLAN_SECTIONS.items() if changed & fields]
            summary = "Изменены разделы: " + ", ".join(sections) if sections else "План сохранён"
        if before.status in {"finalized", "ready"} and changed:
            after.status = "preparation"
            summary = (summary or "План изменён") + ". Поход возвращён в подготовку"
    after.version = before.version + 1
    result = db.execute(update(TripRecord).where(
        TripRecord.id == before.id, TripRecord.version == before.version,
    ).values(
        version=after.version, payload=after.model_dump(mode="json"), updated_at=datetime.now(timezone.utc),
    ))
    if result.rowcount != 1:
        db.rollback()
        raise HTTPException(409, CONFLICT)
    record_event(db, before.id, user, action, summary or "Изменён план похода")
    return after
