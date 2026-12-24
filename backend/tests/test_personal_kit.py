from fastapi.testclient import TestClient

from backend.app.main import create_app


def test_personal_kit_projects_only_template_status_and_weight_for_organizers(tmp_path):
    with TestClient(create_app(f"sqlite:///{tmp_path / 'trip.db'}", demo_mode=True)) as client:
        from backend.tests.summer_fixture import add_training
        add_training(client)
        client.headers["Origin"] = "http://testserver"

        def login(role):
            if client.cookies:
                assert client.post("/api/auth/logout").status_code == 204
            response = client.post("/api/auth/demo", json={"account": role})
            client.headers["X-CSRF-Token"] = response.json()["csrf_token"]

        login("member")
        path = "/api/trips/demo-login-summer-training/personal-kit"
        original = client.get(path).json()
        assert original["own"]["version"] == 0
        assert original["group"] == []
        assert original["matrix"] == {}
        payload = {"version": 0, "actual_weight_g": 5000, "items": [
            {"id": "lights", "title": "Фонари", "status": "ready", "quantity": 2, "unit_weight_g": 73,
             "packed": True, "note": "Личная заметка"},
            {"id": "pack", "title": "Моя личная модель", "status": "needed", "quantity": 1, "unit_weight_g": 1430},
        ]}
        saved = client.put(path, json=payload)
        assert saved.status_code == 200, saved.text
        assert saved.json()["summary"]["packed_g"] == 146
        assert saved.json()["own"]["actual_weight_g"] == 5000
        assert client.put(path, json=payload).status_code == 409
        preparation_path = path.removesuffix("/personal-kit") + "/preparation"
        my_preparation = client.get(preparation_path).json()
        assert len(my_preparation["rows"]) == 1
        assert my_preparation["draft_expenses"] is None
        assert my_preparation["rows"][0]["kit"] == {"done": 1, "total": 2}
        login("organizer")
        result = client.get(path)
        assert 146 in {row["packed_g"] for row in result.json()["group"]}
        person = next(row for row in result.json()["group"] if row["packed_g"] == 146)
        assert result.json()["matrix"][person["id"]] == {
            "pack": {"status": "needed", "quantity": 1, "packed": False, "weight_g": 1430},
        }
        assert "Личная заметка" not in result.text
        assert "Моя личная модель" not in result.text
        overview = client.get(preparation_path).json()
        assert len(overview["rows"]) == len(result.json()["group"])
        assert isinstance(overview["draft_expenses"], int)
