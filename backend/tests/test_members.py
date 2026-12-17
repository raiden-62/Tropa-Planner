from contextlib import contextmanager

from fastapi.testclient import TestClient

from backend.app.main import create_app
from backend.app.members import router
from backend.app.models import Participant
from backend.app.questionnaire import FoodPreference, diet_conflict
from backend.tests.helpers import register
from backend.tests.test_auth import create_trip, invite


@contextmanager
def group(tmp_path):
    app = create_app(f"sqlite:///{tmp_path / 'members.db'}", seed=False)
    if not any(route.path == "/api/trips/{trip_id}/members" for route in app.routes):
        app.include_router(router)
    with TestClient(app) as organizer, TestClient(app) as member:
        register(organizer)
        register(member, "member@example.com")
        trip = create_trip(organizer)
        invitation = invite(organizer, trip["id"], "b")
        accepted = member.post("/api/invitations/accept", json={"token": invitation["token"]})
        assert accepted.status_code == 200
        yield organizer, member, f"/api/trips/{trip['id']}"


def get_trip(client, path):
    response = client.get(path)
    assert response.status_code == 200
    return response.json()["trip"]


def configure(client, path, participant_id, role="member", duties=(), grants=()):
    current = get_trip(client, path)
    return client.put(f"{path}/members/{participant_id}", json={
        "version": current["version"], "role": role, "duties": list(duties), "grants": list(grants),
    })


def questionnaire(version, *, private="Личная заметка", complete=True):
    return {
        "version": version,
        "gender": "female", "base_weight_g": 7100,
        "exclusions": ["молоко"],
        "preferences": [{"kind": "product", "name": "Тофу", "rating": "avoid"}],
        "preference_comment": private, "questionnaire_complete": complete,
    }


def test_roles_and_grants_are_trip_scoped_and_union(tmp_path):
    with group(tmp_path) as (organizer, member, path):
        configured = configure(organizer, path, "b", duties=("food_lead", "medic"), grants=("distribution",))
        assert configured.status_code == 200, configured.text
        assert set(member.get(path).json()["access"]["permissions"]) == {"food", "first_aid", "distribution"}
        roster = member.get(f"{path}/members").json()["members"]
        assert next(row for row in roster if row["participant_id"] == "b")["duties"] == ["food_lead", "medic"]
        assert all("grants" not in row for row in roster)
        assert configure(member, path, "b", role="organizer").status_code == 403
        assert configure(organizer, path, "other-trip-person").status_code == 404
        revoked = configure(organizer, path, "b")
        assert revoked.status_code == 200
        assert not member.get(path).json()["access"].get("permissions")


def test_private_questionnaires_and_profile_write_access(tmp_path):
    with group(tmp_path) as (organizer, member, path):
        original = get_trip(organizer, path)
        secret = questionnaire(original["version"])
        result = organizer.put(f"{path}/members/a/questionnaire", json=secret)
        assert result.status_code == 200, result.text
        assert result.json()["access"]["questionnaires_pending"] == ["b"]
        assert result.json()["trip"]["participants"][0]["load_factor"] == 1
        assert "Личная заметка" not in member.get(path).text
        assert "preferences" not in get_trip(member, path)["participants"][0]
        assert member.put(f"{path}/members/a/questionnaire", json=secret).status_code == 403
        assert member.put(f"{path}/members/b/questionnaire", json=secret).status_code == 409

        latest_version = get_trip(member, path)["version"]
        result = member.put(f"{path}/members/b/questionnaire", json=questionnaire(latest_version, private="Другая заметка"))
        assert result.status_code == 200
        assert result.json()["trip"]["participants"][1]["preference_comment"] == "Другая заметка"
        assert not organizer.get(path).json()["access"]["questionnaires_pending"]
        assert "Другая заметка" not in organizer.get(path).text
        assert organizer.put(f"{path}/members/b/questionnaire", json=secret).status_code == 403

        assert configure(organizer, path, "b", grants=("food",)).status_code == 200
        assert "Личная заметка" not in member.get(path).text
        assert configure(organizer, path, "b", duties=("food_lead",)).status_code == 200
        assert "Личная заметка" in member.get(path).text
        assert member.put(f"{path}/members/a/questionnaire", json=secret).status_code == 403
        version = get_trip(organizer, path)["version"]
        changed = organizer.put(f"{path}/members/a/questionnaire", json=questionnaire(version, private="Обновлённый черновик"))
        assert not changed.json()["trip"]["participants"][0]["questionnaire_complete"]
        assert "Обновлённый черновик" not in member.get(path).text


