from __future__ import annotations

from collections import Counter
from decimal import Decimal, ROUND_CEILING
from typing import TYPE_CHECKING, Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, model_validator

if TYPE_CHECKING:
    from .models import Gear, Trip

Category = Literal["Лагерь", "Кухня", "Топливо", "Ремнабор", "Аптечка", "Другое"]
GearKind = Literal["generic", "tent", "stove", "pot", "fuel"]
SetCategory = Literal["Лагерь", "Ремнабор", "Аптечка"]
ID_PATTERN = r"^[a-zA-Z0-9_-]{1,36}$"
SOURCE_CALCULATED = "Расчёт топлива"


class EquipmentModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, allow_inf_nan=False)


class EquipmentSpecs(EquipmentModel):
    kind: GearKind = "generic"
    seats: int | None = Field(default=None, ge=1, le=40)
    volume_l: float | None = Field(default=None, gt=0, le=200)
    connection: str = Field(default="", max_length=80)
    fuel_g: float | None = Field(default=None, ge=0, le=10000)
    equipment_type: str = Field(default="", max_length=80)


class GearDetails(EquipmentSpecs):
    source: str = Field(default="", max_length=120)
    found: bool = True
    offer_id: str | None = Field(default=None, pattern=ID_PATTERN)
    offer_unit: int | None = Field(default=None, ge=1, le=100)
    set_id: str | None = Field(default=None, pattern=ID_PATTERN)
    part_name: str | None = Field(default=None, min_length=1, max_length=65)

    @model_validator(mode="after")
    def valid_provenance(self):
        if (self.offer_id is None) != (self.offer_unit is None):
            raise ValueError("Укажите предложение и номер экземпляра вместе")
        if self.set_id and self.offer_id:
            raise ValueError("Вещь из предложения нельзя одновременно посчитать частью комплекта")
        if self.part_name and not self.set_id:
            raise ValueError("У части должен быть комплект")
        return self


class EquipmentOffer(EquipmentSpecs):
    id: str = Field(default_factory=lambda: uuid4().hex, pattern=ID_PATTERN)
    owner_id: str = Field(min_length=1, max_length=80)
    name: str = Field(min_length=1, max_length=95)
    category: Category = "Другое"
    quantity: int = Field(default=1, ge=1, le=100)
    weight_g: int | None = Field(default=None, gt=0, le=100000)
    notes: str = Field(default="", max_length=500)

    @model_validator(mode="after")
    def valid_weight(self):
        if self.fuel_g is not None and self.weight_g is not None and self.fuel_g >= self.weight_g:
            raise ValueError("Масса газа должна быть меньше массы баллона с тарой")
        return self


class EquipmentPart(EquipmentModel):
    id: str = Field(default_factory=lambda: uuid4().hex, pattern=ID_PATTERN)
    name: str = Field(min_length=1, max_length=65)
    quantity: int = Field(default=1, ge=1, le=20)
    weight_g: int | None = Field(default=None, gt=0, le=100000)
    found: bool = False
    unit: str = Field(default="", max_length=30)
    availability: Literal["all", "partial", "none"] | None = None
    sources: str = Field(default="", max_length=500)
    extra_sources: list[str] = Field(default_factory=list, max_length=7)
    section: str = Field(default="", max_length=65)
    purpose: str = Field(default="", max_length=500)
    note: str = Field(default="", max_length=500)
    usage: str = Field(default="", max_length=500)
    instructions: str = Field(default="", max_length=500)
    assembled: bool | None = None

    @model_validator(mode="after")
    def normalize_availability(self):
        if any(len(source) > 500 for source in self.extra_sources):
            raise ValueError("Источник должен содержать не более 500 символов")
        if self.availability is not None:
            self.found = self.availability == "all"
        return self


