from decimal import Decimal

from fastapi.testclient import TestClient

from backend.app.expenses import split_cost
from backend.app.main import create_app


def test_cost_split_conserves_kopecks_and_breaks_ties_by_id():
    assert split_cost(10000, {key: Decimal(1) for key in ["p2", "p1", "p3"]}) == {"p1": 3334, "p2": 3333, "p3": 3333}


def test_batch_keeps_every_row_unchanged_on_conflict_and_replays_acknowledged_edits(tmp_path):
    with TestClient(create_app(f"sqlite:///{tmp_path / 'trip.db'}", demo_mode=True)) as client:
        from backend.tests.summer_fixture import add_training
        add_training(client)
        client.headers["Origin"] = "http://testserver"
        login = client.post("/api/auth/demo", json={"account": "organizer"})
        client.headers["X-CSRF-Token"] = login.json()["csrf_token"]
        path = "/api/trips/demo-login-summer-training/expenses"
        batch = [{"id": key * 32, "version": 0, "title": title, "payer": "p0", "amount": amount, "shares": {"p0": "1", "p1": "1"}}
                 for key, title, amount in [("a", "Масло", 100), ("b", "Рис", 250)]]
        result = client.post(f"{path}/batch", json={"changes": batch})
        assert result.status_code == 200, result.text
        assert result.json()["posted"] == 350
        assert client.post(f"{path}/batch", json={"changes": batch}).json() == result.json()
        changes = [{**batch[0], "version": 1, "amount": 200}, {**batch[1], "version": 0, "amount": 350}]
        assert client.post(f"{path}/batch", json={"changes": changes}).status_code == 409
        assert client.get(path).json() == result.json()
        changes[1]["version"] = 1
        saved = client.post(f"{path}/batch", json={"changes": changes})
        assert saved.status_code == 200, saved.text
        assert saved.json()["posted"] == 550


def test_draft_posted_and_group_totals_are_isolated_by_outing(tmp_path):
    with TestClient(create_app(f"sqlite:///{tmp_path / 'trip.db'}", demo_mode=True)) as client:
        from backend.tests.summer_fixture import add_training
        add_training(client)
        client.headers["Origin"] = "http://testserver"
        response = client.post("/api/auth/demo", json={"account": "organizer"})
        client.headers["X-CSRF-Token"] = response.json()["csrf_token"]
        main = "/api/trips/demo-login-summer/expenses"
        event = "/api/trips/demo-login-summer-training/expenses"
        key = "a" * 32
        url = f"{event}/{key}"
        purchase = {"title": "Продукты", "payer": "p0", "amount": 100000}
        draft = client.put(url, json=purchase)
        assert draft.status_code == 200, draft.text
        assert draft.json()["draft"] == 100000 and not draft.json()["balances"]
        posted = client.put(url, json={**purchase, "version": 1, "shares": {"p0": 1, "p1": 1, "p5": "0.5"}})
        assert posted.status_code == 200, posted.text
        balances = posted.json()["balances"]
        assert [balances[p]["balance"] for p in ("p0", "p1", "p5")] == [60000, -40000, -20000]
        assert client.get(main).json()["posted"] == 0
        assert client.get(main, params={"all_outings": True}).json()["posted"] == 100000
        assert client.put(url, json={**purchase, "version": 1}).status_code == 409
        assert client.delete(f"{url}?version=2").status_code == 204
        assert client.get(main, params={"all_outings": True}).json()["posted"] == 0
