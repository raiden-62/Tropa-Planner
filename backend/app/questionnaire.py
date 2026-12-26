from collections.abc import Mapping
from functools import lru_cache
import json
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

PreferenceRating = Literal["love", "eat", "dislike", "untried", "avoid", "allergy"]
BLOCKING_RATINGS = frozenset({"avoid", "allergy"})


class FoodPreference(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    kind: Literal["product", "meal"]
    name: str = Field(min_length=1, max_length=120)
    rating: PreferenceRating


class SurveyAnswer(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    rating: PreferenceRating | None = None
    text: str = Field(default="", max_length=2000)


@lru_cache(maxsize=1)
def food_survey():
    return json.loads(Path(__file__).with_name("data").joinpath("food-survey.json").read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def survey_questions():
    return {entry["id"]: entry for section in food_survey() for entry in section["questions"]}


@lru_cache(maxsize=1)
def ratings_by_product():
    result = {}
    for key, question in survey_questions().items():
        if question["kind"] == "rating":
            result.setdefault(preference_key(question["prompt"]), []).append(key)
    return result


def validate_survey_answers(answers):
    for key, answer in answers.items():
        question = survey_questions().get(key)
        if question is None or question["kind"] == "text" and answer.rating is not None:
            raise ValueError("Ответ не соответствует вопросу пищевой анкеты")
    return answers


def preference_key(name: str) -> str:
    return " ".join(name.casefold().replace("ё", "е").split())


def preference_rating(participant, kind: str, name: str, *, include_survey: bool = False):
    preferences = getattr(participant, "preferences", [])
    key = preference_key(name)
    manual = next(
        (item.rating for item in preferences
         if item.kind == kind and preference_key(item.name) == key),
        None,
    )
    if kind != "product":
        return manual
    answers = getattr(participant, "food_answers", {})
    ratings = [answers[question].rating for question in ratings_by_product().get(key, []) if question in answers]
    if include_survey and manual is None:
        manual = next((rating for rating in ratings if rating is not None), None)
    return next((rating for rating in ("allergy", "avoid") if rating in ratings or manual == rating), manual)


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
