import pytest
from pydantic import ValidationError

from backend.app.domain import present
from backend.app.food import derived_mixtures, meal_issues
from backend.app.models import Ingredient, Meal, Trip
from backend.app.questionnaire import FoodPreference
from backend.tests.test_planner import small_trip


def test_mixture_calculates_components_and_uses_nutrition_without_duplicating_menu_mass():
    trip = small_trip().model_dump()
    trip["products"] = [
        {"name": "Свёкла", "kcal_per_100": 50, "protein_per_100": 2, "fat_per_100": 0, "carbs_per_100": 10},
        {"name": "Крупа", "kcal_per_100": 300, "protein_per_100": 10, "fat_per_100": 2, "carbs_per_100": 63},
    ]
    trip["food_mixtures"] = [{"name": "Борщ", "target_g": 280, "components": [
        {"product": "Свёкла", "fraction_percent": "20"}, {"product": "Крупа", "fraction_percent": "80"},
    ]}]
    trip["meals"] = [Meal(day=1, title="Борщ", kind="Обед", ingredients=[Ingredient(name="Борщ", grams=140)])]
    saved = Trip.model_validate(trip)
    report = derived_mixtures(saved)["борщ"]
    assert report["complete"]
    assert report["components"][0]["weight_g"] == 56
    assert report["nutrition"]["kcal_per_100"] == 250
    assert present(saved)["shopping"] == [{"name": "Борщ", "grams": 280}]
    assert present(saved)["nutrition"]["totals"]["kcal"]["known"] == 700
    saved.participants[0].preferences = [FoodPreference(kind="product", name="Свёкла", rating="allergy")]
    assert any(issue["code"] == "food_conflict" for issue in meal_issues(saved))


def test_mixture_rejects_cyclic_components():
    trip = small_trip().model_dump()
    trip["food_mixtures"] = [
        {"name": "Борщ", "components": [{"product": "Основа", "fraction_percent": "100"}]},
        {"name": "Основа", "components": [{"product": "Борщ", "fraction_percent": "100"}]},
    ]
    with pytest.raises(ValidationError, match="по кругу"):
        Trip.model_validate(trip)
