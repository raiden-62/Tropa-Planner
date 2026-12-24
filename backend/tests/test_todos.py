from fastapi.testclient import TestClient

from backend.app.main import create_app


def test_group_task_counts_each_person_and_keeps_ordered_open(tmp_path):
    with TestClient(create_app(f"sqlite:///{tmp_path / 'trip.db'}", demo_mode=True)) as client:
        from backend.tests.summer_fixture import add_training
        add_training(client)
        client.headers["Origin"] = "http://testserver"

        def login(role):
            if client.cookies:
                assert client.post("/api/auth/logout").status_code == 204
            response = client.post("/api/auth/demo", json={"account": role})
            client.headers["X-CSRF-Token"] = response.json()["csrf_token"]

        login("organizer")
        path = "/api/trips/demo-login-summer-training/todos"
        version = client.get(path).json()["version"]
        response = client.post(path, json={"version": version, "title": "Подготовить рюкзаки", "everyone": True, "due": "2000-01-01"})
        assert response.status_code == 200, response.text
        todo = client.get(path).json()["items"][0]
        assert todo["total"] == 3 and todo["overdue"]
        endpoint = f"{path}/{todo['id']}/progress"
        for role, status, done in [("organizer", "done", 1), ("food", "done", 2), ("member", "ordered", 2)]:
            login(role)
            version = client.get(path).json()["version"]
            result = client.post(endpoint, json={"version": version, "status": status})
            assert result.status_code == 200, result.text
            assert client.get(path).json()["items"][0]["completed"] == done
        version = client.get(path).json()["version"]
        assert client.post(endpoint, json={"version": version, "status": "done"}).status_code == 200
        item = client.get(path).json()["items"][0]
        assert item["completed"] == item["total"] == 3 and not item["overdue"]
