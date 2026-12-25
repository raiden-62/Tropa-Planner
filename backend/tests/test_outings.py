from fastapi.testclient import TestClient

from backend.app.main import create_app


def test_outing_keeps_main_plan_and_inherits_access(tmp_path):
    with TestClient(create_app(f"sqlite:///{tmp_path / 'trip.db'}", demo_mode=True)) as client:
        client.headers["Origin"] = "http://testserver"

        def login(role):
            response = client.post("/api/auth/demo", json={"account": role})
            assert response.status_code == 200
            client.headers["X-CSRF-Token"] = response.json()["csrf_token"]

        main_path = "/api/trips/demo-login-summer"
        login("organizer")
        original = client.get(main_path).json()["trip"]
        response = client.post(f"{main_path}/outings", json={
            "title": "Проверка снаряжения", "start_date": "2027-07-01", "end_date": "2027-07-02",
            "participant_ids": ["p0", "p1"],
        })
        assert response.status_code == 201, response.text
        outing = response.json()["trip"]
        assert not outing["meals"] and not outing["gear"]
        assert [p["id"] for p in outing["participants"]] == ["p0", "p1"]
        path = f"/api/trips/{outing['id']}"
        gear = {"name": "Палатка", "category": "Лагерь", "weight_g": 1000}
        assert client.put(path, json={**outing, "gear": [gear]}).status_code == 200
        edited = client.put(f"{main_path}/outings/{outing['id']}/roster", json={
            "version": 2, "participant_ids": ["p0", "p5"],
        })
        assert edited.status_code == 200, edited.text
        assert [row["id"] for row in edited.json()["trip"]["participants"]] == ["p0", "p5"]
        ticket = client.put(f"{path}/members/p5/tickets", json={
            "version": edited.json()["trip"]["version"],
            "tickets": {"outbound": {"status": "bought", "note": "Пример"}},
        })
        assert ticket.status_code == 403, ticket.text
        assert client.get(main_path).json()["trip"] == original
        assert outing["id"] not in {row["id"] for row in client.get("/api/trips").json()}
        assert client.post(f"{path}/invitations", json={}).status_code == 409
        assert client.post("/api/auth/logout").status_code == 204
        login("food")
        outing = client.get(path).json()
        assert outing["access"]["permissions"] == ["food"]
        assert client.post(f"{main_path}/outings", json={
            "title": "Выезд", "start_date": "2027-07-01", "end_date": "2027-07-02", "participant_ids": ["p1"],
        }).status_code == 403
        assert client.post("/api/auth/logout").status_code == 204
        login("organizer")
        assert client.post(f"{main_path}/status", json={"version": original["version"], "status": "archived"}).status_code == 200
        assert client.get(path).json()["outings"]["archived"]
        assert client.put(path, json=outing["trip"]).status_code == 409


def test_rail_ticket_requires_both_numbers_and_clears_cancelled_seat(tmp_path):
    with TestClient(create_app(f"sqlite:///{tmp_path / 'rail.db'}", demo_mode=True)) as client:
        client.headers["Origin"] = "http://testserver"
        login = client.post("/api/auth/demo", json={"account": "member"})
        client.headers["X-CSRF-Token"] = login.json()["csrf_token"]
        root = "/api/trips/demo-login-summer"
        url = root + "/members/p5/tickets"

        def save(ticket):
            version = client.get(root).json()["trip"]["version"]
            return client.put(url, json={"version": version, "tickets": {"outbound": ticket}})

        ticket = {"status": "bought", "carriage": "05"}
        assert save(ticket).status_code == 422
        ticket["seat"] = "12"
        assert save(ticket).status_code == 200
        person = client.get(root).json()["trip"]["participants"][5]
        assert person["tickets"]["outbound"]["carriage"] == "05"
        assert person["tickets"]["outbound"]["seat"] == "12"
        assert save({**ticket, "status": "unknown"}).status_code == 200
        person = client.get(root).json()["trip"]["participants"][5]
        assert not person["tickets"]["outbound"]["seat"]
        assert not person["tickets"]["outbound"]["carriage"]
