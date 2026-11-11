import hashlib
import json
from decimal import Decimal, ROUND_HALF_UP

from .models import Gear, Ingredient, Meal, Participant, Trip, food_id, product_key


class PlanningError(ValueError):
    pass


def rounded(value: Decimal) -> int:
    return int(value.quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def portions(trip: Trip) -> Decimal:
    return Decimal(len(trip.participants))


def ingredient_weight(ingredient: Ingredient, trip: Trip) -> int:
    return rounded(Decimal(str(ingredient.grams)) * portions(trip))


def meal_weight(meal: Meal, trip: Trip) -> int:
    return sum(ingredient_weight(i, trip) for i in meal.ingredients)


def food_cargo(trip: Trip) -> list[dict]:
    units: dict[str, dict] = {}
    for meal in trip.meals:
        for ingredient in meal.ingredients:
            key = food_id(meal.id, ingredient.id, ingredient.name, ingredient.carry_mode)
            shared = ingredient.carry_mode == "shared"
            unit = units.setdefault(key, {
                "id": key, "product": ingredient.name,
                "name": f"{ingredient.name} · весь поход" if shared else f"{ingredient.name} · день {meal.day}, {meal.kind.lower()}",
                "category": "Продукты", "kind": "food", "scope": ingredient.carry_mode,
                "content_g": 0, "uses": [],
            })
            grams = ingredient_weight(ingredient, trip)
            unit["content_g"] += grams
            unit["uses"].append({"day": meal.day, "kind": meal.kind, "meal": meal.title, "grams": grams})
    for key, unit in units.items():
        packing = trip.food_packing.get(key)
        unit["packaging_g"] = packing.packaging_g if packing else (15 if unit["scope"] == "shared" else 5)
        unit["packed"] = packing.packed if packing else False
        unit["weight_g"] = unit["content_g"] + unit["packaging_g"]
    return list(units.values())


def cargo(trip: Trip) -> list[dict]:
    return [
        {"id": f"gear_{g.id}", "name": g.name, "category": g.category, "weight_g": g.weight_g, "packed": g.packed, "kind": "gear"}
        for g in trip.gear
    ] + food_cargo(trip)


def fingerprint(trip: Trip) -> str:
    data = {
        "participants": [{"id": p.id, "factor": float(p.load_factor)} for p in trip.participants],
        "cargo": [{k: item[k] for k in ("id", "weight_g")} for item in cargo(trip)],
        "locks": {key: trip.assignments.get(key) for key in sorted(trip.locked_ids)},
    }
    return hashlib.sha256(json.dumps(data, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def targets(trip: Trip, total: int, locked: dict[str, int]) -> dict[str, float]:
    lower = {p.id: locked.get(p.id, 0) for p in trip.participants}
    lo, hi = 0.0, (total + 1) / min(p.load_factor for p in trip.participants)
    result = {}
    for _ in range(80):
        level = (lo + hi) / 2
        result = {p.id: max(lower[p.id], level * p.load_factor) for p in trip.participants}
        if sum(result.values()) < total:
            lo = level
        else:
            hi = level
    return result


def distribute(trip: Trip) -> Trip:
    trip = trip.model_copy(deep=True)
    items = cargo(trip)
    if not items:
        raise PlanningError("Сначала добавьте снаряжение или составьте меню")
    people = {p.id: p for p in trip.participants}
    by_id = {item["id"]: item for item in items}
    assignments = {}
    loads = {p.id: 0 for p in trip.participants}
    for key in trip.locked_ids:
        person = trip.assignments.get(key)
        if key not in by_id or person not in people:
            raise PlanningError("У закреплённой вещи отсутствует переносчик или сама вещь. Проверьте закрепления.")
        assignments[key] = person
        loads[person] += by_id[key]["weight_g"]
    goal = targets(trip, sum(i["weight_g"] for i in items), loads)
    free = sorted((i for i in items if i["id"] not in assignments), key=lambda i: (-i["weight_g"], i["id"]))
    for item in free:
        person = min(trip.participants, key=lambda p: (((loads[p.id] + item["weight_g"] - goal[p.id]) ** 2 - (loads[p.id] - goal[p.id]) ** 2) / p.load_factor ** 2, p.id))
        assignments[item["id"]] = person.id
        loads[person.id] += item["weight_g"]
    for _ in range(3):
        changed, examined = False, 0
        for ai, a in enumerate(free):
            for b in free[ai + 1:]:
                examined += 1
                if examined > 20000:
                    break
                pa, pb = assignments[a["id"]], assignments[b["id"]]
                if pa == pb:
                    continue
                delta = b["weight_g"] - a["weight_g"]
                na, nb = loads[pa] + delta, loads[pb] - delta
                before = ((loads[pa] - goal[pa]) / people[pa].load_factor) ** 2 + ((loads[pb] - goal[pb]) / people[pb].load_factor) ** 2
                after = ((na - goal[pa]) / people[pa].load_factor) ** 2 + ((nb - goal[pb]) / people[pb].load_factor) ** 2
                if after < before - 0.1:
                    assignments[a["id"]], assignments[b["id"]] = pb, pa
                    loads[pa], loads[pb] = na, nb
                    changed = True
            if examined > 20000:
                break
        if not changed:
            break
    trip.assignments = assignments
    trip.distribution_hash = fingerprint(trip)
    return trip


def recipe(title: str, kind: str, ingredients: list[tuple], minutes: int = 10) -> dict:
    ingredients = list(ingredients)
    if kind in {"Обед", "Ужин"}:
        ingredients += [("Соль", 1, 0), ("Приправы", 0.5, 250)]
    if minutes and kind != "Перекус":
        ingredients += [("Чай", 2, 0)]
    return {"title": title, "kind": kind, "cooking_minutes": minutes, "ingredients": [Ingredient(id=f"i{index}", name=i[0], grams=i[1], kcal_per_100=i[2], tags=list(i[3:])).model_dump() for index, i in enumerate(ingredients)]}


RECIPES = [
    recipe("Овсянка с яблоком и корицей", "Завтрак", [("Овсяные хлопья", 90, 370, "глютен"), ("Яблоки сушёные", 25, 250), ("Сахар", 15, 400), ("Сухое молоко", 20, 490, "молоко")]),
    recipe("Гречневая каша с изюмом", "Завтрак", [("Гречка", 100, 340), ("Изюм", 35, 299), ("Сахар", 15, 400), ("Масло растительное", 15, 899)]),
    recipe("Рисовая каша с курагой", "Завтрак", [("Рис", 100, 360), ("Курага", 35, 240), ("Сахар", 15, 400), ("Масло растительное", 15, 899)]),
    recipe("Кускус с овощами", "Обед", [("Кускус", 110, 376, "глютен"), ("Овощи сушёные", 25, 280), ("Масло растительное", 20, 899), ("Сухари", 40, 350, "глютен")], 5),
    recipe("Чечевичный суп", "Обед", [("Чечевица", 100, 350), ("Картофель сушёный", 40, 340), ("Овощи сушёные", 25, 280), ("Масло растительное", 20, 899)], 18),
    recipe("Картофельное пюре с овощами", "Обед", [("Картофельные хлопья", 110, 340), ("Овощи сушёные", 30, 280), ("Масло растительное", 25, 899)], 5),
    recipe("Гречка с сушёным мясом", "Ужин", [("Гречка", 130, 340), ("Мясо сушёное", 40, 400, "мясо"), ("Овощи сушёные", 20, 280), ("Масло растительное", 20, 899)], 15),
    recipe("Паста с томатами и сыром", "Ужин", [("Макароны", 130, 350, "глютен"), ("Томаты сушёные", 25, 260), ("Сыр", 35, 360, "молоко"), ("Масло растительное", 15, 899)], 12),
    recipe("Рис с чечевицей и овощами", "Ужин", [("Рис", 90, 360), ("Чечевица", 60, 350), ("Овощи сушёные", 25, 280), ("Масло растительное", 25, 899)], 18),
    recipe("Картофель с сушёными грибами", "Ужин", [("Картофельные хлопья", 130, 340), ("Грибы сушёные", 25, 280), ("Овощи сушёные", 20, 280), ("Масло растительное", 30, 899)], 7),
    recipe("Орехи, сухофрукты и шоколад", "Перекус", [("Орехи", 65, 600, "орехи"), ("Курага", 50, 240), ("Шоколад тёмный", 40, 550)], 0),
    recipe("Финики и фруктовые пастилки", "Перекус", [("Финики", 80, 280), ("Пастила фруктовая", 60, 320), ("Семечки очищенные", 40, 580)], 0),
]


def generate(trip: Trip, variant: str) -> Trip:
    trip = trip.model_copy(deep=True)
    excluded = {tag for p in trip.participants for tag in p.exclusions}
    meals = []
    for day in range(1, trip.days + 1):
        for ki, kind in enumerate(["Завтрак", "Обед", "Ужин", "Перекус"]):
            if day == trip.days and kind == "Ужин":
                continue
            candidates = [r for r in RECIPES if r["kind"] == kind and not any(excluded.intersection(i["tags"]) for i in r["ingredients"])]
            if not candidates:
                raise PlanningError(f"Не найден подходящий {kind.lower()} с заданными исключениями. Измените меню вручную или уточните ограничения.")
            if variant == "light":
                candidates.sort(key=lambda r: sum(i["grams"] for i in r["ingredients"]))
            elif variant == "simple":
                candidates.sort(key=lambda r: (r["cooking_minutes"], len(r["ingredients"])))
            chosen = candidates[(day - 1 + ki) % len(candidates)] if variant == "balanced" else candidates[(day - 1) % min(2, len(candidates))]
            meals.append(Meal(id=f"d{day}_{ki}", day=day, **chosen))
    n = len(trip.participants)
    gear: list[Gear] = []
    for index in range((n + 2) // 3):
        for part, weight in [("Тент", 1250), ("Внутренняя палатка", 1050), ("Дуги и колышки", 650)]:
            gear.append(Gear(id=f"tent{index}_{weight}", name=f"Палатка {index + 1} · {part.lower()}", category="Лагерь", weight_g=weight))
    gear.extend([
        Gear(id="stove", name="Горелка и ветрозащита", category="Кухня", weight_g=420),
        Gear(id="pot", name=f"Котелок {max(2, (n + 1) // 2)} л", category="Кухня", weight_g=650),
        Gear(id="repair", name="Ремнабор", category="Ремнабор", weight_g=550),
        Gear(id="firstaid", name="Групповая аптечка", category="Аптечка", weight_g=900),
        Gear(id="kitchen", name="Хознабор и мусорные пакеты", category="Кухня", weight_g=250),
    ])
    # Prototype estimate: editable 25 g per person per day, 20% reserve, full canisters.
    gas_need = Decimal(n * trip.days * 25) * Decimal("1.2")
    cylinders = int((gas_need / Decimal(450)).to_integral_value(rounding="ROUND_CEILING"))
    for index in range(cylinders):
        gear.append(Gear(id=f"gas{index}", name=f"Газовый баллон 450 г · № {index + 1}", category="Топливо", weight_g=660))
    trip.meals, trip.gear = meals, gear
    trip.food_packing = {}
    trip.assignments, trip.locked_ids, trip.distribution_hash = {}, [], None
    return trip


def present(trip: Trip) -> dict:
    items = cargo(trip)
    people = {p.id: p for p in trip.participants}
    ids = {i["id"] for i in items}
    warnings = []
    exclusions = {tag for p in trip.participants for tag in p.exclusions}
    for meal in trip.meals:
        if any(exclusions.intersection(i.tags) for i in meal.ingredients):
            warnings.append(f"День {meal.day}, {meal.title}: есть исключённые группой продукты")
    totals: dict[str, dict] = {}
    kcal = Decimal(0)
    for meal in trip.meals:
        for i in meal.ingredients:
            grams = Decimal(ingredient_weight(i, trip))
            line = totals.setdefault(product_key(i.name), {"name": i.name, "grams": Decimal(0)})
            line["grams"] += grams
            kcal += grams * Decimal(str(i.kcal_per_100)) / 100
    loads = {p.id: 0 for p in trip.participants}
    for item in items:
        person = trip.assignments.get(item["id"])
        if person in people:
            loads[person] += item["weight_g"]
    valid = bool(items) and trip.distribution_hash == fingerprint(trip) and set(trip.assignments) == ids and all(v in people for v in trip.assignments.values())
    locked = {p.id: sum(i["weight_g"] for i in items if i["id"] in trip.locked_ids and trip.assignments.get(i["id"]) == p.id) for p in trip.participants}
    try:
        goals = targets(trip, sum(i["weight_g"] for i in items), locked)
    except PlanningError as error:
        goals = {p.id: 0 for p in trip.participants}
        warnings.append(str(error))
    if not trip.meals:
        warnings.append("Меню пока не составлено")
    if items and not valid:
        warnings.append("Распределение требует пересчёта")
    return {
        "trip": trip.model_dump(mode="json"),
        "cargo": items,
        "shopping": [{"name": x["name"], "grams": rounded(x["grams"])} for x in sorted(totals.values(), key=lambda x: x["name"])],
        "summary": {
            "days": trip.days, "food_g": sum(i["weight_g"] for i in items if i["kind"] == "food"),
            "gear_g": sum(g.weight_g for g in trip.gear), "total_g": sum(i["weight_g"] for i in items),
            "packed": sum(i["packed"] for i in items), "item_count": len(items),
            "kcal_per_person_day": rounded(kcal / portions(trip) / trip.days) if trip.meals else 0,
            "distribution_valid": valid, "loads": loads, "targets": {k: round(v) for k, v in goals.items()},
            "warnings": list(dict.fromkeys(warnings)),
        },
    }


def demo_trip() -> Trip:
    trip = Trip(
        id="demo-khibiny", title="Хибины. За перевалами", region="Кольский полуостров, Мурманская область",
        start_date="2027-07-12", end_date="2027-07-18",
        notes="Пеший маршрут с палатками. Все продукты берём со старта. Последний ужин — после выхода с маршрута.",
        participants=[Participant(id=f"p{i}", name=name, role=role, base_weight_g=base, gender=gender) for i, (name, role, base, gender) in enumerate([
            ("Алексей", "Организатор", 6200, "male"), ("Мария", "Завпит", 5400, "female"), ("Дмитрий", "Завснар", 6800, "male"),
            ("Анна", "Медик", 5700, "female"), ("Михаил", "Ремонтник", 6100, "male"), ("София", "Участник", 5200, "female"),
        ])],
    )
    trip = generate(trip, "balanced")
    trip = distribute(trip)
    for g in trip.gear[:3]:
        g.packed = True
    return trip
