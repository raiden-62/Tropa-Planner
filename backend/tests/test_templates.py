from fastapi.testclient import TestClient

from backend.app.main import create_app


def test_trip_template_copies_selected_lists_without_people_or_assignments(tmp_path):
    with TestClient(create_app(f"sqlite:///{tmp_path / 'trip.db'}", demo_mode=True)) as client:
        client.headers["Origin"] = "http://testserver"
        login = client.post("/api/auth/demo", json={"account": "organizer"})
        client.headers["X-CSRF-Token"] = login.json()["csrf_token"]
        path = "/api/trips/demo-login-summer"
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


def test_route_map_is_saved_and_copied_with_its_stage_links(tmp_path):
    with TestClient(create_app(f"sqlite:///{tmp_path / 'trip.db'}", demo_mode=True)) as client:
        client.headers["Origin"] = "http://testserver"
        login = client.post("/api/auth/demo", json={"account": "organizer"})
        client.headers["X-CSRF-Token"] = login.json()["csrf_token"]
        path = "/api/trips/demo-login-summer"
        trip = client.get(path).json()["trip"]
        stage = trip["itinerary"]["stages"][0]
        trip["route_url"] = "https://nakarte.me/#m=13/67/33&nktl=example"
        trip["itinerary"]["map_tracks"] = {"main_route": {
            "segments": [[{"lat": 67, "lng": 33}, {"lat": 67.1, "lng": 33.1, "ele": 450}]],
            "waypoints": [
                {"id": "camp", "lat": 67.1, "lng": 33.1, "name": "Стоянка", "stage_id": stage["id"]},
                {"id": "start", "lat": 67, "lng": 33, "name": "Старт"},
            ],
        }}
        trip["itinerary"]["stages"].append({
            "id": "track-stage", "title": "Старт → Стоянка", "start_date": "2027-07-16",
            "distance_source": "track", "distance_km": 11.9,
            "track_link": {"branch": "main_route", "from_id": "start", "to_id": "camp"},
        })
        saved = client.put(path, json=trip)
        assert saved.status_code == 200, saved.text
        persisted = client.get(path).json()["trip"]
        assert persisted["route_url"] == trip["route_url"]
        assert persisted["itinerary"]["map_tracks"] == saved.json()["trip"]["itinerary"]["map_tracks"]

        request = {"id": "map-copy", "title": "Копия маршрута", "start_date": "2027-07-01", "end_date": "2027-07-10"}
        response = client.post(f"{path}/copy", json=request)
        assert response.status_code == 201, response.text
        assert response.json()["trip"]["route_url"] is None
        itinerary = response.json()["trip"]["itinerary"]
        track = itinerary["map_tracks"]["main_route"]
        assert track["segments"][0][1]["ele"] == 450
        assert track["waypoints"][0]["stage_id"] == itinerary["stages"][0]["id"] != stage["id"]
        linked_stage = itinerary["stages"][-1]
        assert linked_stage["id"] != "track-stage" and linked_stage["start_date"] == "2027-07-01"
        assert linked_stage["track_link"] == trip["itinerary"]["stages"][-1]["track_link"]
        assert linked_stage["distance_km"] == 11.9

        persisted["itinerary"]["map_tracks"]["main_route"]["segments"][0][0]["lat"] = 91
        assert client.put(path, json=persisted).status_code == 422
