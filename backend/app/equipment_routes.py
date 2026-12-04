from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from .access import membership, require_permission
from .auth import database, identity
from .db import TripRecord, User
from .equipment import SOURCE_CALCULATED, fuel_units, get_equipment_report
from .models import Trip
from .plan_state import assert_version, require_active

router = APIRouter(prefix="/api/trips", tags=["Снаряжение"])


@router.post("/{trip_id}/equipment/preview")
def preview_equipment(trip_id: str, trip: Trip, user: User = Depends(identity), db: Session = Depends(database)):
    member = membership(db, trip_id, user.id)
    require_permission(db, member, "equipment")
    if trip.id != trip_id:
        raise HTTPException(422, "Черновик относится к другому походу")
    saved = Trip.model_validate(db.get(TripRecord, trip_id).payload)
    require_active(saved)
    assert_version(saved, trip.version)
    report = get_equipment_report(trip)
    count = report["fuel"]["full_needed"]
    can_apply = count is not None and count <= 100 and not any(
        issue["blocking"] and issue["code"] != "fuel_not_applied" for issue in report["fuel"]["issues"]
    )
    ordinary = [item for item in trip.gear if item.equipment.source != SOURCE_CALCULATED]
    proposed = fuel_units(trip.fuel_plan, count) if can_apply and len(ordinary) + count <= 500 else None
    return {"report": report, "fuel_units": proposed}
