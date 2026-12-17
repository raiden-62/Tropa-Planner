from fastapi.testclient import TestClient

from backend.app.main import create_app
from backend.app.models import Ingredient, Meal
from backend.tests.helpers import register
from backend.tests.test_planner import small_trip


def test_splitting_food_package_conserves_shopping_and_load_weight(tmp_path):
    with TestClient(create_app(f"sqlite:///{tmp_path / 'trip.db'}", seed=False)) as client:
        register(client)
        trip = small_trip()
        trip.meals = [Meal(id="meal", day=1, kind="Завтрак", title="Каша",
                           ingredients=[Ingredient(id="oats", name="Геркулес", grams=227.5)])]
        initial = client.post("/api/trips", json=trip.model_dump(mode="json")).json()
        path = f"/api/trips/{trip.id}/food/split"
        request = {"version": 1, "package_id": "food_meal:oats", "carrier_id": "b"}
        assert client.post(path, json={**request, "grams": 456}).status_code == 422
        response = client.post(path, json={**request, "grams": 300})
        assert response.status_code == 200, response.text
        updated = response.json()
        assert [row["content_g"] for row in updated["cargo"]] == [155, 300]
        assert updated["shopping"] == initial["shopping"]
        assert updated["summary"]["total_g"] == initial["summary"]["total_g"] == 460
        assert updated["summary"]["loads"]["b"] == 300
        assert client.post(path, json={**request, "version": 2, "grams": 156}).status_code == 422
