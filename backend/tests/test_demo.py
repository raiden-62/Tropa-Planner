from fastapi.testclient import TestClient

from backend.app.main import create_app


def test_normal_instance_has_no_demo_accounts_or_shortcut(tmp_path):
    with TestClient(create_app(f"sqlite:///{tmp_path / 'normal.db'}", seed=False, demo_mode=False)) as client:
        assert client.get("/api/auth/demo").json() == {"accounts": []}
        assert client.post("/api/auth/demo", json={"account": "organizer"}).status_code == 404


def test_demo_accounts_share_prepared_trips_with_real_permissions(tmp_path):
    url = f"sqlite:///{tmp_path / 'sandbox.db'}"
    with TestClient(create_app(url, demo_mode=True)) as client:
        assert client.post("/api/auth/demo", json={"account": "organizer"}).status_code == 403
        client.headers["Origin"] = "http://testserver"
        assert [row["id"] for row in client.get("/api/auth/demo").json()["accounts"]] == ["organizer", "food", "member"]

        for key, can_edit, permissions in [
            ("organizer", True, {"food", "equipment", "repair", "first_aid", "distribution"}),
            ("food", False, {"food"}),
            ("member", False, set()),
        ]:
            login = client.post("/api/auth/demo", json={"account": key})
            assert login.status_code == 200
            assert client.get("/api/auth/me").json()["user"]["id"] == "demo-login-" + key
            client.headers["X-CSRF-Token"] = login.json()["csrf_token"]
            assert {trip["id"] for trip in client.get("/api/trips").json()} == {"demo-login-khibiny", "demo-login-ladoga"}
            trip = client.get("/api/trips/demo-login-khibiny").json()
            assert trip["trip"]["route_url"] and trip["trip"]["meals"] and trip["trip"]["gear"]
            assert trip["summary"]["distribution_valid"]
            assert trip["access"]["can_edit"] is can_edit
            assert set(trip["access"].get("permissions", [])) == permissions
            if can_edit:
                updated = {**trip["trip"], "notes": "Тестовое изменение"}
                assert client.put("/api/trips/demo-login-khibiny", json=updated).status_code == 200
            assert client.post("/api/auth/logout").status_code == 204
    with TestClient(create_app(url, demo_mode=True)) as client:
        client.post("/api/auth/demo", json={"account": "organizer"}, headers={"Origin": "http://testserver"})
        assert client.get("/api/trips/demo-login-khibiny").json()["trip"]["notes"] == "Тестовое изменение"
