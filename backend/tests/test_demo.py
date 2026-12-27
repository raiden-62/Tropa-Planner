from fastapi.testclient import TestClient

from backend.app.main import create_app
from backend.app.presentation import PRESENTATION_TRIP_ID


def test_normal_instance_has_no_demo_accounts_or_shortcut(tmp_path):
    with TestClient(create_app(f"sqlite:///{tmp_path / 'normal.db'}", seed=False, demo_mode=False)) as client:
        assert client.get("/api/auth/demo").json() == {"accounts": []}
        assert client.post("/api/auth/demo", json={"account": "organizer"}).status_code == 404


def test_demo_accounts_share_prepared_trips_with_real_permissions(tmp_path):
    url = f"sqlite:///{tmp_path / 'sandbox.db'}"
    with TestClient(create_app(url, demo_mode=True)) as client:
        assert client.post("/api/auth/demo", json={"account": "organizer"}).status_code == 403
        client.headers["Origin"] = "http://testserver"
        assert [row["id"] for row in client.get("/api/auth/demo").json()["accounts"]] == ["organizer", "food", "finance", "medic", "repair", "member", "member2"]

        for key, can_edit, permissions in [
            ("organizer", True, {"food", "equipment", "repair", "first_aid", "distribution"}),
            ("food", False, {"food"}),
            ("member", False, set()),
        ]:
            login = client.post("/api/auth/demo", json={"account": key})
            assert login.status_code == 200
            assert client.get("/api/auth/me").json()["user"]["id"] == "demo-login-" + key
            client.headers["X-CSRF-Token"] = login.json()["csrf_token"]
            assert {trip["id"] for trip in client.get("/api/trips").json()} == {
                "demo-login-summer", "demo-login-menu-test", PRESENTATION_TRIP_ID,
            }
            trip = client.get("/api/trips/demo-login-summer").json()
            assert len(trip["trip"]["participants"]) == 7 and trip["trip"]["meals"] and trip["trip"]["gear"]
            assert trip["summary"]["distribution_valid"]
            assert trip["access"]["can_edit"] is can_edit
            assert set(trip["access"].get("permissions", [])) == permissions
            menu_test = client.get("/api/trips/demo-login-menu-test").json()
            test_trip = menu_test["trip"]
            assert test_trip["title"] == "menu creation test trip"
            assert (test_trip["start_date"], test_trip["end_date"]) == ("2027-07-23", "2027-07-25")
            assert not any(test_trip[field] for field in ("meals", "skipped_meals", "gear", "todos", "assignments"))
            assert len(test_trip["participants"]) == 7
            assert menu_test["access"]["can_edit"] is can_edit
            assert set(menu_test["access"].get("permissions", [])) == permissions
            if can_edit:
                root = f"/api/trips/{PRESENTATION_TRIP_ID}"
                presentation = client.get(root).json()
                plan = presentation["trip"]
                assert plan["title"] == "Мещёра · три дня вдоль Пры"
                assert len(plan["participants"]) == 7 and len(plan["meals"]) == 12
                assert all(person["profile"]["last_name"] for person in plan["participants"])
                assert presentation["summary"]["distribution_valid"]
                assert len(plan["itinerary"]["stages"]) == 3
                assert len(plan["itinerary"]["map_tracks"]["main_route"]["waypoints"]) == 4
                members = client.get(root + "/members").json()["members"]
                assert len(members) == 7 and all(member["email"].endswith(".test") for member in members)
                expenses = client.get(root + "/expenses").json()
                assert len(expenses["entries"]) == 7
                assert expenses["posted"] == 2_791_000 and expenses["draft"] == 175_000
                assert len(expenses["balances"]) == 7
                assert sum(row["balance"] for row in expenses["balances"].values()) == 0
                for person in test_trip["participants"]:
                    assert person["questionnaire_complete"] and person["exclusions"] and person["food_answers"]
                    assert any(rule["rating"] == "allergy" for rule in person["preferences"])
                    assert any(rule["rating"] in {"love", "dislike"} for rule in person["preferences"])
                updated = {**trip["trip"], "notes": "Тестовое изменение"}
                assert client.put("/api/trips/demo-login-summer", json=updated).status_code == 200
            assert client.post("/api/auth/logout").status_code == 204
    with TestClient(create_app(url, demo_mode=True)) as client:
        client.post("/api/auth/demo", json={"account": "organizer"}, headers={"Origin": "http://testserver"})
        assert client.get("/api/trips/demo-login-summer").json()["trip"]["notes"] == "Тестовое изменение"
        assert client.get("/api/trips/demo-login-menu-test").json()["trip"]["meals"] == []


def test_summer_starter_and_finance_scope(tmp_path):
    with TestClient(create_app(f"sqlite:///{tmp_path / 'base.db'}", demo_mode=True)) as client:
        client.headers["Origin"] = "http://testserver"

        def login(account):
            result = client.post("/api/auth/demo", json={"account": account})
            client.headers["X-CSRF-Token"] = result.json()["csrf_token"]

        login("organizer")
        result = client.post("/api/trips?starter=true", json={
            "title": "Наш поход", "season": "summer", "start_date": "2027-08-01", "end_date": "2027-08-03",
            "participants": [{"id": "owner", "name": "Руководитель"}],
        })
        assert result.status_code == 201, result.text
        trip = result.json()["trip"]
        assert len(trip["participants"]) == 7 and trip["participants"][0]["id"] == "owner"
        assert len(trip["meals"]) == 12 and len(trip["food_packing"]) > 0
        assert trip["itinerary"]["stages"][2]["start_date"] == "2027-08-03"
        assert result.json()["summary"]["distribution_valid"]
        assert sum(g["equipment"]["seats"] or 0 for g in trip["gear"]) == 7
        assert sum(g["equipment"]["kind"] == "stove" for g in trip["gear"]) == 2
        login("finance")
        root = "/api/trips/demo-login-summer"
        assert client.get(root + "/medical/p1").status_code == 403
        entry = {"title": "Газ", "payer": "p0", "amount": 10000, "shares": {"p0": 1, "p1": 1}}
        assert client.put(root + "/expenses/" + "a"*32, json=entry).status_code == 200
        login("member")
        assert client.put(root + "/expenses/" + "b"*32, json=entry).status_code == 403
