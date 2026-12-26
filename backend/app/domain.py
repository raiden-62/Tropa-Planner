import hashlib
import json
from decimal import Decimal, ROUND_HALF_UP

from .equipment import GearDetails, plan_equipment
from .food import built_in_products, derived_mixtures, has_food_restrictions, meal_issues, nutrition_summary, shopping_rows
from .food_models import day_people, ingredient_mass
from .models import Gear, Ingredient, Meal, Participant, Trip, food_id, product_key
from .questionnaire import diet_conflict, preference_rating


class PlanningError(ValueError):
    pass


def rounded(value: Decimal) -> int:
    return int(value.quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def ingredient_weight(ingredient: Ingredient, trip: Trip, meal: Meal | None = None) -> int:
    return rounded(ingredient_mass(trip, meal, ingredient))


def meal_weight(meal: Meal, trip: Trip) -> int:
    return sum(ingredient_weight(i, trip, meal) for i in meal.ingredients)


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
            grams = ingredient_weight(ingredient, trip, meal)
            unit["content_g"] += grams
            unit["uses"].append({"day": meal.day, "kind": meal.kind, "meal": meal.title, "grams": grams})
    if any(row.reserve_g or row.reserve_percent for row in trip.purchase_settings.values()):
        for line in shopping_rows(trip):
            if line["reserve_g"]:
                key = f'reserve_{line["id"]}'
                units[key] = {
                    "id": key, "product": line["name"], "name": f'{line["name"]} · резерв',
                    "category": "Продукты", "kind": "food", "scope": "reserve",
                    "content_g": line["reserve_g"], "uses": [],
                }
    for key, unit in units.items():
        packing = trip.food_packing.get(key)
        unit["packaging_g"] = 0 if not unit["content_g"] else packing.packaging_g if packing else (5 if unit["scope"] == "meal" else 15)
        unit["packed"] = packing.packed if packing else False
        unit["packer_id"] = packing.packer_id if packing else None
        unit["portioned"] = packing.portioned if packing else False
        unit["handed_over"] = packing.handed_over if packing else False
        unit["weight_g"] = unit["content_g"] + unit["packaging_g"]
    return list(units.values())


def cargo(trip: Trip) -> list[dict]:
    return [
        {"id": f"gear_{g.id}", "name": g.name, "category": g.category, "weight_g": g.adjusted_weight_g, "packed": g.packed, "kind": "gear"}
        for g in trip.gear if not g.in_reserve
    ] + food_cargo(trip)


def fingerprint(trip: Trip, items: list[dict] | None = None) -> str:
    data = {
        "participants": [{"id": p.id, "factor": float(p.load_factor)} for p in trip.participants],
        "cargo": [{k: item[k] for k in ("id", "weight_g")} for item in (cargo(trip) if items is None else items)],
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


def distribute(trip: Trip, mode="distribution") -> Trip:
    trip = trip.model_copy(deep=True)
    all_items = cargo(trip)
    kind = {"gear_only": "gear", "food_only": "food", "food_balance": "food"}.get(mode)
    items = [i for i in all_items if not kind or i["kind"] == kind]
    fixed = {i["id"]: trip.assignments[i["id"]] for i in all_items
             if kind and i["kind"] != kind and i["id"] in trip.assignments}
    if not items and kind:
        raise PlanningError("Нет груза выбранного типа.")
    if mode == "food_balance":
        if len(fixed) != len(all_items) - len(items):
            raise PlanningError("Сначала назначьте переносчиков снаряжения.")
        items = all_items
    if not items:
        raise PlanningError("Сначала добавьте снаряжение или составьте меню")
    if any(item["weight_g"] is None for item in items):
        raise PlanningError("Укажите неизвестный вес снаряжения перед распределением")
    people = {p.id: p for p in trip.participants}
    by_id = {item["id"]: item for item in items}
    assignments = {}
    loads = {p.id: 0 for p in trip.participants}
    for key in set(trip.locked_ids).union(fixed):
        if key in fixed and key not in by_id:
            continue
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
    trip.assignments = {**fixed, **assignments}
    trip.distribution_hash = fingerprint(trip) if len(trip.assignments) == len(all_items) else None
    return trip


# Approximate protein, fat and carbs per 100 g of the packed product.
MACROS = {
    "Соль": (0,0,0), "Чай": (0,0,0), "Приправы": (10,6,39), "Овсяные хлопья": (13,7,64),
    "Яблоки сушёные": (2,1,59), "Сахар": (0,0,100), "Сухое молоко": (26,26,38),
    "Гречка": (13,3,65), "Изюм": (3,0.5,71), "Масло растительное": (0,99.9,0),
    "Рис": (7,1,81), "Курага": (5,0.5,54), "Кускус": (13,1,79), "Овощи сушёные": (10,2,56),
    "Сухари": (11,3,70), "Чечевица": (25,2,58), "Картофель сушёный": (8,1,75),
    "Картофельные хлопья": (8,1,75), "Мясо сушёное": (60,17,2), "Макароны": (12,2,71),
    "Томаты сушёные": (14,3,44), "Сыр": (25,28,2), "Грибы сушёные": (30,4,36),
    "Орехи": (18,54,11), "Шоколад тёмный": (6,36,50), "Финики": (2,0.5,67),
    "Пастила фруктовая": (1,0,79), "Семечки очищенные": (21,50,12), "Рисовые хлопья": (7,1,78),
    "Галеты": (10,8,70), "Овощная намазка": (2,10,8), "Рисовые хлебцы": (8,3,80),
    "Хумус": (8,14,16), "Фасоль консервированная": (7,1,18),
}


def recipe(title: str, kind: str, ingredients: list[tuple], minutes: int = 10, water: int | None = None) -> dict:
    ingredients = list(ingredients)
    if kind in {"Обед", "Ужин"}:
        ingredients += [("Соль", 1, 0), ("Приправы", 0.5, 250)]
    if minutes and kind != "Перекус":
        ingredients += [("Чай", 2, 0)]
    return {
        "title": title, "kind": kind, "cooking_minutes": minutes, "requires_heat": bool(minutes),
        "water_ml": water if water is not None else (None if minutes else 0),
        "ingredients": [Ingredient(id=f"i{index}", name=i[0], grams=i[1], kcal_per_100=i[2], protein_per_100=MACROS[i[0]][0], fat_per_100=MACROS[i[0]][1], carbs_per_100=MACROS[i[0]][2], tags=list(i[3:])).model_dump() for index, i in enumerate(ingredients)],
    }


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
    recipe("Мюсли с фруктами без варки", "Завтрак", [("Рисовые хлопья", 100, 350), ("Изюм", 35, 299), ("Яблоки сушёные", 20, 250)], 0, 200),
    recipe("Галеты с овощной намазкой", "Обед", [("Галеты", 90, 390, "глютен"), ("Овощная намазка", 80, 130), ("Финики", 45, 280)], 0),
    recipe("Рисовые хлебцы с хумусом", "Обед", [("Рисовые хлебцы", 90, 380), ("Хумус", 100, 220), ("Курага", 30, 240)], 0),
    recipe("Фасоль с овощами и хлебцами", "Ужин", [("Фасоль консервированная", 190, 110), ("Рисовые хлебцы", 90, 380), ("Масло растительное", 15, 899)], 0),
]


MEAL_KINDS = ("Завтрак", "Обед", "Ужин", "Перекус")
PREFERENCE_WEIGHTS = {"love": 3, "eat": 1, "dislike": -2, "untried": 0}


def food_catalog() -> dict:
    return {"products": built_in_products(RECIPES), "recipes": [{"id": f"recipe_{index + 1}", "day": 1, **entry} for index, entry in enumerate(RECIPES)]}


def recipe_preference(person, recipe, *, include_survey: bool = False) -> int:
    score = 2 * PREFERENCE_WEIGHTS.get(preference_rating(person, "meal", recipe["title"]), 0)
    return score + sum(
        PREFERENCE_WEIGHTS.get(preference_rating(person, "product", item["name"], include_survey=include_survey), 0)
        for item in recipe["ingredients"]
    )


def compatible_recipe(recipe, person, mixtures=None) -> bool:
    ingredients = recipe["ingredients"]
    mixes = mixtures or {}
    parts = [part for item in ingredients for part in mixes.get(product_key(item["name"]), {}).get("components", [])]
    return not diet_conflict(person, recipe["title"], [*ingredients, *parts]) and not (
        has_food_restrictions(person) and any(
            not mixes.get(product_key(item["name"]), item)["composition_known"] for item in ingredients
        )
    )


def pick_recipe(candidates, profile, usage, preferences=None):
    def rank(candidate):
        recipe, eaters = candidate
        common = (-len(eaters),)
        score = preferences[recipe["id"]] if preferences is not None else None
        preference = -sum(score[person.id] if score is not None else recipe_preference(person, recipe) for person in eaters)
        mass = sum(item["grams"] for item in recipe["ingredients"])
        repeats = usage.get(recipe["id"], 0)
        if profile == "light":
            return (*common, mass, repeats, preference)
        if profile == "simple":
            return (*common, recipe["cooking_minutes"], len(recipe["ingredients"]), repeats, preference)
        return (*common, preference, repeats)

    return min(candidates, key=rank)


def generated_meals(trip: Trip, variant: str) -> list[Meal]:
    defaults = {entry["id"]: entry for entry in food_catalog()["recipes"]} if trip.use_builtin_recipes else {}
    defaults.update({entry.id: entry.model_dump() for entry in trip.recipes})
    recipes = list(defaults.values())
    mixtures = derived_mixtures(trip)
    allowed = {
        entry["id"]: {person.id for person in trip.participants if not has_food_restrictions(person) or compatible_recipe(entry, person, mixtures)}
        for entry in recipes
    }
    preferences = {
        entry["id"]: {person.id: recipe_preference(person, entry) if person.preferences else 0 for person in trip.participants}
        for entry in recipes
    }
    skipped = {(slot.day, slot.kind) for slot in trip.skipped_meals}
    usage: dict[str, int] = {}
    meals = []
    for day in range(1, trip.days + 1):
        roster = day_people(trip, day)
        daily = [person for person in trip.participants if person.id in roster]
        for index, kind in enumerate(MEAL_KINDS):
            if (day, kind) in skipped:
                continue
            can_heat = trip.hot_meals == "all" or (trip.hot_meals == "breakfast_dinner" and kind in {"Завтрак", "Ужин"})
            available = [entry for entry in recipes if entry["kind"] == kind and (
                can_heat or not (entry["requires_heat"] if entry["requires_heat"] is not None else entry["cooking_minutes"] > 0)
            )]
            remaining = daily[:]
            alternate = 0
            while remaining:
                matches = [(entry, [person for person in remaining if person.id in allowed[entry["id"]]]) for entry in available]
                matches = [match for match in matches if match[1]]
                if not matches:
                    raise PlanningError(f"День {day}, {kind.lower()}: нет подходящих блюд. Уточните ограничения, режим нагрева или добавьте рецепт.")
                chosen, eaters = pick_recipe(matches, variant, usage, preferences)
                ids = {person.id for person in eaters}
                meal_id = f"d{day}_{index}" if alternate == 0 else f"d{day}_{index}_{alternate}"
                meals.append(Meal(**{
                    **chosen, "id": meal_id, "day": day,
                    "eater_ids": None if len(eaters) == len(daily) else [person.id for person in eaters],
                }))
                usage[chosen["id"]] = usage.get(chosen["id"], 0) + 1
                remaining = [person for person in remaining if person.id not in ids]
                alternate += 1
    return meals


def generate(trip: Trip, variant: str, equipment_only=False) -> Trip:
    trip = trip.model_copy(deep=True)
    meals = trip.meals if equipment_only else generated_meals(trip, variant)
    n = len(trip.participants)
    gear: list[Gear] = []
    nights = trip.days - 1 if trip.overnights is None else trip.overnights
    if nights:
        for index in range((n + 2) // 3):
            gear.append(Gear(id=f"tent{index}", name=f"Трёхместная палатка · {index + 1}", category="Лагерь",
                             weight_g=2950, equipment=GearDetails(kind="tent", seats=3, found=False)))
    if any(meal.requires_heat if meal.requires_heat is not None else meal.cooking_minutes > 0 for meal in meals):
        pot_l = max(2, (n + 1) // 2)
        gear.extend([
            Gear(id="stove", name="Горелка и ветрозащита", category="Кухня", weight_g=420,
                 equipment=GearDetails(kind="stove", found=False)),
            Gear(id="pot", name=f"Котелок {pot_l} л", category="Кухня", weight_g=650,
                 equipment=GearDetails(kind="pot", volume_l=pot_l, found=False)),
        ])
    if trip.equipment_rules.require_repair:
        gear.append(Gear(id="repair", name="Ремнабор", category="Ремнабор", weight_g=550, equipment=GearDetails(found=False)))
    if trip.equipment_rules.require_first_aid:
        gear.append(Gear(id="firstaid", name="Групповая аптечка", category="Аптечка", weight_g=900, equipment=GearDetails(found=False)))
    trip.meals = meals
    suggested = plan_equipment(trip, fallback=gear)
    if equipment_only:
        existing = {g.id for g in trip.gear}
        names = {g.name.casefold() for g in trip.gear}
        trip.gear.extend(g for g in suggested if g.id not in existing and g.name.casefold() not in names and g.category not in {"Ремнабор", "Аптечка"})
        return trip
    trip.gear = suggested
    trip.food_packing = {}
    trip.handoffs = []
    trip.assignments, trip.locked_ids, trip.distribution_hash = {}, [], None
    return trip


def present(trip: Trip, issues: list[dict] | None = None, mixtures=None) -> dict:
    items = cargo(trip)
    people = {p.id: p for p in trip.participants}
    ids = {i["id"] for i in items}
    warnings = [issue["message"] for issue in (meal_issues(trip, mixtures) if issues is None else issues)]
    procurement = shopping_rows(trip)
    nutrition = nutrition_summary(trip, mixtures)
    kcal = nutrition["per_person_day"]["kcal"]
    unknown_weights = [item["id"] for item in items if item["weight_g"] is None]
    weighed = [item for item in items if item["weight_g"] is not None]
    loads = {p.id: 0 for p in trip.participants}
    for item in weighed:
        person = trip.assignments.get(item["id"])
        if person in people:
            loads[person] += item["weight_g"]
    valid = bool(trip.distribution_hash and items) and not unknown_weights and set(trip.assignments) == ids and trip.distribution_hash == fingerprint(trip, items)
    total = sum(i["weight_g"] for i in weighed)
    factors = sum(p.load_factor for p in trip.participants)
    goals = {p.id: total * p.load_factor / factors for p in trip.participants}
    if unknown_weights:
        warnings.append("Часть снаряжения без известного веса. Итоги неполные.")
    if not trip.meals:
        warnings.append("Меню пока не составлено")
    if items and not valid:
        warnings.append("Распределение требует пересчёта")
    return {
        "trip": trip.model_dump(mode="json"),
        "cargo": items,
        "shopping": [{"name": row["name"], "grams": row["grams"]} for row in procurement],
        "procurement": procurement,
        "nutrition": nutrition,
        "summary": {
            "days": trip.days, "food_g": sum(i["weight_g"] for i in weighed if i["kind"] == "food"),
            "gear_g": sum(i["weight_g"] for i in weighed if i["kind"] == "gear"), "total_g": sum(i["weight_g"] for i in weighed),
            "unknown_weight_ids": unknown_weights,
            "packed": sum(i["packed"] for i in items), "item_count": len(items),
            "kcal_per_person_day": rounded(Decimal(str(kcal["known"]))) if trip.meals and nutrition["person_days"] and kcal["complete"] else None,
            "distribution_valid": valid, "loads": loads, "targets": {k: round(v) for k, v in goals.items()},
            "unassigned_g": total - sum(loads.values()),
            "warnings": list(dict.fromkeys(warnings)),
        },
    }


def demo_trip() -> Trip:
    from .summer import summer_trip
    return summer_trip().model_copy(update={"id": "demo-summer"})
