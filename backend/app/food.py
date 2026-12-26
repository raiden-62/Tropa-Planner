from collections import defaultdict
from decimal import Decimal, ROUND_CEILING, ROUND_HALF_UP

from .food_models import PurchaseSettings, day_people, eater_count, ingredient_mass, key_for_product, meal_people, metric_value, reserve_amount
from .mixtures import mixture_report


NUTRIENTS = {
    "kcal": ("kcal_per_100", "Калорийность"),
    "protein": ("protein_per_100", "Белки"),
    "fat": ("fat_per_100", "Жиры"),
    "carbs": ("carbs_per_100", "Углеводы"),
}


def has_food_restrictions(person):
    return bool(person.exclusions or any(p.rating in {"avoid", "allergy"} for p in getattr(person, "preferences", []))
                or any(answer.rating in {"avoid", "allergy"} for answer in getattr(person, "food_answers", {}).values()))


def derived_mixtures(trip):
    if not trip.food_mixtures:
        return {}
    from .domain import food_catalog

    return mixture_report(trip, food_catalog()["products"])


def meal_issues(trip, mixtures=None, *, meals=None):
    from .questionnaire import BLOCKING_RATINGS, diet_conflict, preference_key, ratings_by_product

    issues = []
    mixtures = derived_mixtures(trip) if mixtures is None else mixtures
    restricted = {person.id: person for person in trip.participants if has_food_restrictions(person)}
    for meal in trip.meals if meals is None else meals:
        eaters = tuple(restricted[person_id] for person_id in meal_people(trip, meal) if person_id in restricted)
        heated = meal.requires_heat if meal.requires_heat is not None else meal.cooking_minutes > 0
        if heated and (trip.hot_meals == "none" or trip.hot_meals == "breakfast_dinner" and meal.kind not in {"Завтрак", "Ужин"}):
            issues.append({
                "code": "meal_heat_conflict", "meal_id": meal.id,
                "message": f"День {meal.day}, {meal.title}: нагрев не предусмотрен для этого приёма пищи",
            })
        blend_parts = [component for item in meal.ingredients for component in mixtures.get(key_for_product(item.name), {}).get("components", [])]
        if any(diet_conflict(person, meal.title, [*meal.ingredients, *blend_parts]) for person in eaters):
            issues.append({
                "code": "food_conflict", "meal_id": meal.id,
                "message": f"День {meal.day}, {meal.title}: есть исключённые продукты или блюда для одного из едоков",
            })
        survey_restrictions = any(
            answer.rating in BLOCKING_RATINGS for person in eaters for answer in getattr(person, "food_answers", {}).values()
        )
        if eaters and any(
            not mixtures.get(key_for_product(item.name), {"composition_known": item.composition_known})["composition_known"]
            or survey_restrictions and preference_key(item.name) not in ratings_by_product()
            for item in meal.ingredients
        ):
            issues.append({
                "code": "food_composition_unknown", "meal_id": meal.id,
                "message": f"День {meal.day}, {meal.title}: проверьте состав и сопоставление продуктов с пищевой анкетой",
            })
    return issues


def portion_measure(meal, item, trip):
    return ingredient_mass(trip, meal, item)


def precise(value: Decimal) -> float:
    return float(value.quantize(Decimal("0.001"), rounding=ROUND_HALF_UP))


