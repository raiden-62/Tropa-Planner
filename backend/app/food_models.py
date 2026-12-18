from decimal import Decimal, ROUND_HALF_UP
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


MealKind = Literal["Завтрак", "Обед", "Ужин", "Перекус"]


class FoodModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, allow_inf_nan=False)


class Product(FoodModel):
    name: str = Field(min_length=1, max_length=80)
    unit: Literal["г", "мл", "шт"] = "г"
    grams_per_unit: float | None = Field(default=None, gt=0, le=5000)
    tags: list[str] = Field(default_factory=list, max_length=10)
    composition_known: bool = True
    kcal_per_100: float | None = Field(default=None, ge=0, le=1000)
    protein_per_100: float | None = Field(default=None, ge=0, le=100)
    fat_per_100: float | None = Field(default=None, ge=0, le=100)
    carbs_per_100: float | None = Field(default=None, ge=0, le=100)


class PurchaseSettings(FoodModel):
    in_stock_g: float | None = Field(default=None, ge=0, le=50_000_000)
    package_g: float | None = Field(default=None, gt=0, le=50_000_000)
    yield_percent: float = Field(default=100, ge=1, le=100)
    reserve_percent: float = Field(default=0, ge=0, le=100)
    reserve_g: float = Field(default=0, ge=0, le=10_000_000)
    buyer_id: str | None = Field(default=None, max_length=80)
    purchased: bool = False

    @model_validator(mode="after")
    def one_reserve_rule(self):
        if self.reserve_percent and self.reserve_g:
            raise ValueError("Укажите запас в граммах или в процентах")
        return self


class NutrientRange(FoodModel):
    minimum: float | None = Field(default=None, ge=0, le=50_000)
    maximum: float | None = Field(default=None, ge=0, le=50_000)

    @model_validator(mode="after")
    def ordered(self):
        if self.minimum is not None and self.maximum is not None and self.minimum > self.maximum:
            raise ValueError("Минимум показателя не может быть больше максимума")
        return self


class NutritionTargets(FoodModel):
    kcal: NutrientRange = Field(default_factory=NutrientRange)
    protein: NutrientRange = Field(default_factory=NutrientRange)
    fat: NutrientRange = Field(default_factory=NutrientRange)
    carbs: NutrientRange = Field(default_factory=NutrientRange)


class MealSlot(FoodModel):
    day: int = Field(ge=1, le=30)
    kind: MealKind


def key_for_product(name: str) -> str:
    return " ".join(name.lower().replace("ё", "е").split())


class PortionNorm(FoodModel):
    first_g: float | None = Field(default=None, gt=0, le=5000)
    second_g: float | None = Field(default=None, gt=0, le=5000)


def metric_value(value) -> Decimal:
    return Decimal(str(value))


def day_people(trip, day: int) -> set[str]:
    attendance = trip.food_attendance.get(day)
    return {person.id for person in trip.participants} if attendance is None else set(attendance)


def meal_people(trip, meal) -> set[str]:
    attendance = day_people(trip, meal.day)
    return attendance if meal.eater_ids is None else attendance.intersection(meal.eater_ids)


def eater_count(trip, meal=None) -> int:
    return len(trip.participants) if meal is None else len(meal_people(trip, meal))


def ingredient_mass(trip, meal, item) -> Decimal:
    if item.weight_override_g is not None:
        return metric_value(item.weight_override_g)
    count = item.eater_count_override if item.eater_count_override is not None else eater_count(trip, meal)
    norm = trip.food_norms.get(f"{meal.kind}:{key_for_product(item.name)}") if meal else None
    grams = item.grams
    if norm is not None:
        second_period = trip.food_second_period_day is not None and meal.day >= trip.food_second_period_day
        grams = (norm.second_g if second_period else None) or norm.first_g or grams
    return metric_value(grams) * count


def edible_masses(trip) -> dict[str, Decimal]:
    result: dict[str, Decimal] = {}
    for meal in trip.meals:
        for item in meal.ingredients:
            key = key_for_product(item.name)
            result[key] = result.get(key, Decimal(0)) + ingredient_mass(trip, meal, item)
    return result


def reserve_amount(settings: PurchaseSettings, planned: Decimal) -> int:
    amount = metric_value(settings.reserve_g) or (planned * metric_value(settings.reserve_percent) / 100)
    return int(amount.to_integral_value(rounding=ROUND_HALF_UP))


def reserve_cargo_ids(trip) -> set[str]:
    base = edible_masses(trip)
    return {
        f"reserve_{key}" for key, settings in trip.purchase_settings.items()
        if reserve_amount(settings, base.get(key, Decimal(0))) > 0
    }


def validate_food_plan(trip):
    participant_ids = {participant.id for participant in trip.participants}
    for day, roster in trip.food_attendance.items():
        if not 1 <= day <= 30 or len(set(roster)) != len(roster) or not participant_ids.issuperset(roster):
            raise ValueError("Состав дня должен содержать уникальных участников выезда.")
    assigned: dict[tuple[int, str], set[str]] = {}
    skipped = {(slot.day, slot.kind) for slot in trip.skipped_meals}
    if len(skipped) != len(trip.skipped_meals) or any(day > trip.days for day, _ in skipped):
        raise ValueError("Проверьте дни и повторения в списке пропущенных приёмов пищи")
    for meal in trip.meals:
        slot = (meal.day, meal.kind)
        if slot in skipped:
            raise ValueError("Пропущенный приём пищи не может содержать блюда")
        eaters = participant_ids if meal.eater_ids is None else set(meal.eater_ids)
        if meal.eater_ids is not None and (len(eaters) != len(meal.eater_ids) or not eaters.issubset(participant_ids)):
            raise ValueError("Проверьте список едоков: все должны быть участниками похода")
        previous = assigned.setdefault(slot, set())
        if previous & eaters:
            raise ValueError("Участник не может быть едоком двух блюд одного приёма пищи")
        previous.update(eaters)
    for collection in ([key_for_product(p.name) for p in trip.products], [r.id for r in trip.recipes]):
        if len(set(collection)) != len(collection):
            raise ValueError("Продукты и рецепты каталога должны быть уникальны")
    for key, settings in trip.purchase_settings.items():
        if not key or len(key) > 80 or key_for_product(key) != key:
            raise ValueError("Проверьте название продукта для закупки")
        if settings.buyer_id is not None and settings.buyer_id not in participant_ids:
            raise ValueError("Покупатель должен быть участником похода")
    for packing in trip.food_packing.values():
        if packing.packer_id is not None and packing.packer_id not in participant_ids:
            raise ValueError("Фасовщик должен быть участником похода")