class EquipmentSet(EquipmentModel):
    id: str = Field(default_factory=lambda: uuid4().hex, pattern=ID_PATTERN)
    name: str = Field(min_length=1, max_length=50)
    category: SetCategory
    carry_mode: Literal["whole", "parts"] = "parts"
    owner: str = Field(default="Общее", max_length=80)
    source: str = Field(default="", max_length=120)
    seats: int | None = Field(default=None, ge=1, le=40)
    whole_weight_g: int | None = Field(default=None, gt=0, le=100000)
    parts: list[EquipmentPart] = Field(default_factory=list, max_length=40)
    required_parts: list[str] = Field(default_factory=list, max_length=40)
    repair_for: list[str] = Field(default_factory=list, max_length=30)
    confirmed: bool = False

    @model_validator(mode="after")
    def valid_parts(self):
        if len({part.id for part in self.parts}) != len(self.parts):
            raise ValueError("Идентификаторы частей комплекта должны быть уникальны")
        if sum(part.quantity for part in self.parts) > 100:
            raise ValueError("В комплекте допускается до 100 переносимых частей")
        if any(not label.strip() or len(label) > 65 for label in self.required_parts + self.repair_for):
            raise ValueError("Укажите название детали или типа снаряжения длиной до 65 символов")
        return self


class EquipmentRules(EquipmentModel):
    pot_l_per_person: float = Field(default=0.5, ge=0, le=5)
    require_repair: bool = True
    require_first_aid: bool = True
    tent_template: list[str] = Field(default_factory=lambda: ["Тент", "Внутренняя палатка", "Дуги и колышки"], max_length=40)
    repair_template: list[str] = Field(default_factory=lambda: ["Мультитул", "Ремонтная лента", "Запасные элементы"], max_length=40)
    first_aid_template: list[str] = Field(default_factory=lambda: ["Перевязочные материалы", "Перчатки", "Пластыри"], max_length=40)

    @model_validator(mode="after")
    def valid_templates(self):
        if any(not label.strip() or len(label) > 65 for template in (self.tent_template, self.repair_template, self.first_aid_template) for label in template):
            raise ValueError("Название части шаблона должно содержать от 1 до 65 символов")
        return self


class FuelPlan(EquipmentModel):
    mode: Literal["disabled", "menu", "manual"] = "disabled"
    water_l: float | None = Field(default=None, ge=0, le=100000)
    drinks_l: float = Field(default=0, ge=0, le=10000)
    grams_per_l: float | None = Field(default=None, gt=0, le=1000)
    extended_g: float = Field(default=0, ge=0, le=100000)
    reserve_factor: float = Field(default=1.2, ge=1, le=5)
    cylinder_g: float | None = Field(default=None, gt=0, le=10000)
    cylinder_weight_g: int | None = Field(default=None, gt=0, le=100000)
    connection: str = Field(default="", max_length=80)
    confirmed_full_count: int | None = Field(default=None, ge=0, le=100)
    source: str = Field(default="", max_length=200)

    @model_validator(mode="after")
    def valid_weight(self):
        if self.cylinder_g is not None and self.cylinder_weight_g is not None and self.cylinder_g >= self.cylinder_weight_g:
            raise ValueError("Полный вес баллона должен включать газ и тару")
        return self


def _key(value: str) -> str:
    return " ".join(value.casefold().replace("ё", "е").split())


def _decimal(value: float | int) -> Decimal:
    return Decimal(str(value))


def _same_equipment(left: Gear, right: Gear) -> bool:
    fields = {"packed", "holder", "returned_on"}
    return left.model_dump(exclude=fields) == right.model_dump(exclude=fields)