def shopping_rows(trip):
    products = {key_for_product(p.name): p for p in trip.products}
    items = {}
    for meal in trip.meals:
        for item in meal.ingredients:
            key = key_for_product(item.name)
            row = items.setdefault(key, {"name": item.name, "uses": [], "grams": Decimal(0)})
            grams = portion_measure(meal, item, trip)
            row["grams"] += grams
            row["uses"].append({"day": meal.day, "kind": meal.kind, "meal": meal.title, "grams": precise(grams)})
    for key, settings in trip.purchase_settings.items():
        if settings.reserve_g:
            product = products.get(key)
            items.setdefault(key, {"name": product.name if product else key, "uses": [], "grams": Decimal(0)})

    result = []
    for key, row in items.items():
        settings = trip.purchase_settings.get(key, PurchaseSettings())
        reserve = reserve_amount(settings, row["grams"])
        required = (row["grams"] + reserve) * 100 / metric_value(settings.yield_percent)
        in_stock = metric_value(settings.in_stock_g) if settings.in_stock_g is not None else None
        shortage = max(Decimal(0), required - in_stock) if in_stock is not None else None
        package = metric_value(settings.package_g) if settings.package_g else None
        packages = int((shortage / package).to_integral_value(rounding=ROUND_CEILING)) if shortage is not None and package else None
        purchased = shortage if packages is None else packages * package
        result.append({
            "id": key, "name": row["name"], "grams": precise(row["grams"]), "reserve_g": reserve,
            "required_g": precise(required), "in_stock_g": precise(in_stock) if in_stock is not None else None,
            "missing_g": precise(shortage) if shortage is not None else None,
            "package_g": settings.package_g, "package_count": packages, "purchase_g": precise(purchased) if purchased is not None else None,
            "surplus_g": precise(max(Decimal(0), in_stock + purchased - required)) if purchased is not None else None,
            "buyer_id": settings.buyer_id, "purchased": settings.purchased, "uses": row["uses"],
        })
    return sorted(result, key=lambda row: row["name"].casefold())


def empty_nutrition():
    return {key: [Decimal(0), set()] for key in NUTRIENTS}


def add_nutrition(target, source):
    for key in NUTRIENTS:
        target[key][0] += source[key][0]
        target[key][1].update(source[key][1])


def nutrition_values(totals, divisor=1):
    return {
        key: {"known": precise(value / divisor), "complete": not unknown, "unknown_products": sorted(unknown)}
        for key, (value, unknown) in totals.items()
    }


def nutrition_summary(trip, mixtures=None):
    mixtures = derived_mixtures(trip) if mixtures is None else mixtures
    totals = empty_nutrition()
    days = defaultdict(empty_nutrition)
    meals = {}
    for meal in trip.meals:
        values = empty_nutrition()
        mass = Decimal(0)
        for item in meal.ingredients:
            grams = portion_measure(meal, item, trip)
            mass += grams
            if not grams:
                continue
            mixture = mixtures.get(key_for_product(item.name))
            for key, (field, _) in NUTRIENTS.items():
                value = mixture["nutrition"][field] if mixture else getattr(item, field)
                if value is None:
                    values[key][1].add(item.name)
                else:
                    values[key][0] += grams * metric_value(value) / 100
        add_nutrition(totals, values)
        add_nutrition(days[meal.day], values)
        meals[meal.id] = {"grams": precise(mass), "eaters": eater_count(trip, meal), "values": nutrition_values(values)}

    person_days = sum(len(day_people(trip, day)) for day in range(1, trip.days + 1))
    per_person_day = nutrition_values(totals, max(1, person_days))
    comparisons = {}
    for key, metric in per_person_day.items():
        limits = getattr(trip.nutrition_targets, key)
        if limits.minimum is None and limits.maximum is None:
            continue
        if not trip.meals or not person_days or not metric["complete"]:
            result = "unknown"
        elif limits.minimum is not None and metric["known"] < limits.minimum:
            result = "below"
        elif limits.maximum is not None and metric["known"] > limits.maximum:
            result = "above"
        else:
            result = "within"
        comparisons[key] = result
    return {
        "totals": nutrition_values(totals),
        "days": {day: nutrition_values(values) for day, values in sorted(days.items())},
        "meals": meals, "per_person_day": per_person_day, "person_days": person_days, "comparisons": comparisons,
    }


def built_in_products(recipes):
    products = {}
    for recipe in recipes:
        for item in recipe["ingredients"]:
            key = key_for_product(item["name"])
            products.setdefault(key, {"name": item["name"], "unit": "г", "grams_per_unit": None, **{
                field: item.get(field) for field, _ in NUTRIENTS.values()
            }, "tags": item["tags"], "composition_known": item["composition_known"]})
    return sorted(products.values(), key=lambda product: product["name"].casefold())
