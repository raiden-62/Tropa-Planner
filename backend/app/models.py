from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from typing import Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, HttpUrl, model_validator
from .food_models import MealSlot, NutritionTargets, PortionNorm, Product, PurchaseSettings, reserve_cargo_ids, validate_food_plan
from .equipment import EquipmentOffer, EquipmentRules, EquipmentSet, FuelPlan, GearDetails, validate_equipment
from .questionnaire import FoodPreference, SurveyAnswer, preference_key, validate_survey_answers
from .itinerary import Itinerary
from .todo_models import Todo
from .calendar_models import CalendarEvent
from .profile_models import ParticipantProfile, Tickets
from .mixtures import Mixture, validate_mixtures


def new_id() -> str:
    return uuid4().hex


class Model(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, allow_inf_nan=False)


class Participant(Model):
    id: str = Field(default_factory=new_id, pattern=r"^[a-zA-Z0-9_-]{1,80}$")
    name: str = Field(min_length=1, max_length=80)
    role: Literal["Организатор", "Завпит", "Завснар", "Ремонтник", "Реммастер", "Финансист", "Медик", "Участник"] = "Участник"
    base_weight_g: int = Field(default=6000, ge=0, le=100000)
    gender: Literal["male", "female", "unspecified"] = "unspecified"
    load_factor: float = Field(default=1, gt=0, le=3)
    load_category: str | None = Field(default=None, pattern=r"^[a-zA-Z0-9_-]{1,80}$")
    exclusions: list[Literal["мясо", "рыба", "молоко", "глютен", "орехи"]] = Field(default_factory=list, max_length=5)
    preferences: list[FoodPreference] = Field(default_factory=list, max_length=100)
    preference_comment: str = Field(default="", max_length=1000)
    food_answers: dict[str, SurveyAnswer] = Field(default_factory=dict, max_length=300)
    questionnaire_complete: bool = False
    profile: ParticipantProfile = Field(default_factory=ParticipantProfile)
    tickets: Tickets = Field(default_factory=Tickets)

    @model_validator(mode="before")
    @classmethod
    def discard_projection_marker(cls, data):
        if isinstance(data, dict) and "exclusions_hidden" in data:
            return {key: value for key, value in data.items() if key != "exclusions_hidden"}
        return data

    @model_validator(mode="after")
    def validate_preferences(self):
        if self.load_category is None:
            # Preserve the effective weights of documents written before categories existed.
            self.load_factor = 0.7 if self.gender == "female" else 1.0
        if len({(rule.kind, preference_key(rule.name)) for rule in self.preferences}) != len(self.preferences):
            raise ValueError("У продукта или блюда должна быть одна оценка")
        validate_survey_answers(self.food_answers)
        return self


def product_key(name: str) -> str:
    return " ".join(name.lower().replace("ё", "е").split())


def default_shared(name: str) -> bool:
    name = product_key(name)
    return name in {"соль", "сахар", "масло", "сухое молоко", "молоко сухое", "специи", "приправы", "чай"} or name.startswith(("масло ", "чай ", "специи ", "приправы "))


def food_id(meal_id: str, ingredient_id: str, name: str, carry_mode: str) -> str:
    if carry_mode == "shared":
        return "stock_" + product_key(name)
    return f"food_{meal_id}:{ingredient_id}"


class Ingredient(Model):
    id: str = Field(default_factory=new_id, pattern=r"^[a-zA-Z0-9_-]{1,80}$")
    name: str = Field(min_length=1, max_length=80)
    grams: float = Field(gt=0, le=5000)
    eater_count_override: int | None = Field(default=None, ge=0, le=40)
    weight_override_g: float | None = Field(default=None, ge=0, le=200000)
    packing_note: str = Field(default="", max_length=500)
    kcal_per_100: float | None = Field(default=None, ge=0, le=1000)
    protein_per_100: float | None = Field(default=None, ge=0, le=100)
    fat_per_100: float | None = Field(default=None, ge=0, le=100)
    carbs_per_100: float | None = Field(default=None, ge=0, le=100)
    composition_known: bool = True
    tags: list[str] = Field(default_factory=list, max_length=10)
    carry_mode: Literal["meal", "shared"] = "meal"

    @model_validator(mode="before")
    @classmethod
    def choose_default_carry_mode(cls, data):
        if isinstance(data, dict) and "carry_mode" not in data:
            data = {**data, "carry_mode": "shared" if default_shared(data.get("name", "")) else "meal"}
        return data


class Meal(Model):
    id: str = Field(default_factory=new_id, pattern=r"^[a-zA-Z0-9_-]{1,80}$")
    day: int = Field(ge=1, le=30)
    kind: Literal["Завтрак", "Обед", "Ужин", "Перекус"]
    title: str = Field(min_length=1, max_length=120)
    ingredients: list[Ingredient] = Field(min_length=1, max_length=30)
    cooking_minutes: int = Field(default=0, ge=0, le=180)
    eater_ids: list[str] | None = Field(default=None, min_length=1, max_length=40)
    requires_heat: bool | None = None
    water_ml: float | None = Field(default=None, ge=0, le=5000)