def set_units(group: EquipmentSet, gear: list[Gear]) -> list[Gear]:
    from .models import Gear

    base = GearDetails(source=group.source, found=bool(group.parts) and all(part.found for part in group.parts), set_id=group.id)
    if group.carry_mode == "whole":
        measure = group.whole_weight_g
        if measure is None and group.parts and all(part.weight_g is not None for part in group.parts):
            total = sum(part.weight_g * part.quantity for part in group.parts)
            measure = total if total <= 100000 else None
        units = [Gear(id=f"set_{group.id}", name=group.name, category=group.category, weight_g=measure, owner=group.owner, equipment=base)]
    else:
        units = []
        for part in group.parts:
            details = base.model_copy(update={"part_name": part.name, "found": part.found})
            for index in range(1, part.quantity + 1):
                suffix = f" · {index}" if part.quantity > 1 else ""
                units.append(Gear(id=f"set_{group.id}_{part.id}_{index}", name=f"{group.name} · {part.name}{suffix}", category=group.category, weight_g=part.weight_g, owner=group.owner, equipment=details))
    lookup = {item.id: item for item in gear}
    for row in units:
        previous = lookup.get(row.id)
        if previous:
            row.holder = row.owner if previous.returned_on else previous.holder
            row.returned_on = previous.returned_on
            if _same_equipment(row, previous):
                row.packed = previous.packed
    return units


def offer_unit(offer: EquipmentOffer, index: int, owner: str) -> Gear:
    from .models import Gear

    details = GearDetails(**offer.model_dump(include=set(EquipmentSpecs.model_fields)), offer_id=offer.id, offer_unit=index, source="Предложение участника")
    label = f"{offer.name} · {index}" if offer.quantity > 1 else offer.name
    return Gear(id=f"offer_{offer.id}_{index}", name=label, category=offer.category, weight_g=offer.weight_g, owner=owner, equipment=details)


def validate_equipment(trip: Trip):
    """Reject references and overlapping representations before cargo calculations."""
    people = {p.id for p in trip.participants}
    offers = {item.id: item for item in trip.equipment_offers}
    groups = {item.id: item for item in trip.equipment_sets}
    if len(offers) != len(trip.equipment_offers) or len(groups) != len(trip.equipment_sets):
        raise ValueError("Предложения и комплекты должны иметь уникальные идентификаторы")
    if any(item.owner_id not in people for item in offers.values()):
        raise ValueError("Владелец предложения должен быть участником похода")
    selected = set()
    grouped = {group_id: {} for group_id in groups}
    for item in trip.gear:
        details = item.equipment
        if details.fuel_g is not None and item.weight_g is not None and details.fuel_g >= item.weight_g:
            raise ValueError("Масса газа должна быть меньше массы баллона с тарой")
        if details.offer_id:
            identity = (details.offer_id, details.offer_unit)
            offer = offers.get(details.offer_id)
            if not offer or details.offer_unit > offer.quantity or identity in selected:
                raise ValueError("Выбранный экземпляр предложения отсутствует или учтён дважды")
            selected.add(identity)
        if details.set_id:
            if details.set_id not in groups:
                raise ValueError("Вещь ссылается на отсутствующий комплект")
            grouped[details.set_id][item.id] = item
    for group in groups.values():
        expected = set_units(group, [])
        actual = grouped[group.id]
        if len(actual) != len(expected) or any(row.id not in actual or not _same_equipment(row, actual[row.id]) for row in expected):
            raise ValueError(f"Состав комплекта «{group.name}» не соответствует выбранному способу переноски")


def _add_issue(issues: list[dict], code: str, message: str, blocking: bool = True):
    issues.append({"code": code, "message": message, "blocking": blocking})


def _hot_meals(trip: Trip):
    mode = getattr(trip, "hot_meals", "all")
    if mode == "none":
        return []
    return [meal for meal in trip.meals if (mode != "breakfast_dinner" or meal.kind in {"Завтрак", "Ужин"})
            and (getattr(meal, "requires_heat", None) if getattr(meal, "requires_heat", None) is not None else meal.cooking_minutes > 0)]


