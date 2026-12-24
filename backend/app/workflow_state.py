from .domain import cargo, fingerprint


STATUS_LABELS = {
    "preparation": "Подготовка",
    "finalized": "Зафиксирован",
    "ready": "Готов к выходу",
    "archived": "В архиве",
}


def plan_tasks(trip, *, items=None, procurement=None):
    tasks = []
    people = {person.id: person.name for person in trip.participants}

    def add(kind, key, title, assignee, done, permission):
        tasks.append({
            "id": f"{kind}:{key}", "kind": kind, "key": key, "title": title,
            "assignee": assignee, "assignee_name": people.get(assignee),
            "done": done, "permission": permission,
        })

    from .food import shopping_rows

    for row in (shopping_rows(trip) if procurement is None else procurement):
        if row["missing_g"] is None:
            add("stock", row["id"], row["name"], row.get("buyer_id"), False, "food")
        elif row["missing_g"] > 0:
            add("buy", row["id"], row["name"], row.get("buyer_id"), row.get("purchased", False), "food")

    gear_by_id = {f"gear_{gear.id}": gear for gear in trip.gear}
    for item in (cargo(trip) if items is None else items):
        key = item["id"]
        assignee = trip.assignments.get(key)
        if item["kind"] == "food":
            packing = trip.food_packing.get(key)
            add("portion", key, item["name"], packing.packer_id if packing else None, bool(packing and packing.portioned), "food")
            add("handoff", key, item["name"], packing.packer_id if packing else None, bool(packing and packing.handed_over), "food")
        else:
            gear = gear_by_id[key]
            section = {"Ремнабор": "repair", "Аптечка": "first_aid"}.get(gear.category, "equipment")
            details = gear.equipment
            add("find", key, item["name"], assignee, details.found, section)
            add("handoff", key, item["name"], assignee, key in trip.handoffs, section)
        add("pack", key, item["name"], assignee, item["packed"], "distribution")
    return tasks


def readiness(trip, *, items=None, procurement=None, equipment=None, food_issues=None, tasks=None):
    from .equipment import get_equipment_report
    from .food import meal_issues

    blockers = []
    items = cargo(trip) if items is None else items
    if not trip.meals:
        blockers.append("Составьте меню перед фиксацией плана.")
    from .domain import MEAL_KINDS
    from .food_models import day_people
    filled = {(m.day, m.kind) for m in trip.meals if m.ingredients}
    filled.update((slot.day, slot.kind) for slot in trip.skipped_meals)
    missing = [(day, kind) for day in range(1, trip.days + 1) if day_people(trip, day)
               for kind in MEAL_KINDS if (day, kind) not in filled]
    if missing:
        blockers.append(f"Заполните меню или отметьте пропуск: день {missing[0][0]}, {missing[0][1].lower()}. Осталось: {len(missing)}.")
    if any(not p.questionnaire_complete for p in trip.participants):
        blockers.append("Есть участники с неподтверждёнными анкетами.")
    if any(item["weight_g"] is None for item in items):
        blockers.append("Укажите вес всех переносимых единиц.")
    if any(item["id"] not in trip.assignments for item in items):
        blockers.append("У части груза ещё нет переносчика.")
    if not items or not trip.distribution_hash or trip.distribution_hash != fingerprint(trip, items):
        blockers.append("Рассчитайте и примените актуальное распределение.")
    if any(getattr(trip.food_packing.get(item["id"]), "portioned", False) is False for item in items if item["kind"] == "food"):
        blockers.append("Проверьте фасовку всех продуктов, включая резерв.")
    food_issues = meal_issues(trip) if food_issues is None else food_issues
    if any(issue["code"] != "meal_heat_conflict" for issue in food_issues):
        blockers.append("Проверьте совместимость состава меню с пищевыми ограничениями группы.")
    if any(issue["code"] == "meal_heat_conflict" for issue in food_issues):
        blockers.append("Проверьте, что нагрев предусмотрен для всех горячих блюд.")
    equipment = get_equipment_report(trip) if equipment is None else equipment
    for issue in equipment["issues"]:
        if issue.get("blocking"):
            blockers.append(issue["message"])
    tasks = plan_tasks(trip, items=items, procurement=procurement) if tasks is None else tasks
    people = [person.id for person in trip.participants]
    progress = [todo.progress(people) for todo in trip.todos]
    incomplete = sum(not task["done"] for task in tasks) + sum(total - done for done, total in progress)
    return {
        "status": trip.status, "label": STATUS_LABELS[trip.status],
        "blockers": list(dict.fromkeys(blockers)),
        "incomplete": incomplete, "total": len(tasks) + sum(total for _, total in progress),
        "can_finalize": bool(items) and not blockers,
        "can_depart": bool(items) and not blockers and incomplete == 0,
    }
