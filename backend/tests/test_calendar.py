from fastapi.testclient import TestClient

from backend.app.main import create_app


def test_calendar_supports_alternate_date_and_individual_answers(tmp_path):
    with TestClient(create_app(f"sqlite:///{tmp_path / 'trip.db'}", demo_mode=True)) as client:
        client.headers["Origin"] = "http://testserver"

        def login(role):
            if client.cookies:
                assert client.post("/api/auth/logout").status_code == 204
            response = client.post("/api/auth/demo", json={"account": role})
            client.headers["X-CSRF-Token"] = response.json()["csrf_token"]

        login("organizer")
        trip = "/api/trips/demo-login-khibiny"
        calendar = f"{trip}/calendar"
        fields = {"title": "Учебная встреча", "start_on": "2027-07-01", "alternate_on": "2027-07-02", "category": "choice"}
        version = client.get(trip).json()["trip"]["version"]
        added = client.post(calendar, json={**fields, "version": version})
        assert added.status_code == 200, added.text
        current = added.json()["trip"]
        event = current["calendar"][0]
        login("member")
        assert client.put(f"{calendar}/{event['id']}", json={**fields, "version": current["version"]}).status_code == 403
        attendance = f"{calendar}/{event['id']}/attendance"
        response = client.post(attendance, json={"version": current["version"], "attending": "alternate"})
        assert response.status_code == 200
        assert response.json()["trip"]["calendar"][0]["responses"] == {"p5": "alternate"}
        assert client.post(attendance, json={"version": current["version"], "attending": "declined"}).status_code == 409
