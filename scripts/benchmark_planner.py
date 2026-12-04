"""Exercise the API on a disposable thirty-day, forty-person trip."""
from concurrent.futures import ThreadPoolExecutor
from math import ceil
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter

from fastapi.testclient import TestClient

from backend.app.domain import cargo, food_catalog
from backend.app.main import create_app
from backend.app.models import Gear, Ingredient, Meal, Participant, Trip


def fixture():
    kinds = ("Завтрак", "Обед", "Ужин", "Перекус")
    meals = [
        Meal(id=f"day-{day}-{index}", day=day, kind=kind, title=f"{kind} {day}", ingredients=[
            Ingredient(id=f"part-{portion}", name=f"Продукт {portion}", grams=15, kcal_per_100=350)
            for portion in range(15)
        ])
        for day in range(1, 31) for index, kind in enumerate(kinds)
    ]
    defaults = food_catalog()["recipes"]
    recipes = [
        Meal.model_validate({**defaults[index % len(defaults)], "id": f"recipe-{index}"})
        for index in range(100)
    ]
    return Trip(
        title="Проверка производительности", start_date="2027-07-01", end_date="2027-07-30",
        participants=[Participant(id=f"p{index}", name=f"Участник {index}") for index in range(40)],
        meals=meals, recipes=recipes, use_builtin_recipes=False,
        gear=[Gear(id=f"gear-{index}", name=f"Вещь {index}", weight_g=800 + index) for index in range(200)],
    )


def timed(operation):
    start = perf_counter()
    result = operation()
    if not result.is_success:
        raise RuntimeError(f"HTTP {result.status_code}: {result.text[:250]}")
    return (perf_counter() - start) * 1000


def report(name, samples):
    values = sorted(samples)
    print(f"{name}: n={len(values)}, p95={values[ceil(len(values) * 0.95) - 1]:.0f} ms, max={values[-1]:.0f} ms")


def main():
    trip = fixture()
    assert len(cargo(trip)) == 2000
    with TemporaryDirectory() as temp:
        app = create_app(f"sqlite:///{Path(temp) / 'benchmark.db'}", seed=False)
        with TestClient(app) as client:
            response = client.post("/api/auth/register", headers={"Origin": "http://testserver"}, json={
                "email": "benchmark@example.test", "password": "local benchmark only", "name": "Проверка",
            })
            assert response.status_code == 201
            client.headers["Origin"] = "http://testserver"
            client.headers["X-CSRF-Token"] = response.json()["csrf_token"]
            created = client.post("/api/trips", json=trip.model_dump(mode="json"))
            assert created.status_code == 201
            saved = created.json()["trip"]
            path = f"/api/trips/{trip.id}"

            def preview(kind):
                return client.post(path + "/proposals", json={"version": saved["version"], "kind": kind})

            # Warm the same code paths measured below.
            for _ in range(3):
                timed(lambda: client.get(path))
                timed(lambda: preview("generation"))
                timed(lambda: preview("distribution"))
            with ThreadPoolExecutor(max_workers=10) as pool:
                report("Read, 10 concurrent", list(pool.map(lambda _: timed(lambda: client.get(path)), range(100))))
            savings = []
            for index in range(20):
                saved["notes"] = f"Изменение {index}"
                start = perf_counter()
                response = client.put(path, json=saved)
                assert response.status_code == 200
                savings.append((perf_counter() - start) * 1000)
                saved = response.json()["trip"]
            report("Save", savings)
            report("Compare generated plans", [timed(lambda: preview("generation")) for _ in range(20)])
            report("Distribute", [timed(lambda: preview("distribution")) for _ in range(20)])


if __name__ == "__main__":
    main()