def test_contact_profile_is_visible_only_to_owner_and_organizers(tmp_path):
    with group(tmp_path) as (organizer, member, path):
        version = get_trip(organizer, path)["version"]
        response = organizer.put(f"{path}/members/a/profile", json={"version": version, "profile": {
            "first_name": "Алексей", "last_name": "Тестов", "birth_year": 1995,
            "phone": "+00001", "contacts": [{"name": "Дом", "phone": "+00002"}],
        }})
        assert response.status_code == 200, response.text
        assert response.json()["trip"]["participants"][0]["profile"]["contacts"][0]["phone"] == "+00002"
        assert response.json()["access"]["profiles_pending"] == ["b"]
        assert "profile" not in get_trip(member, path)["participants"][0]
        assert "+00002" not in member.get(path).text
        assert organizer.put(f"{path}/members/b/profile", json={"version": version, "profile": {}}).status_code == 403


def test_shared_sections_do_not_open_questionnaires_or_role_management(tmp_path):
    with group(tmp_path) as (organizer, member, path):
        version = get_trip(organizer, path)["version"]
        modified = organizer.put(f"{path}/member-access", json={"version": version, "sections": ["food", "equipment"]})
        assert modified.status_code == 200
        assert set(member.get(path).json()["access"]["permissions"]) == {"food", "equipment"}
        assert "exclusions" not in get_trip(member, path)["participants"][0]
        assert member.put(f"{path}/member-access", json={"version": version + 1, "sections": []}).status_code == 403
        assert organizer.put(f"{path}/member-access", json={"version": version + 1, "sections": ["distribution"]}).status_code == 422


def test_organizer_transfer_and_member_removal_revoke_access(tmp_path):
    with group(tmp_path) as (organizer, member, path):
        version = get_trip(organizer, path)["version"]
        assert configure(organizer, path, "a").status_code == 409
        assert organizer.post(f"{path}/members/a/remove", json={"version": version}).status_code == 409
        assert configure(organizer, path, "b", role="organizer").status_code == 200
        assert configure(member, path, "a").status_code == 200
        current = get_trip(member, path)
        result = member.post(f"{path}/members/a/remove", json={"version": current["version"]})
        assert result.status_code == 200, result.text
        assert [p["id"] for p in result.json()["trip"]["participants"]] == ["b"]
        assert organizer.get(path).status_code == 404
        assert organizer.get("/api/trips").json() == []


def test_removing_member_requires_confirmation_for_assigned_cargo(tmp_path):
    with group(tmp_path) as (organizer, member, path):
        trip = get_trip(organizer, path)
        trip["gear"] = [{"id": "tent", "name": "Палатка", "category": "Лагерь", "weight_g": 2000, "packed": True}]
        trip["assignments"] = {"gear_tent": "b"}
        trip["locked_ids"] = ["gear_tent"]
        saved = organizer.put(path, json=trip)
        assert saved.status_code == 200, saved.text
        version = saved.json()["trip"]["version"]
        assert member.post(f"{path}/members/b/remove", json={"version": version}).status_code == 409
        assert member.post(f"{path}/members/b/remove", json={"version": version, "unassign": True}).status_code == 204
        assert member.get(path).status_code == 404
        after = get_trip(organizer, path)
        assert not after["gear"][0]["packed"]
        assert after["assignments"] == {}
        assert after["locked_ids"] == []
        assert after["distribution_hash"] is None


def test_food_survey_separates_submitted_answers_and_exact_allergen_labels(tmp_path):
    with group(tmp_path) as (organizer, member, path):
        sections = organizer.get("/api/food/survey").json()
        question = next(row for section in sections for row in section["questions"] if row["kind"] == "rating")
        version = get_trip(organizer, path)["version"]
        response = organizer.put(f"{path}/members/a/questionnaire", json={
            **questionnaire(version, complete=False),
            "food_answers": {question["id"]: {"rating": "allergy", "text": "Тест пищевого опросника"}},
        })
        assert response.status_code == 200
        assert configure(organizer, path, "b", duties=("food_lead",)).status_code == 200
        assert "food_answers" not in get_trip(member, path)["participants"][0]
        version = get_trip(organizer, path)["version"]
        response = organizer.put(f"{path}/members/a/questionnaire", json=questionnaire(version))
        assert response.status_code == 200
        revealed = get_trip(member, path)["participants"][0]
        assert revealed["food_answers"][question["id"]]["rating"] == "allergy"
        assert diet_conflict(Participant.model_validate(revealed), "", [{"name": question["prompt"]}])


def test_named_food_preferences_differentiate_avoidance_and_dislike():
    person = Participant(name="Аня", preferences=[
        FoodPreference(kind="product", name="Сушёные яблоки", rating="allergy"),
        FoodPreference(kind="meal", name="Оладьи", rating="avoid"),
        FoodPreference(kind="product", name="Морковь", rating="dislike"),
    ])
    assert diet_conflict(person, "Каша", [{"name": "  СУШЕНЫЕ   ЯБЛОКИ "}])
    assert diet_conflict(person, "оладьи", [])
    assert not diet_conflict(person, "Суп", [{"name": "Морковь"}])
