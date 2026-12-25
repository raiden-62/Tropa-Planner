from fastapi.testclient import TestClient

from backend.app.main import create_app


def test_medical_is_private_and_revocation_takes_effect(tmp_path):
    with TestClient(create_app(f"sqlite:///{tmp_path / 'trip.db'}", demo_mode=True)) as client:
        client.headers["Origin"] = "http://testserver"

        def login(role):
            if client.cookies:
                assert client.post("/api/auth/logout").status_code == 204
            response = client.post("/api/auth/demo", json={"account": role})
            assert response.status_code == 200
            client.headers["X-CSRF-Token"] = response.json()["csrf_token"]

        root = "/api/trips/demo-login-summer"
        subject = f"{root}/medical/p5"
        login("member")
        draft = client.put(subject, json={"version": 0, "action": "draft", "answers": {"policy": "000123"}})
        assert draft.json()["status"] == "draft"
        login("organizer")
        assert client.get(subject).status_code == 404
        assert "000123" not in client.get(root).text

        def assign_medic(duties):
            version = client.get(root).json()["trip"]["version"]
            return client.put(f"{root}/members/p1", json={"version": version, "role": "member", "duties": duties})

        assert assign_medic(["food_lead", "medic"]).status_code == 200
        login("food")
        assert client.get(subject).status_code == 404
        login("member")
        submitted = client.put(subject, json={"version": 1, "action": "submit", "answers": {"policy": "000123"}})
        assert submitted.json()["status"] == "submitted"
        login("food")
        assert client.get(subject).json()["answers"] == {"policy": "000123"}
        assert "medical_viewed" not in client.get(f"{root}/history").text
        login("organizer")
        assert client.get(subject).json()["answers"] == {"policy": "000123"}
        assert assign_medic(["food_lead"]).status_code == 200
        login("food")
        assert client.get(subject).status_code == 403


def test_medical_collection_is_available_for_regular_trips(tmp_path):
    from backend.tests.helpers import claim, register

    with TestClient(create_app(f"sqlite:///{tmp_path / 'regular.db'}", demo_mode=False)) as client:
        register(client)
        from sqlalchemy import select
        from sqlalchemy.orm import Session
        from backend.app.db import TripRecord

        with Session(client.app.state.engine) as db:
            trip_id = db.scalar(select(TripRecord.id))
        claim(client, trip_id)
        assert client.get(f"/api/trips/{trip_id}/medical").status_code == 200
