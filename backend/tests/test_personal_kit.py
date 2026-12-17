from fastapi.testclient import TestClient

from backend.app.main import create_app


def test_personal_kit_uses_own_status_and_shows_only_group_totals(tmp_path):
    with TestClient(create_app(f"sqlite:///{tmp_path / 'trip.db'}", demo_mode=True)) as client:
        client.headers["Origin"] = "http://testserver"

        def login(role):
            if client.cookies:
                assert client.post("/api/auth/logout").status_code == 204
            response = client.post("/api/auth/demo", json={"account": role})
            client.headers["X-CSRF-Token"] = response.json()["csrf_token"]

        login("member")
        path = "/api/trips/demo-login-khibiny-training/personal-kit"
        original = client.get(path).json()
        assert original["own"]["version"] == 0
        assert original["group"] == []
        payload = {"version": 0, "actual_weight_g": 5000, "items": [
            {"id": "lights", "title": "Фонари", "status": "ready", "quantity": 2, "unit_weight_g": 73,
             "packed": True, "note": "Личная заметка"},
        ]}
        saved = client.put(path, json=payload)
        assert saved.status_code == 200, saved.text
        assert saved.json()["summary"]["packed_g"] == 146
        assert saved.json()["own"]["actual_weight_g"] == 5000
        assert client.put(path, json=payload).status_code == 409
        login("organizer")
        result = client.get(path)
        assert 146 in {row["packed_g"] for row in result.json()["group"]}
        assert "Личная заметка" not in result.text
