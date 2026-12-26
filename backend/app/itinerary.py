from datetime import date, time
from decimal import Decimal, ROUND_HALF_UP
from typing import Annotated, Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, model_validator


RouteBranch = Literal["main_route", "simplified_route"]


class TrackStageLink(BaseModel):
    model_config = ConfigDict(extra="forbid")

    branch: RouteBranch
    from_id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,80}$")
    to_id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,80}$")


class Stage(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, allow_inf_nan=False)

    id: str = Field(default_factory=lambda: uuid4().hex, pattern=r"^[a-zA-Z0-9_-]{1,80}$")
    title: str = Field(min_length=1, max_length=300)
    start_date: date | None = None
    end_date: date | None = None
    start_time: time | None = None
    end_time: time | None = None
    hiking: bool = True
    distance_source: Literal["km", "map", "track"] = "km"
    track_link: TrackStageLink | None = None
    distance_km: float | None = Field(default=None, ge=0, le=10000)
    map_cm: float | None = Field(default=None, ge=0, le=10000)
    ascent_m: int | None = Field(default=None, ge=0, le=100000)
    descent_m: int | None = Field(default=None, ge=0, le=100000)
    schedule: str = Field(default="", max_length=2000)
    obstacles: str = Field(default="", max_length=2000)
    alternative: str = Field(default="", max_length=2000)

    @model_validator(mode="after")
    def validate_stage(self):
        if self.start_date and self.end_date and self.end_date < self.start_date:
            raise ValueError("Этап заканчивается раньше начала")
        if (self.distance_source == "track") != (self.track_link is not None):
            raise ValueError("Расстояние по треку должно быть связано с путевыми точками")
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


class MapPoint(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    ele: float | None = Field(default=None, ge=-100000, le=100000)


class RouteWaypoint(MapPoint):
    model_config = ConfigDict(str_strip_whitespace=True)

    id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,80}$")
    name: str = Field(min_length=1, max_length=120)
    stage_id: str | None = Field(default=None, pattern=r"^[a-zA-Z0-9_-]{1,80}$")
    stage_stop: bool = True
    snap_km: float | None = Field(default=None, ge=0)
    snap_segment: int | None = Field(default=None, ge=0, lt=200)


TrackSegment = Annotated[list[MapPoint], Field(min_length=2, max_length=12000)]


class RouteTrack(BaseModel):
    model_config = ConfigDict(extra="forbid")

    segments: list[TrackSegment] = Field(default_factory=list, max_length=200)
    waypoints: list[RouteWaypoint] = Field(default_factory=list, max_length=200)

    @model_validator(mode="after")
    def validate_track(self):
        if sum(map(len, self.segments)) > 12000:
            raise ValueError("На одной нитке может быть не более 12000 точек трека")
        if len({point.id for point in self.waypoints}) != len(self.waypoints):
            raise ValueError("Путевые точки должны иметь уникальные ID")
        return self


class Itinerary(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, allow_inf_nan=False)

    main_route: str = Field(default="", max_length=4000)
    simplified_route: str = Field(default="", max_length=4000)
    map_scale: float = Field(default=1.05, gt=0, le=100)
    stages: list[Stage] = Field(default_factory=list, max_length=200)
    assessment: RouteAssessment = Field(default_factory=RouteAssessment)
    map_tracks: dict[RouteBranch, RouteTrack] = Field(default_factory=dict)

    @model_validator(mode="after")
    def unique_stages(self):
        stage_ids = {stage.id for stage in self.stages}
        if len(stage_ids) != len(self.stages):
            raise ValueError("Этапы маршрута должны иметь уникальные ID")
        if any(point.stage_id is not None and point.stage_id not in stage_ids
               for track in self.map_tracks.values() for point in track.waypoints):
            raise ValueError("Путевая точка ссылается на отсутствующий этап")
        stops = {branch: {point.id for point in track.waypoints} for branch, track in self.map_tracks.items()}
        stage_pairs = set()
        for stage in self.stages:
            link = stage.track_link
            if not link:
                continue
            pair = (link.branch, *sorted((link.from_id, link.to_id)))
            if link.from_id == link.to_id or pair in stage_pairs:
                raise ValueError("Каждая пара путевых точек должна определять один этап")
            stage_pairs.add(pair)
            if stage.distance_km is not None and not {link.from_id, link.to_id} <= stops.get(link.branch, set()):
                raise ValueError("Этап по треку ссылается на отсутствующую путевую точку")
        return self


def itinerary_report(itinerary: Itinerary):
    stages = []
    main_stage_ids = {stage.id for stage in itinerary.stages if not stage.track_link or stage.track_link.branch == "main_route"}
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
        "all": totals([stage for stage in stages if stage["id"] in main_stage_ids]),
        "hiking": totals([stage for stage in stages if stage["hiking"] and stage["id"] in main_stage_ids]),
        "obstacle_points": sum(item.count * item.points_each for item in itinerary.assessment.obstacles if item.points_each is not None),
        "obstacles_without_points": sum(item.points_each is None for item in itinerary.assessment.obstacles),
    }