def estimate_fuel(trip: Trip, gear: list[Gear] | None = None, *, check_applied: bool = True):
    plan = trip.fuel_plan
    gear = [item for item in (trip.gear if gear is None else gear) if not item.in_reserve]
    issues: list[dict] = []
    if plan.mode == "disabled":
        return {"water_l": None, "required_g": None, "available_g": None, "full_needed": None, "additional_weight_g": None, "issues": issues, "source": plan.source}
    water = None
    if plan.mode == "manual" and plan.water_l is not None:
        water = _decimal(plan.water_l)
    if plan.mode == "menu":
        hot = _hot_meals(trip)
        if all(getattr(meal, "water_ml", None) is not None for meal in hot):
            water = sum((_decimal(meal.water_ml) * (len(trip.participants) if getattr(meal, "eater_ids", None) is None else len(meal.eater_ids)) / 1000 for meal in hot), Decimal(0))
        else:
            _add_issue(issues, "meal_water_unknown", "Укажите объём воды для всех горячих блюд или введите общий объём вручную.", plan.confirmed_full_count is None)
    total_water = water + _decimal(plan.drinks_l) if water is not None else None
    required = None
    if total_water is not None and plan.grams_per_l is not None:
        required = (total_water * _decimal(plan.grams_per_l) + _decimal(plan.extended_g)) * _decimal(plan.reserve_factor)
    elif plan.confirmed_full_count is None:
        _add_issue(issues, "fuel_input_unknown", "Для расчёта газа укажите объём нагрева и расход на литр или подтвердите число баллонов вручную.")
    stoves = [item for item in gear if item.equipment.kind == "stove"]
    supported = {_key(item.equipment.connection) for item in stoves if item.equipment.connection}
    fuel = [item for item in gear if item.equipment.kind == "fuel" and item.equipment.source != SOURCE_CALCULATED and item.equipment.found]
    available = Decimal(0)
    for item in fuel:
        connection = _key(item.equipment.connection)
        if not connection or not supported:
            _add_issue(issues, "fuel_connection_unknown", f"Не подтверждено соединение баллона «{item.name}» с горелкой.")
            continue
        if connection not in supported:
            _add_issue(issues, "fuel_incompatible", f"Баллон «{item.name}» несовместим с выбранными горелками.")
            continue
        if item.weight_g is None or item.equipment.fuel_g is None:
            _add_issue(issues, "fuel_remaining_unknown", f"Для баллона «{item.name}» нужны остаток газа и полная масса с тарой.")
            continue
        available += _decimal(item.equipment.fuel_g)
    shortage = max(Decimal(0), required - available) if required is not None else None
    count = plan.confirmed_full_count
    if count is None and shortage == 0:
        count = 0
    if count is None and shortage is not None and plan.cylinder_g is not None:
        count = int((shortage / _decimal(plan.cylinder_g)).to_integral_value(rounding=ROUND_CEILING))
    if shortage is not None and count and plan.cylinder_g is not None and _decimal(plan.cylinder_g) * count < shortage:
        _add_issue(issues, "fuel_shortage", "Подтверждённых баллонов недостаточно для рассчитанной потребности в газе.")
    if count is None and shortage:
        _add_issue(issues, "cylinder_size_unknown", "Укажите, сколько газа содержит полный баллон.")
    if count and (plan.cylinder_g is None or plan.cylinder_weight_g is None):
        _add_issue(issues, "cylinder_weight_unknown", "Укажите массу газа и полную массу нового баллона с тарой.")
    if count and (not plan.connection or not supported or _key(plan.connection) not in supported):
        _add_issue(issues, "cylinder_connection", "Выберите горелку и подтвердите совместимый тип соединения новых баллонов.")
    if count is not None and count > 100:
        _add_issue(issues, "cylinder_limit", "Расчёт требует более 100 баллонов. Проверьте нормы и исходные данные.")
    additional_weight = 0 if count == 0 else None
    if count and plan.cylinder_weight_g is not None:
        additional_weight = count * plan.cylinder_weight_g
    if check_applied and count is not None and count <= 100:
        expected = fuel_units(plan, count)
        applied = [item for item in gear if item.equipment.source == SOURCE_CALCULATED]
        if len(expected) != len(applied) or any(not _same_equipment(a, b) for a, b in zip(expected, applied)):
            _add_issue(issues, "fuel_not_applied", "В списке снаряжения пока нет актуального расчёта баллонов.")
    return {"water_l": float(total_water) if total_water is not None else None, "required_g": float(required) if required is not None else None,
            "available_g": float(available), "full_needed": count, "additional_weight_g": additional_weight, "issues": issues, "source": plan.source}


