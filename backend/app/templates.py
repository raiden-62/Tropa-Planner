from datetime import date

from pydantic import Field, model_validator

from .equipment import SOURCE_CALCULATED
from .models import Model, Participant, Trip, new_id


class TemplateInput(Model):
    id: str = Field(default_factory=new_id, pattern=r"^[a-zA-Z0-9_-]{1,80}$")
    title: str = Field(min_length=1, max_length=120)
    start_date: date
    end_date: date
    copy_route: bool = True
    copy_gear: bool = True
    copy_food: bool = True

    @model_validator(mode="after")
    def valid_period(self):
        if not 0 <= (self.end_date - self.start_date).days < 30:
            raise ValueError("Укажите период похода от 1 до 30 дней")
        return self


def build_template(source: Trip, options: TemplateInput, organizer_name: str) -> Trip:
    draft = Trip(
        id=options.id, title=options.title, start_date=options.start_date, end_date=options.end_date,
        region=source.region, season=source.season, conditions=source.conditions, notes=source.notes,
        utc_offset_minutes=source.utc_offset_minutes, hot_meals=source.hot_meals,
        carry_categories=source.carry_categories,
        participants=[Participant(name=organizer_name, role="Организатор", load_category=source.carry_categories[0].id)],
    )
    if options.copy_route:
        draft.route_url = source.route_url
        draft.itinerary = source.itinerary.model_copy(deep=True)
        shift = draft.start_date - source.start_date
        route_stage_ids = {}
        for stage in draft.itinerary.stages:
            next_id = new_id()
            route_stage_ids[stage.id] = next_id
            stage.id = next_id
            if stage.start_date:
                stage.start_date += shift
            if stage.end_date:
                stage.end_date += shift
        for track in draft.itinerary.map_tracks.values():
            for point in track.waypoints:
                point.stage_id = route_stage_ids.get(point.stage_id)
    if options.copy_gear:
        draft.equipment_rules = source.equipment_rules.model_copy(deep=True)
        draft.fuel_plan = source.fuel_plan.model_copy(deep=True)
        for row in source.gear:
            if row.equipment.source == SOURCE_CALCULATED:
                continue
            item = row.model_copy(deep=True)
            item.id = new_id()
            item.owner = "Общее"
            item.holder = ""
            item.returned_on = None
            item.packed = False
            item.equipment = item.equipment.model_copy(update={
                "source": "Шаблон", "found": False, "offer_id": None, "offer_unit": None, "set_id": None, "part_name": None,
            })
            draft.gear.append(item)
    if options.copy_food:
        draft.products = [row.model_copy(deep=True) for row in source.products]
        draft.recipes = [row.model_copy(deep=True, update={"eater_ids": None}) for row in source.recipes]
        draft.nutrition_targets = source.nutrition_targets.model_copy(deep=True)
        draft.food_norms = {key: value.model_copy(deep=True) for key, value in source.food_norms.items()}
        draft.food_mixtures = [row.model_copy(deep=True) for row in source.food_mixtures]
        draft.food_second_period_day = source.food_second_period_day
        draft.use_builtin_recipes = source.use_builtin_recipes
    return Trip.model_validate(draft.model_dump())
