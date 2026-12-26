import json

import httpx
import pytest
from fastapi.testclient import TestClient

from backend.app import ai_meals
from backend.app.main import create_app
from backend.app.questionnaire import survey_questions
from backend.tests.helpers import register


@pytest.fixture
def planning_client(tmp_path, monkeypatch):
    monkeypatch.setenv("DEEPSEEK_API_KEY", "test-provider-key")
    preferred = survey_questions()["13"]["prompt"]
    with TestClient(create_app(f"sqlite:///{tmp_path / 'menu.db'}", seed=False)) as owner:
        register(owner, name="PRIVATE_OWNER")
        created = owner.post("/api/trips", json={
            "title": "PRIVATE_TRIP", "start_date": "2027-07-01", "end_date": "2027-07-02",
            "participants": [
                {"id": "p1", "name": "PRIVATE_PERSON", "food_answers": {"13": {"rating": "love"}},
                 "preference_comment": "PRIVATE_COMMENT", "exclusions": ["молоко"]},
                {"id": "p2", "name": "PRIVATE_SECOND"},
            ],
            "food_attendance": {"1": ["p1"], "2": []},
            "hot_meals": "none",
            "use_builtin_recipes": False,
            "recipes": [
                {"id": "oats", "title": "Овсянка", "kind": "Завтрак", "day": 1,
                 "ingredients": [{"name": preferred, "grams": 80}]},
                {"id": "rice", "title": "Рис", "kind": "Завтрак", "day": 1,
                 "ingredients": [{"name": "Рис", "grams": 90}]},
                {"id": "dairy", "title": "Творог", "kind": "Завтрак", "day": 1,
                 "ingredients": [{"name": "Творог", "grams": 90, "tags": ["молоко"]}]},
                {"id": "hot", "title": "Горячая каша", "kind": "Завтрак", "day": 1, "cooking_minutes": 10,
                 "ingredients": [{"name": "Рис", "grams": 90}]},
            ],
            "meals": [{"id": "existing", "title": "Хлебцы", "kind": "Обед", "day": 1,
                       "ingredients": [{"id": "bread", "name": "Хлебцы", "grams": 40}]}],
            "skipped_meals": [{"day": 1, "kind": "Перекус"}],
            "assignments": {"food_existing:bread": "p1"},
            "food_packing": {"food_existing:bread": {"packaging_g": 10, "packed": True}},
        })
        assert created.status_code == 201, created.text
        trip = created.json()["trip"]
        yield owner, f"/api/trips/{trip['id']}", trip


def provider_response(content):
    return httpx.Response(200, request=httpx.Request("POST", "https://api.deepseek.com/chat/completions"),
                          json={"choices": [{"finish_reason": "stop", "message": {"content": content}}]})


def test_ai_meal_preview_applies_only_valid_new_meals(planning_client, monkeypatch):
    owner, path, original = planning_client
    brief = "Быстрый завтрак"
    invite = owner.post(path + "/invitations", json={"participant_id": "p2"}).json()["token"]

    def submit(url, *, headers, **options):
        assert url == "https://api.deepseek.com/chat/completions"
        assert headers["Authorization"] == "Bearer test-provider-key"
        body = options["json"]
        assert body["response_format"] == {"type": "json_object"}
        message = body["messages"][1]["content"]
        assert "PRIVATE_" not in message and "молоко" not in message
        payload = json.loads(message)
        assert payload["brief"] == brief
        assert payload["existing_meals"] == [{"day": 1, "kind": "Обед", "title": "Хлебцы"}]
        assert payload["slots"] == [{"day": 1, "kind": "Завтрак", "candidates": [
            {"recipe_id": "oats", "preference_score": 3, "weight_g": 80},
            {"recipe_id": "rice", "preference_score": 0, "weight_g": 90},
        ]}]
        assert set(payload["recipes"]) == {"oats", "rice"}
        return provider_response('{"meals":[{"day":1,"kind":"Завтрак","recipe_id":"oats"}]}')

    monkeypatch.setattr(ai_meals.httpx, "post", submit)
    with TestClient(owner.app) as food_lead:
        register(food_lead, "food@example.test", "PRIVATE_FOOD_LEAD")
        accepted = food_lead.post("/api/invitations/accept", json={"token": invite})
        assert accepted.status_code == 200, accepted.text
        version = accepted.json()["trip"]["version"]
        request = {"version": version, "brief": brief}
        assert food_lead.post(path + "/proposals/ai-meals", json=request).status_code == 403
        granted = owner.put(path + "/members/p2", json={"version": version, "role": "member", "duties": ["food_lead"]})
        assert granted.status_code == 200, granted.text
        request["version"] = granted.json()["trip"]["version"]
        response = food_lead.post(path + "/proposals/ai-meals", json=request)
        assert response.status_code == 200, response.text
        preview = response.json()
        assert preview["meals"] == [{"day": 1, "kind": "Завтрак", "title": "Овсянка",
                                     "eaters": 1, "weight_g": 80, "cooking_minutes": 0}]
        assert preview["unfilled"] == [{"day": 1, "kind": "Ужин",
                                        "message": "В каталоге нет подходящего блюда для всех едоков."}]
        assert food_lead.get(path).json()["trip"]["meals"] == original["meals"]
        apply_path = path + f"/proposals/{preview['id']}/apply"
        applied = food_lead.post(apply_path, json={"version": preview["source_plan_version"]})
        assert applied.status_code == 200, applied.text
        trip = applied.json()["trip"]
        assert [meal["title"] for meal in trip["meals"]] == ["Хлебцы", "Овсянка"]
        assert trip["assignments"] == original["assignments"]
        assert trip["food_packing"] == original["food_packing"]
        assert trip["skipped_meals"] == original["skipped_meals"]
        assert food_lead.post(apply_path, json={"version": trip["version"]}).status_code == 409


def test_omitted_meals_remain_in_the_draft_preview(planning_client, monkeypatch):
    owner, path, original = planning_client
    monkeypatch.setattr(ai_meals.httpx, "post", lambda *args, **kwargs: provider_response('{"meals":[]}'))
    response = owner.post(path + "/proposals/ai-meals", json={"version": original["version"]})
    assert response.status_code == 200, response.text
    preview = response.json()
    assert preview["id"] is None and preview["meals"] == []
    assert {row["kind"]: row["message"] for row in preview["unfilled"]} == {
        "Завтрак": "DeepSeek не предложил блюдо.",
        "Ужин": "В каталоге нет подходящего блюда для всех едоков.",
    }


@pytest.mark.parametrize(("choices", "status"), [
    (None, 504),
    ("invalid JSON", 502),
    ([{"day": 1, "kind": "Завтрак", "recipe_id": "dairy"}], 502),
    ([{"day": 1, "kind": "Завтрак", "recipe_id": "oats"}] * 2, 502),
    ([{"day": 1, "kind": "Обед", "recipe_id": "oats"}], 502),
])
def test_provider_failure_leaves_menu_unchanged(planning_client, monkeypatch, choices, status):
    owner, path, original = planning_client

    def submit(*args, **kwargs):
        if choices is None:
            raise httpx.ReadTimeout("test timeout")
        return provider_response(choices if isinstance(choices, str) else json.dumps({"meals": choices}))

    monkeypatch.setattr(ai_meals.httpx, "post", submit)
    response = owner.post(path + "/proposals/ai-meals", json={"version": original["version"]})
    assert response.status_code == status, response.text
    saved = owner.get(path).json()["trip"]
    assert saved["meals"] == original["meals"]
    assert saved["version"] == original["version"]