class FoodPacking(Model):
    packaging_g: int = Field(ge=0, le=2000)
    packed: bool = False
    packer_id: str | None = None
    portioned: bool = False
    handed_over: bool = False


class Gear(Model):
    id: str = Field(default_factory=new_id, pattern=r"^[a-zA-Z0-9_-]{1,80}$")
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=1000)
    category: Literal["Лагерь", "Кухня", "Топливо", "Ремнабор", "Аптечка", "Другое"] = "Другое"
    weight_g: int | None = Field(default=None, gt=0, le=100000)
    weight_factor: float = Field(default=1, ge=0.001, le=10)
    owner: str = Field(default="Общее", max_length=80)
    holder: str = Field(default="", max_length=80)
    returned_on: date | None = None
    in_reserve: bool = False
    packed: bool = False
    equipment: GearDetails = Field(default_factory=GearDetails)

    @property
    def adjusted_weight_g(self) -> int | None:
        if self.weight_g is None:
            return None
        return int((Decimal(self.weight_g) * Decimal(str(self.weight_factor))).to_integral_value(rounding=ROUND_HALF_UP))

    @model_validator(mode="after")
    def check_possession(self):
        if self.in_reserve and self.equipment.set_id:
            raise ValueError("Переведите в резерв набор целиком после разделения на отдельные вещи")
        if self.in_reserve:
            self.packed = False
        if self.returned_on is not None:
            self.holder = self.owner
        return self


class MealReserve(Model):
    meals: list[Meal] = Field(default_factory=list, max_length=480)
    skipped_meals: list[MealSlot] = Field(default_factory=list, max_length=120)
    food_packing: dict[str, FoodPacking] = Field(default_factory=dict, max_length=5000)
    assignments: dict[str, str] = Field(default_factory=dict, max_length=5000)
    locked_ids: list[str] = Field(default_factory=list, max_length=5000)
    handoffs: list[str] = Field(default_factory=list, max_length=5000)


class CarryCategory(Model):
    id: str = Field(default_factory=new_id, pattern=r"^[a-zA-Z0-9_-]{1,80}$")
    name: str = Field(min_length=1, max_length=80)
    factor: float = Field(ge=0.01, le=3)


def default_carry_categories() -> list[CarryCategory]:
    return [
        CarryCategory(id="standard", name="М", factor=1),
        CarryCategory(id="light", name="Ж1", factor=0.7),
        CarryCategory(id="lighter", name="Ж2", factor=0.6),
    ]


