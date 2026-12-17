from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field
from sqlalchemy.orm import Session

from .access import envelope, membership, require_permission
from .auth import database, identity
from .db import TripRecord, User
from .food_models import ingredient_mass
from .models import FoodPacking, Model, Trip, food_id, new_id
from .plan_state import assert_version, persist_trip, require_active


router = APIRouter(prefix="/api/trips/{trip_id}/food", tags=["Фасовка"])


class SplitInput(Model):
    version: int = Field(ge=1)
    package_id: str = Field(max_length=180)
    grams: int = Field(gt=0, le=200000)
    carrier_id: str | None = Field(default=None, max_length=80)


@router.post("/split")
def split_package(trip_id: str, data: SplitInput, user: User = Depends(identity), db: Session = Depends(database)):
    member = membership(db, trip_id, user.id)
    require_permission(db, member, "food")
    if data.carrier_id:
        require_permission(db, member, "distribution")
    before = Trip.model_validate(db.get(TripRecord, trip_id).payload)
    require_active(before)
    assert_version(before, data.version)
    if data.carrier_id and not any(person.id == data.carrier_id for person in before.participants):
        raise HTTPException(422, "Выберите переносчика из состава выезда.")
    after = before.model_copy(deep=True)
    source = next(((meal, item) for meal in after.meals for item in meal.ingredients if item.carry_mode == "meal"
                   and food_id(meal.id, item.id, item.name, item.carry_mode) == data.package_id), None)
    if source is None:
        raise HTTPException(404, "Упаковка на отдельный приём пищи не найдена.")
    meal, item = source
    mass = ingredient_mass(after, meal, item)
    if data.grams >= mass:
        raise HTTPException(422, "Отделяемая масса должна быть меньше содержимого упаковки.")
    if len(meal.ingredients) >= 30:
        raise HTTPException(422, "В этом блюде уже 30 позиций.")
    item.weight_override_g = float(mass - data.grams)
    new_part = item.model_copy(update={"id": new_id(), "weight_override_g": data.grams})
    meal.ingredients.insert(meal.ingredients.index(item) + 1, new_part)
    second_id = food_id(meal.id, new_part.id, new_part.name, new_part.carry_mode)
    existing = after.food_packing.get(data.package_id)
    after.food_packing[second_id] = FoodPacking(packaging_g=0, packer_id=existing.packer_id if existing else None)
    if data.carrier_id:
        after.assignments[second_id] = data.carrier_id
    after = Trip.model_validate(after.model_dump())
    persist_trip(db, before, after, user, "food_package_split", "Разделена упаковка продукта")
    db.commit()
    return envelope(after, member, db)