def fuel_units(plan: FuelPlan, count: int) -> list[Gear]:
    from .models import Gear

    return [Gear(id=f"fuel_calc_{index}", name=f"Полный баллон {plan.cylinder_g:g} г · {index}" if plan.cylinder_g else f"Полный баллон · {index}",
                 weight_g=plan.cylinder_weight_g, category="Топливо",
                 equipment=GearDetails(kind="fuel", connection=plan.connection, fuel_g=plan.cylinder_g, source=SOURCE_CALCULATED)) for index in range(1, count + 1)]


def get_equipment_report(trip: Trip):
    issues: list[dict] = []
    included = [item for item in trip.gear if not item.in_reserve]
    found = [item for item in included if item.equipment.found]
    seats = sum(item.equipment.seats or 0 for item in found if item.equipment.kind == "tent" and not item.equipment.set_id)
    nights = getattr(trip, "overnights", None)
    required_seats = len(trip.participants) if (trip.days - 1 if nights is None else nights) > 0 else 0
    for group in trip.equipment_sets:
        required = Counter(_key(name) for name in group.required_parts)
        actual = Counter()
        for part in group.parts:
            if part.found:
                actual[_key(part.name)] += part.quantity
        missing = list((required - actual).elements())
        if missing:
            _add_issue(issues, "set_parts_missing", f"«{group.name}»: не найдены части — {', '.join(missing)}.")
        if group.category != "Лагерь" and not group.confirmed:
            _add_issue(issues, "kit_unconfirmed", f"Организатору нужно подтвердить состав набора «{group.name}».")
        incomplete = [part.name for part in group.parts if part.availability == "partial"]
        if incomplete:
            _add_issue(issues, "kit_partial", f"«{group.name}»: в наличии не полностью — {', '.join(incomplete)}.")
        if group.category == "Аптечка" and any(part.assembled is False for part in group.parts):
            _add_issue(issues, "kit_not_assembled", f"«{group.name}»: аптечка собрана не полностью.")
        if group.category == "Лагерь" and not missing and group.parts and all(part.found for part in group.parts):
            if group.seats is None:
                _add_issue(issues, "tent_seats_unknown", f"Укажите вместимость палатки «{group.name}».")
            else:
                seats += group.seats
        if group.category == "Ремнабор" and group.repair_for:
            chosen_types = {_key(item.equipment.equipment_type) for item in included if item.equipment.equipment_type}
            unused_types = [label for label in group.repair_for if _key(label) not in chosen_types]
            if unused_types:
                _add_issue(issues, "repair_targets_missing", f"«{group.name}»: нет снаряжения указанных типов — {', '.join(unused_types)}.", False)
    if required_seats and seats < required_seats:
        _add_issue(issues, "tent_capacity", f"Подтверждено спальных мест: {seats} из {required_seats}.")
    for item in included:
        if item.weight_g is None:
            _add_issue(issues, "gear_weight_unknown", f"Неизвестен вес позиции «{item.name}».")
        if not item.equipment.found and not item.equipment.set_id:
            _add_issue(issues, "gear_to_find", f"Нужно найти или приобрести: {item.name}.")
    if _hot_meals(trip):
        if not any(item.equipment.kind == "stove" for item in found):
            _add_issue(issues, "stove_missing", "Для горячего меню нужна подтверждённая горелка.")
        capacity = sum(_decimal(item.equipment.volume_l or 0) for item in found if item.equipment.kind == "pot")
        needed = _decimal(trip.equipment_rules.pot_l_per_person) * len(trip.participants)
        if capacity < needed:
            _add_issue(issues, "pot_capacity", f"Доступный объём посуды {capacity:g} л, по настройкам нужно {needed:g} л.")
    if trip.equipment_rules.require_repair and not any(item.category == "Ремнабор" for item in found):
        _add_issue(issues, "repair_missing", "Добавьте ремонтный набор.")
    if trip.equipment_rules.require_first_aid and not any(item.category == "Аптечка" for item in found):
        _add_issue(issues, "first_aid_missing", "Добавьте групповую аптечку.")
    fuel = estimate_fuel(trip)
    if _hot_meals(trip) and trip.fuel_plan.mode == "disabled":
        _add_issue(issues, "fuel_plan_missing", "Рассчитайте топливо или подтвердите число баллонов вручную.")
    return {"seats": seats, "required_seats": required_seats, "fuel": fuel, "issues": issues + fuel["issues"]}


