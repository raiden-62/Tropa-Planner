from collections.abc import Mapping
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

PreferenceRating = Literal["love", "eat", "dislike", "untried", "avoid", "allergy"]
BLOCKING_RATINGS = frozenset({"avoid", "allergy"})


class FoodPreference(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    kind: Literal["product", "meal"]
    name: str = Field(min_length=1, max_length=120)
    rating: PreferenceRating


def preference_key(name: str) -> str:
    return " ".join(name.casefold().replace("ё", "е").split())


def preference_rating(participant, kind: str, name: str):
    preferences = getattr(participant, "preferences", [])
    if not preferences:
        return None
    key = preference_key(name)
    return next(
        (item.rating for item in preferences
         if item.kind == kind and preference_key(item.name) == key),
        None,
    )


def diet_conflict(participant, recipe_title: str, ingredients) -> bool:
    if preference_rating(participant, "meal", recipe_title) in BLOCKING_RATINGS:
        return True
    excluded = set(participant.exclusions)
    for ingredient in ingredients:
        name = ingredient["name"] if isinstance(ingredient, Mapping) else ingredient.name
        tags = ingredient.get("tags", []) if isinstance(ingredient, Mapping) else ingredient.tags
        if excluded.intersection(tags) or preference_rating(participant, "product", name) in BLOCKING_RATINGS:
            return True
    return False
