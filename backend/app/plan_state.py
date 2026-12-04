from datetime import datetime, timezone

from fastapi import HTTPException
from sqlalchemy import update

from .audit import record_event
from .db import TripRecord
from .domain import cargo, fingerprint
from .food import shopping_rows
from .models import Trip

CONFLICT = "Поход изменился. Ваши правки остались на экране. Обновите план и повторите действие."

STATUS_FIELDS = {"version", "status"}
PREPARATION_ACTIONS = {"task_completed", "trip_status"}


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
    if action != "trip_status":
        require_active(before)
    if action not in PREPARATION_ACTIONS:
        after.status = before.status
    if action not in PREPARATION_ACTIONS:
        cargo_replaced = reset_changed_cargo(before, after)
        old_sets = {row.id: row for row in before.equipment_sets}
        for group in after.equipment_sets:
            previous = old_sets.get(group.id)
            if previous and group.category != "Лагерь" and previous.confirmed and (
                previous.parts != group.parts or previous.required_parts != group.required_parts or previous.repair_for != group.repair_for
            ):
                group.confirmed = False
        if after.distribution_hash and (cargo_replaced or after.distribution_hash != fingerprint(after)):
            after.distribution_hash = None
        if before.status in {"finalized", "ready"} and before.model_dump(exclude=STATUS_FIELDS) != after.model_dump(exclude=STATUS_FIELDS):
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
