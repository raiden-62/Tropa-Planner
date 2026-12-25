from fastapi.testclient import TestClient

from backend.app.domain import cargo, demo_trip, distribute, food_catalog, generate
from backend.app.main import create_app
from backend.app.workflow_state import readiness


def test_partial_balance_preserves_other_assignments_and_food_plan():
    trip = distribute(demo_trip())
    for mode, fixed in (("gear_only", "food"), ("food_only", "gear"), ("food_balance", "gear")):
        result = distribute(trip, mode)
        assert all(result.assignments[i["id"]] == trip.assignments[i["id"]]
                   for i in cargo(trip) if i["kind"] == fixed)
    trip.assignments = {}
    trip.locked_ids = []
    gear = distribute(trip, "gear_only")
    assert not gear.distribution_hash
    assert set(gear.assignments) == {i["id"] for i in cargo(gear) if i["kind"] == "gear"}
    assert distribute(gear, "food_balance").distribution_hash
    suggested = generate(gear, "balanced", equipment_only=True)
    assert (suggested.meals, suggested.food_packing) == (trip.meals, trip.food_packing)
    assert all(product[key + "_per_100"] is not None for product in food_catalog()["products"]
               for key in ("kcal", "protein", "fat", "carbs"))
    trip.meals.pop(0)
    assert any("Заполните меню" in b for b in readiness(trip)["blockers"])


def test_user_profile_questions_and_duties(tmp_path):
    with TestClient(create_app(f"sqlite:///{tmp_path / 'demo.db'}", demo_mode=True)) as c:
        c.headers["Origin"] = "http://testserver"

        def login(role):
            if c.cookies:
                c.post("/api/auth/logout")
            c.headers["X-CSRF-Token"] = c.post("/api/auth/demo", json={"account": role}).json()["csrf_token"]

        root = "/api/trips/demo-login-summer"
        login("organizer")
        assert c.put("/api/profile", json={"metro": "Сокол"}).status_code == 200
        assert c.get("/api/profile").json()["metro"] == "Сокол"
        version = c.get(root).json()["trip"]["version"]
        change = root + "/medical/questions/change"
        result = c.post(change, json={"version":version, "title":"Тестовый вопрос"})
        assert result.status_code == 200, result.text
        trip = result.json()["trip"]
        trip["participants"][1]["name"] = "Подмена"
        assert c.put(root, json=trip).status_code == 403
        assert c.put(root+"/members/p5", json={"version":trip["version"], "role":"member", "duties":["equipment_lead"]}).status_code == 200
        login("member")
        assert c.get("/api/profile").json() == {}
        assert set(c.get(root).json()["access"]["permissions"]) == {"equipment", "distribution"}
        assert "Тестовый вопрос" in c.get(root+"/medical/p5").json()["questions"].values()
        assert c.post(change, json={"version":trip["version"], "title":"Ещё"}).status_code == 403


def test_private_defaults_apply_to_new_trips_and_invitations(tmp_path):
    from backend.tests.helpers import register
    with TestClient(create_app(f"sqlite:///{tmp_path / 'profile.db'}", seed=False)) as owner:
        register(owner)
        with TestClient(owner.app) as member:
            register(member, "profile@example.test", "Мария")
            personal = member.get("/api/account").json()["details"]
            personal["profile"]["metro"] = "Сокол"
            personal["kit"]["items"][0].update(note="Мой рюкзак", unit_weight_g=800)
            personal["medical"] = {"policy": "PRIVATE_TEST"}
            personal["preference_comment"] = "Только мой черновик"
            assert member.put("/api/account", json=personal).status_code == 200
            assert member.put("/api/account", json=personal).status_code == 409
            assert owner.get("/api/account").json()["details"]["medical"] == {}
            for client in (member,owner):
                res = client.post("/api/trips", json=dict(title="Тест",start_date="2027-01-02",end_date="2027-01-03",
                    participants=[dict(name="Автор")]))
                assert res.status_code == 201, res.text
                path = "/api/trips/"+res.json()["trip"]["id"]
                if client is owner:
                    token = owner.post(path+"/invitations", json={}).json()["token"]
                    res = member.post("/api/invitations/accept", json={"token":token})
                assert "PRIVATE_TEST" not in res.text
                person=res.json()["trip"]["participants"][-1]
                assert person["profile"]["metro"] == "Сокол"
                assert person["preference_comment"] == "Только мой черновик"
                assert not person["questionnaire_complete"]
                assert member.get(path+"/personal-kit").json()["own"]["items"][0]["unit_weight_g"] == 800
                assert member.get(path+"/medical/"+person["id"]).json()["answers"] == {}
                if client is owner:
                    assert "Только мой черновик" not in owner.get(path).text
                    assert "Мой рюкзак" not in owner.get(path+"/personal-kit").text