def plan_equipment(trip: Trip, fallback: list[Gear] | None = None) -> list[Gear]:
    """Preserve accepted rows, select known compatible offers, and flag remaining gaps."""
    gear = [item.model_copy(deep=True) for item in trip.gear if item.equipment.source != SOURCE_CALCULATED]
    included = [item for item in gear if not item.in_reserve]
    owners = {person.id: person.name for person in trip.participants}
    selected = {(item.equipment.offer_id, item.equipment.offer_unit) for item in gear}
    report = get_equipment_report(trip)
    seats = report["seats"]
    needed_seats = report["required_seats"]
    pot_volume = sum(_decimal(item.equipment.volume_l or 0) for item in included if item.equipment.kind == "pot" and item.equipment.found)
    required_volume = _decimal(trip.equipment_rules.pot_l_per_person) * len(trip.participants)
    hot = bool(_hot_meals(trip))
    supported = {_key(item.equipment.connection) for item in included if item.equipment.kind == "stove" and item.equipment.connection}
    order = {"tent": 0, "stove": 1, "pot": 2, "fuel": 3, "generic": 4}
    offers = sorted(trip.equipment_offers, key=lambda offer: (order[offer.kind], offer.weight_g is None, offer.weight_g or 0, offer.id))
    for offer in offers:
        if offer.weight_g is None or len(gear) >= 500:
            continue
        for index in range(1, offer.quantity + 1):
            if (offer.id, index) in selected or len(gear) >= 500:
                continue
            wanted = (offer.kind == "tent" and offer.seats and seats < needed_seats
                      or offer.kind == "stove" and hot and not any(item.equipment.kind == "stove" for item in included)
                      or offer.kind == "pot" and hot and offer.volume_l and pot_volume < required_volume
                      or offer.kind == "fuel" and hot and offer.fuel_g and _key(offer.connection) in supported
                      and (estimate_fuel(trip, gear, check_applied=False)["full_needed"] or 0) > 0
                      or offer.category == "Ремнабор" and trip.equipment_rules.require_repair and not any(item.category == offer.category for item in included)
                      or offer.category == "Аптечка" and trip.equipment_rules.require_first_aid and not any(item.category == offer.category for item in included))
            if not wanted:
                break
            item = offer_unit(offer, index, owners[offer.owner_id])
            gear.append(item)
            included.append(item)
            if offer.kind == "tent" and offer.seats:
                seats += offer.seats
            if offer.kind == "pot" and offer.volume_l:
                pot_volume += _decimal(offer.volume_l)
            if offer.kind == "stove" and offer.connection:
                supported.add(_key(offer.connection))
    if not gear and fallback:
        # Older trip documents only have opaque template rows. Keep this explicit estimate
        # until the group fills the equipment and fuel inputs.
        gear = [row.model_copy(deep=True) for row in fallback if trip.fuel_plan.mode == "disabled" or row.category != "Топливо"]
        for row in gear:
            row.equipment.source = "Шаблон"
    if trip.fuel_plan.mode != "disabled":
        result = estimate_fuel(trip, gear, check_applied=False)
        count = result["full_needed"]
        if count is not None and count <= 100 and len(gear) + count <= 500:
            gear.extend(fuel_units(trip.fuel_plan, count))
    return gear