class Trip(Model):
    schema_version: Literal[2] = 2
    id: str = Field(default_factory=new_id, pattern=r"^[a-zA-Z0-9_-]{1,80}$")
    version: int = Field(default=0, ge=0)
    title: str = Field(min_length=1, max_length=120)
    region: str = Field(default="", max_length=160)
    start_date: date
    end_date: date
    notes: str = Field(default="", max_length=2000)
    overnights: int | None = Field(default=None, ge=0, le=29)
    season: Literal["spring", "summer", "autumn", "winter", "unspecified"] = "unspecified"
    conditions: str = Field(default="", max_length=1000)
    hot_meals: Literal["all", "breakfast_dinner", "none"] = "all"
    route_url: HttpUrl | None = None
    itinerary: Itinerary = Field(default_factory=Itinerary)
    utc_offset_minutes: int = Field(default=180, ge=-720, le=840)
    todos: list[Todo] = Field(default_factory=list, max_length=300)
    calendar: list[CalendarEvent] = Field(default_factory=list, max_length=100)
    status: Literal["preparation", "finalized", "ready", "archived"] = "preparation"
    handoffs: list[str] = Field(default_factory=list, max_length=5000)
    participants: list[Participant] = Field(min_length=1, max_length=40)
    carry_categories: list[CarryCategory] = Field(default_factory=default_carry_categories, min_length=1, max_length=20)
    meals: list[Meal] = Field(default_factory=list, max_length=480)
    food_norms: dict[str, PortionNorm] = Field(default_factory=dict, max_length=1000)
    food_second_period_day: int | None = Field(default=None, ge=2, le=30)
    food_attendance: dict[int, list[str]] = Field(default_factory=dict, max_length=30)
    food_mixtures: list[Mixture] = Field(default_factory=list, max_length=50)
    meal_reserve: MealReserve = Field(default_factory=MealReserve)
    products: list[Product] = Field(default_factory=list, max_length=200)
    recipes: list[Meal] = Field(default_factory=list, max_length=100)
    use_builtin_recipes: bool = True
    purchase_settings: dict[str, PurchaseSettings] = Field(default_factory=dict, max_length=1000)
    medical_questions: dict[str, str] | None = Field(default=None, max_length=60)
    kit_requirements: dict[str, str] = Field(default_factory=dict, max_length=80)
    nutrition_targets: NutritionTargets = Field(default_factory=NutritionTargets)
    skipped_meals: list[MealSlot] = Field(default_factory=list, max_length=120)
    gear: list[Gear] = Field(default_factory=list, max_length=500)
    equipment_offers: list[EquipmentOffer] = Field(default_factory=list, max_length=500)
    equipment_sets: list[EquipmentSet] = Field(default_factory=list, max_length=80)
    fuel_plan: FuelPlan = Field(default_factory=FuelPlan)
    equipment_rules: EquipmentRules = Field(default_factory=EquipmentRules)
    food_packing: dict[str, FoodPacking] = Field(default_factory=dict, max_length=5000)
    assignments: dict[str, str] = Field(default_factory=dict, max_length=5000)
    locked_ids: list[str] = Field(default_factory=list, max_length=5000)
    distribution_hash: str | None = Field(default=None, max_length=64)

    @model_validator(mode="before")
    @classmethod
    def upgrade_legacy_document(cls, data):
        if not isinstance(data, dict) or data.get("schema_version") == 2:
            return data
        from copy import deepcopy
        data = deepcopy(data)
        data["schema_version"] = 2
        legacy = "balance_mode" in data or any(isinstance(p, dict) and ("capacity_g" in p or "portion_factor" in p) for p in data.get("participants", []))
        if not legacy:
            return data
        data.pop("balance_mode", None)
        for p in data.get("participants", []):
            p.pop("capacity_g", None)
            p.pop("portion_factor", None)
        for meal in data.get("meals", []):
            meal.pop("packaging_g", None)
            meal.pop("packed", None)
            for index, ingredient in enumerate(meal.get("ingredients", [])):
                ingredient.setdefault("id", f"i{index}")
        # Old whole-meal assignments cannot identify who holds each ingredient.
        data["assignments"] = {k: v for k, v in data.get("assignments", {}).items() if k.startswith("gear_")}
        data["locked_ids"] = [k for k in data.get("locked_ids", []) if k.startswith("gear_")]
        data["food_packing"] = {}
        data["distribution_hash"] = None
        return data

    @property
    def days(self) -> int:
        return (self.end_date - self.start_date).days + 1

    @model_validator(mode="after")
    def check_consistency(self):
        if not 1 <= self.days <= 30:
            raise ValueError("Продолжительность похода должна быть от 1 до 30 дней")
        if self.overnights is not None and self.overnights >= self.days:
            raise ValueError("Число ночёвок должно быть меньше длительности похода")
        categories = {category.id: category.factor for category in self.carry_categories}
        if len(categories) != len(self.carry_categories):
            raise ValueError("Идентификаторы категорий должны быть уникальны")
        for person in self.participants:
            if person.load_category is None:
                preferred = "light" if person.load_factor == 0.7 else "standard"
                person.load_category = preferred if preferred in categories else self.carry_categories[0].id
            if person.load_category not in categories:
                raise ValueError("Выберите существующую категорию переноски участника")
            person.load_factor = categories[person.load_category]
        for items in [self.participants, self.meals, self.gear]:
            ids = [item.id for item in items]
            if len(ids) != len(set(ids)):
                raise ValueError("Идентификаторы строк не должны повторяться")
        if any(meal.day > self.days for meal in self.meals):
            raise ValueError("Приём пищи находится за пределами дат похода")
        if any(meal.day <= self.days for meal in self.meal_reserve.meals) or any(
            slot.day <= self.days for slot in self.meal_reserve.skipped_meals
        ):
            raise ValueError("Верните дни, вошедшие в даты похода, из резерва раскладки")
        meal_ids = [meal.id for meal in self.meals + self.meal_reserve.meals]
        if len(set(meal_ids)) != len(meal_ids):
            raise ValueError("Идентификаторы блюд в меню и резерве должны быть уникальны")
        if len(self.locked_ids) != len(set(self.locked_ids)):
            raise ValueError("Закрепления не должны повторяться")
        for meal in self.meals:
            ids = [i.id for i in meal.ingredients]
            if len(ids) != len(set(ids)):
                raise ValueError("Идентификаторы ингредиентов одного блюда не должны повторяться")
        validate_food_plan(self)
        validate_mixtures(self.food_mixtures)
        validate_equipment(self)
        cargo_ids = {f"gear_{g.id}" for g in self.gear if not g.in_reserve} | {food_id(m.id, i.id, i.name, i.carry_mode) for m in self.meals for i in m.ingredients} | reserve_cargo_ids(self)
        participant_ids = {p.id for p in self.participants}
        if any(key not in cargo_ids or person not in participant_ids for key, person in self.assignments.items()):
            raise ValueError("Назначение ссылается на отсутствующую вещь или участника")
        if any(key not in self.assignments for key in self.locked_ids):
            raise ValueError("Для закреплённой вещи нужно выбрать переносчика")
        if any(key not in cargo_ids or key.startswith("gear_") for key in self.food_packing):
            raise ValueError("Упаковка ссылается на отсутствующий продукт")
        if len(set(self.handoffs)) != len(self.handoffs) or any(key not in cargo_ids for key in self.handoffs):
            raise ValueError("Передача ссылается на отсутствующую или повторную единицу груза")
        return self


class GenerateRequest(Model):
    trip: Trip
    variant: Literal["balanced", "light", "simple"] = "balanced"

