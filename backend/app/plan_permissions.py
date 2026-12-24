from fastapi import HTTPException

from .access import permissions_for, preserve_redacted_profiles


FOOD_FIELDS = {"meals", "products", "recipes", "purchase_settings", "nutrition_targets", "skipped_meals", "use_builtin_recipes", "food_norms", "food_second_period_day", "food_mixtures", "food_attendance"}
GEAR_FIELDS = {"fuel_plan", "equipment_rules"}
GEAR_CATEGORY_PERMISSIONS = {"Ремнабор": "repair", "Аптечка": "first_aid"}


def section_for_category(category):
    return GEAR_CATEGORY_PERMISSIONS.get(category, "equipment")


def changed_row_permissions(before_rows, after_rows, field):
    before = {row.id: row for row in before_rows}
    after = {row.id: row for row in after_rows}
    return {
        section_for_category(getattr(row, field))
        for key in before.keys() | after.keys() if before.get(key) != after.get(key)
        for row in (before.get(key), after.get(key)) if row is not None
    }


def check_plan_edits(db, member, before, after):
    if after.status != before.status:
        raise HTTPException(422, "Состояние похода меняется через действия на странице подготовки.")
    preserve_redacted_profiles(member, before, after)
    # Tasks and each participant's completion are maintained through their own actions.
    after.medical_questions = before.medical_questions
    after.todos = before.todos
    after.calendar = before.calendar
    if member.role == "organizer":
        original = {p.id: p for p in before.participants}
        for p in after.participants:
            if p.id != member.participant_id and p.id in original and p.model_dump(exclude={"role"}) != original[p.id].model_dump(exclude={"role"}):
                raise HTTPException(403, "У другого участника можно изменить только должность.")
        return
    rights = permissions_for(db, member)
    previous = before.model_dump()
    proposed = after.model_dump()
    fields = {key for key, value in previous.items() if value != proposed[key]} - {"distribution_hash"}
    fields.discard("version")
    required = set()
    if fields & FOOD_FIELDS:
        required.add("food")
    if fields & GEAR_FIELDS:
        required.add("equipment")
    if "gear" in fields:
        packed_changed = {
            row.id for row in after.gear
            if any(old.id == row.id and old.packed != row.packed for old in before.gear)
        }
        gear_changes = changed_row_permissions(
            [row.model_copy(update={"packed": False}) for row in before.gear],
            [row.model_copy(update={"packed": False}) for row in after.gear],
            "category",
        )
        required.update(gear_changes)
        if packed_changed and "distribution" not in rights:
            required.update(section_for_category(row.category) for row in after.gear if row.id in packed_changed)
    if "equipment_sets" in fields:
        required.update(changed_row_permissions(before.equipment_sets, after.equipment_sets, "category"))
        old_sets = {item.id: item for item in before.equipment_sets}
        for item in after.equipment_sets:
            old = old_sets.get(item.id)
            if item.confirmed and (old is None or not old.confirmed):
                raise HTTPException(403, "Подтвердить состав набора может только организатор.")
            if old and item.confirmed and item.model_dump(exclude={"confirmed"}) != old.model_dump(exclude={"confirmed"}):
                item.confirmed = False
    if "equipment_offers" in fields:
        before_others = [row for row in before.equipment_offers if row.owner_id != member.participant_id]
        after_others = [row for row in after.equipment_offers if row.owner_id != member.participant_id]
        if before_others != after_others:
            required.add("equipment")
    if fields & {"assignments", "locked_ids", "food_packing", "handoffs"}:
        from .domain import cargo
        allowed_ids = {row["id"] for row in cargo(after)}
        removed = set(before.assignments) - allowed_ids
        expected_assignments = {key: value for key, value in before.assignments.items() if key not in removed}
        expected_locks = [key for key in before.locked_ids if key not in removed]
        expected_handoffs = [key for key in before.handoffs if key in allowed_ids]
        if after.assignments != expected_assignments or after.locked_ids != expected_locks or after.handoffs != expected_handoffs:
            required.add("distribution")
        previous_packing = {key: value for key, value in before.food_packing.items() if key in allowed_ids}
        if previous_packing != after.food_packing:
            # A distributor can mark packing without modifying portioning settings.
            if "food" not in rights and "distribution" in rights:
                from .models import FoodPacking
                weights = {row["id"]: row.get("packaging_g") for row in cargo(after)}
                for key in previous_packing.keys() | after.food_packing.keys():
                    default = FoodPacking(packaging_g=weights[key])
                    old = previous_packing.get(key, default)
                    new = after.food_packing.get(key, default)
                    if old.model_dump(exclude={"packed"}) != new.model_dump(exclude={"packed"}):
                        required.add("food")
            else:
                required.add("food")
    handled = FOOD_FIELDS | GEAR_FIELDS | {
        "gear", "equipment_sets", "equipment_offers", "assignments", "locked_ids", "food_packing", "handoffs",
    }
    if after.distribution_hash and after.distribution_hash != before.distribution_hash:
        required.add("distribution")
    if not fields and after.distribution_hash != before.distribution_hash:
        required.add("distribution")
    if fields - handled or not required.issubset(rights) or not fields and not rights:
        raise HTTPException(403, "Ваша роль не позволяет изменить один из разделов плана.")
