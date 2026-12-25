from datetime import date, time
from decimal import Decimal, ROUND_HALF_UP
from typing import Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, model_validator


class Stage(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, allow_inf_nan=False)

    id: str = Field(default_factory=lambda: uuid4().hex, pattern=r"^[a-zA-Z0-9_-]{1,80}$")
    title: str = Field(min_length=1, max_length=300)
    start_date: date | None = None
    end_date: date | None = None
    start_time: time | None = None
    end_time: time | None = None
    hiking: bool = True
    distance_source: Literal["km", "map"] = "km"
    distance_km: float | None = Field(default=None, ge=0, le=10000)
    map_cm: float | None = Field(default=None, ge=0, le=10000)
    ascent_m: int | None = Field(default=None, ge=0, le=100000)
    descent_m: int | None = Field(default=None, ge=0, le=100000)
    schedule: str = Field(default="", max_length=2000)
    obstacles: str = Field(default="", max_length=2000)
    alternative: str = Field(default="", max_length=2000)

    @model_validator(mode="after")
    def dates_in_order(self):
        if self.start_date and self.end_date and self.end_date < self.start_date:
            raise ValueError("Этап заканчивается раньше начала")
        return self


class RouteObstacle(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, allow_inf_nan=False)
    id: str = Field(default_factory=lambda: uuid4().hex)
    name: str = Field(min_length=1, max_length=120)
    extent: Literal["local", "extended"] = "local"
    grade: str = Field(default="", max_length=30)
    count: int = Field(default=1, ge=1, le=500)
    points_each: float | None = Field(default=None, ge=0, le=10000)


class RouteAssessment(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, allow_inf_nan=False)
    distance_km: float | None = Field(default=None, ge=0)
    ascent_m: int | None = Field(default=None, ge=0)
    descent_m: int | None = Field(default=None, ge=0)
    methodology: str = Field(default="", max_length=120)
    category: Literal["I", "II", "III", "IV", "V", "VI"] | None = None
    autonomy_days: int | None = Field(default=None, ge=0, le=30)
    regional_factor: float | None = Field(default=None, gt=0, le=100)
    elevation_factor: float | None = Field(default=None, gt=0, le=100)
    overall_score: float | None = Field(default=None, ge=0, le=100000)
    obstacles: list[RouteObstacle] = Field(default_factory=list, max_length=80)

    @model_validator(mode="after")
    def unique_obstacles(self):
        if len({item.id for item in self.obstacles}) != len(self.obstacles):
            raise ValueError("Идентификаторы препятствий должны быть уникальны")
        return self


class Itinerary(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, allow_inf_nan=False)

    main_route: str = Field(default="", max_length=4000)
    simplified_route: str = Field(default="", max_length=4000)
    map_scale: float = Field(default=1.05, gt=0, le=100)
    stages: list[Stage] = Field(default_factory=list, max_length=200)
    assessment: RouteAssessment = Field(default_factory=RouteAssessment)

    @model_validator(mode="after")
    def unique_stages(self):
        if len({stage.id for stage in self.stages}) != len(self.stages):
            raise ValueError("Этапы маршрута должны иметь уникальные ID")
        return self


def itinerary_report(itinerary: Itinerary):
    stages = []
    for stage in itinerary.stages:
        distance = stage.distance_km
        if stage.distance_source == "map":
            distance = (Decimal(str(stage.map_cm)) * Decimal(str(itinerary.map_scale))) if stage.map_cm is not None else None
        distance = Decimal(str(distance)).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP) if distance is not None else None
        equivalent = distance + Decimal(stage.ascent_m) / 100 if distance is not None and stage.ascent_m is not None else None
        stages.append({"id": stage.id, "hiking": stage.hiking, "km": distance, "equivalent_km": equivalent,
                       "ascent_m": stage.ascent_m, "descent_m": stage.descent_m})

    def totals(rows):
        keys = ("km", "equivalent_km", "ascent_m", "descent_m")
        return {
            **{key: float(sum(row[key] for row in rows if row[key] is not None)) for key in keys},
            "incomplete": sum(any(row[key] is None for key in keys) for row in rows),
        }

    return {
        "stages": [{key: float(value) if isinstance(value, Decimal) else value for key, value in stage.items()} for stage in stages],
        "all": totals(stages),
        "hiking": totals([stage for stage in stages if stage["hiking"]]),
        "obstacle_points": sum(item.count * item.points_each for item in itinerary.assessment.obstacles if item.points_each is not None),
        "obstacles_without_points": sum(item.points_each is None for item in itinerary.assessment.obstacles),
    }
