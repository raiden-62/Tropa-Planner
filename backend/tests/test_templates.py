from fastapi.testclient import TestClient

from backend.app.main import create_app


def test_trip_template_copies_selected_lists_without_people_or_assignments(tmp_path):
    with TestClient(create_app(f"sqlite:///{tmp_path / 'trip.db'}", demo_mode=True)) as client:
        client.headers["Origin"] = "http://testserver"
        login = client.post("/api/auth/demo", json={"account": "organizer"})
        client.headers["X-CSRF-Token"] = login.json()["csrf_token"]
        path = "/api/trips/demo-login-khibiny"
        request = {"id": "copy-id", "title": "Из шаблона", "start_date": "2027-07-01", "end_date": "2027-07-10"}
        response = client.post(f"{path}/copy", json=request)
        assert response.status_code == 201, response.text
        copied = response.json()["trip"]
        assert len(copied["participants"]) == 1
        assert copied["participants"][0]["preferences"] == []
        assert copied["gear"] and not any(row["packed"] for row in copied["gear"])
        assert copied["assignments"] == {} and copied["meals"] == [] and copied["todos"] == []
        assert client.get("/api/trips/copy-id/expenses").json()["entries"] == []
        assert client.post(f"{path}/copy", json=request).json()["trip"] == copied
