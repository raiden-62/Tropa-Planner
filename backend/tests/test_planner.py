from copy import deepcopy
from datetime import datetime, timezone
import json
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from backend.app.domain import PlanningError, cargo, demo_trip, distribute, fingerprint, food_cargo, generate, meal_weight, present
from backend.app.main import MigrationBackup, TripRecord, create_app
from backend.app.models import FoodPacking, Gear, Ingredient, Meal, Participant, Trip
from backend.tests.helpers import claim, register


def small_trip():
    return Trip(title="Тест", start_date="2027-07-01", end_date="2027-07-03", participants=[
        Participant(id="a", name="Первый", gender="male", base_weight_g=5000),
        Participant(id="b", name="Вторая", gender="female", base_weight_g=3000)])


def breakfast():
    return Meal(id="m", day=1, kind="Завтрак", title="Гречка с мясом", ingredients=[
        Ingredient(id="grain", name="Гречка", grams=80, kcal_per_100=340),
        Ingredient(id="meat", name="Мясо", grams=20, kcal_per_100=400, tags=["мясо"])])


def test_legacy_participant_coefficient_is_preserved():
    assert Participant(name="Ж", gender="female").load_factor == .7
    assert Participant(name="Ж", gender="female", load_factor=2).load_factor == .7
    assert Participant(name="М", gender="male", load_factor=.7).load_factor == 1


def test_manual_categories_set_targets_including_unassigned_cargo():
    trip = Trip(
        title="Тест", start_date="2027-07-01", end_date="2027-07-03",
        participants=[Participant(id=key, name=key, gender="female", load_category=category)
                      for key, category in [("a", "standard"), ("b", "light"), ("c", "lighter")]],
        gear=[Gear(id="x", name="Вещь", weight_g=1200), Gear(id="y", name="Вещь", weight_g=1100)],
        assignments={"gear_x": "a"}, locked_ids=["gear_x"],
    )
    report = present(trip)["summary"]
    assert report["targets"] == {"a": 1000, "b": 700, "c": 600}
    assert report["loads"]["a"] == 1200 and report["unassigned_g"] == 1100


def test_food_weight_override_applies_to_one_ingredient_and_shopping():
    trip = small_trip()
    meal = breakfast()
    meal.ingredients[0].weight_override_g = 240
    meal.ingredients[1].eater_count_override = 1
    trip.meals = [meal]
    assert meal_weight(meal, trip) == 260
    report = present(trip)
    assert {row["name"]: row["grams"] for row in report["shopping"]} == {"Гречка": 240, "Мясо": 20}
    assert report["summary"]["food_g"] == 270  # Two packages, 5 g of tare each.


def test_gear_reserve_and_return_do_not_count_the_holder_as_carrier():
    trip = small_trip()
    trip.gear = [
        Gear(id="tent", name="Палатка", weight_g=1700, owner="Клуб", holder="Первый", returned_on="2027-07-04"),
        Gear(id="extra", name="Запасная палатка", weight_g=3500, owner="Клуб", in_reserve=True),
    ]
    trip.assignments = {"gear_tent": "a"}
    assert trip.gear[0].holder == "Клуб"
    assert present(trip)["summary"]["loads"]["a"] == 1700
    assert present(trip)["summary"]["gear_g"] == 1700


def test_gear_correction_updates_load_and_distribution_fingerprint():
    trip = small_trip()
    trip.gear = [Gear(id="tent", name="Палатка", weight_g=2200), Gear(name="Горелка", weight_g=246)]
    trip.assignments = {"gear_tent": "b"}
    original = fingerprint(trip)
    trip.gear[0].weight_factor = 1.15
    report = present(trip)["summary"]
    assert report["gear_g"] == 2776 and report["loads"]["b"] == 2530
    assert report["unassigned_g"] == 246 and fingerprint(trip) != original


def test_two_food_periods_follow_the_same_menu_rows_and_shopping_list():
    trip = Trip(
        title="Тест", start_date="2027-07-01", end_date="2027-07-10",
        participants=[Participant(name=f"Участник {index}") for index in range(7)],
        meals=[Meal(day=day, title="Каша", kind="Завтрак", ingredients=[Ingredient(name="Геркулес", grams=80)])
               for day in (5, 10)],
        food_norms={"Завтрак:геркулес": {"first_g": 60, "second_g": 65}}, food_second_period_day=5,
    )
    assert present(trip)["shopping"][0]["grams"] == 910
    trip.meals[0].day = 4
    assert present(trip)["shopping"][0]["grams"] == 875


def test_weighted_shared_load_and_no_maximum():
    t = small_trip(); t.gear = [Gear(id="x", name="Вещь", weight_g=10000), Gear(id="y", name="Вещь", weight_g=7000)]
    r = present(distribute(t)); assert r["summary"]["loads"] == {"a":10000,"b":7000}
    assert r["summary"]["targets"] == {"a":10000,"b":7000}
    t.gear = [Gear(id="heavy", name="Тяжёлая вещь", weight_g=90000)]
    assert present(distribute(t))["summary"]["distribution_valid"]
    assert "capacity_g" not in t.participants[0].model_dump()


def test_personal_weight_does_not_affect_load_or_validity():
    t = demo_trip(); before = distribute(t)
    t.participants[0].base_weight_g = 99000
    assert fingerprint(t) == fingerprint(before)
    assert distribute(t).assignments == before.assignments
    assert present(t)["summary"]["distribution_valid"]


def test_equal_portions_and_independent_ingredient_carriers():
    t = small_trip(); t.meals = [breakfast()]
    assert meal_weight(t.meals[0],t) == 200
    assert [i["weight_g"] for i in food_cargo(t)] == [165,45]
    t.assignments = {"food_m:grain":"a","food_m:meat":"b"}; t.locked_ids = list(t.assignments)
    assert distribute(t).assignments == t.assignments
    assert "portion_factor" not in t.participants[1].model_dump()


def test_stock_aggregation_schedule_tare_and_lock():
    t = small_trip(); t.meals = [Meal(id=f"m{d}", day=d, kind="Завтрак", title="Каша", ingredients=[
        Ingredient(id="grain",name="Гречка",grams=80,kcal_per_100=340),Ingredient(id="sugar",name="Сахар",grams=15,kcal_per_100=400)]) for d in [1,2,3]]
    stock = [i for i in food_cargo(t) if i["scope"] == "shared"]
    assert len(stock) == 1 and len(food_cargo(t)) == 4
    assert stock[0]["content_g"] == 90 and stock[0]["weight_g"] == 105
    assert [u["grams"] for u in stock[0]["uses"]] == [30,30,30]
    t.food_packing["stock_сахар"] = FoodPacking(packaging_g=30,packed=True)
    assert next(i for i in food_cargo(t) if i["id"]=="stock_сахар")["weight_g"] == 120
    t.assignments={"stock_сахар":"b"};t.locked_ids=["stock_сахар"]
    assert distribute(t).assignments["stock_сахар"]=="b"
    assert present(t)["shopping"] == [{"name":"Гречка","grams":480},{"name":"Сахар","grams":90}]


@pytest.mark.parametrize("name",["Соль","Сахар","Масло растительное","Сухое молоко","Чай","Приправы"])
def test_default_shared_stock(name):
    assert Ingredient(name=name,grams=1,kcal_per_100=0).carry_mode == "shared"


def test_stock_normalisation_and_override():
    t=small_trip();t.meals=[Meal(id=f"m{d}",day=d,kind="Завтрак",title="Чай",ingredients=[Ingredient(id="tea",name=name,grams=2,kcal_per_100=0)]) for d,name in [(1,"Чай"),(2,"чай")]]
    assert len(food_cargo(t)) == 1
    t.meals[1].ingredients[0].carry_mode="meal"
    assert len(food_cargo(t)) == 2


def test_conservation_and_gear_lock():
    t=demo_trip(); key=cargo(t)[0]["id"]; t.locked_ids=[key];t.assignments[key]="p2"
    r=distribute(t)
    assert r.assignments[key]=="p2"
    assert set(r.assignments)=={i["id"] for i in cargo(r)}
    assert sum(present(r)["summary"]["loads"].values()) == sum(i["weight_g"] for i in cargo(r))


@pytest.mark.parametrize("variant",["balanced","light","simple"])
def test_generation_exclusions_and_reproducibility(variant):
    t=small_trip();t.participants[0].exclusions=["мясо","рыба","молоко","глютен","орехи"]
    r=generate(t,variant);assert r.meals and not any(i.tags for m in r.meals for i in m.ingredients)
    assert t.meals==[] and r.model_dump()==generate(t,variant).model_dump()


def test_packing_vs_weight_fingerprint_and_roundtrip():
    t=demo_trip();key=food_cargo(t)[0]["id"];before=fingerprint(t)
    t.food_packing[key]=FoodPacking(packaging_g=5,packed=True)
    assert fingerprint(t)==before
    restored=Trip.model_validate_json(t.model_dump_json())
    assert present(restored)["summary"]["distribution_valid"]
    t.food_packing[key].packaging_g=10
    assert not present(t)["summary"]["distribution_valid"]


def test_empty_calculation_preserves_input():
    t=small_trip();before=t.model_dump()
    with pytest.raises(PlanningError):distribute(t)
    assert t.model_dump()==before


def test_invalid_dates_ids_assignments():
    data=small_trip().model_dump();data["end_date"]="2026-01-01"
    with pytest.raises(ValidationError):Trip.model_validate(data)
    data=small_trip().model_dump();data["participants"].append(deepcopy(data["participants"][0]))
    with pytest.raises(ValidationError):Trip.model_validate(data)
    data=small_trip().model_dump();data["assignments"]={"food_missing:i":"a"}
    with pytest.raises(ValidationError):Trip.model_validate(data)


def legacy_document():
    data=small_trip().model_dump(mode="json");data.pop("schema_version");data["balance_mode"]="total";data.pop("food_packing")
    for p in data["participants"]:p.pop("gender");p["capacity_g"]=20000;p["portion_factor"]=.5
    data["meals"]=[breakfast().model_dump(mode="json")];data["meals"][0].update(packaging_g=15,packed=True)
    for i in data["meals"][0]["ingredients"]:i.pop("id");i.pop("carry_mode")
    data["gear"]=[Gear(id="tent",name="Тент",weight_g=1000).model_dump()]
    data["assignments"]={"gear_tent":"a","meal_m":"b"};data["locked_ids"]=["gear_tent","meal_m"]
    return data


def test_legacy_migration_preserves_data_and_gear_locks():
    old=legacy_document();t=Trip.model_validate(old)
    assert t.schema_version==2 and t.assignments=={"gear_tent":"a"} and t.locked_ids==["gear_tent"]
    assert t.participants[0].gender=="unspecified" and len(food_cargo(t))==2
    assert t.distribution_hash is None and "capacity_g" in old["participants"][0]


def test_api_conflicts_persistence_migration_and_backup(tmp_path):
    url=f"sqlite:///{tmp_path/'test.db'}"
    with TestClient(create_app(url,seed=False)) as c:
        register(c)
        response=c.post("/api/trips",json=small_trip().model_dump(mode="json"));assert response.status_code==201
        saved=response.json()["trip"];saved["title"]="Новое название"
        assert c.put(f'/api/trips/{saved["id"]}',json=saved).json()["trip"]["version"]==2
        assert c.put(f'/api/trips/{saved["id"]}',json=saved).status_code==409
        assert c.get("/api/trips/missing").status_code==404
        assert c.post("/api/plan/generate",json={"trip":saved,"variant":"balanced"}).status_code==409
        current = c.get(f'/api/trips/{saved["id"]}').json()["trip"]
        assert c.post("/api/plan/generate",json={"trip":current,"variant":"balanced"}).status_code==200
    engine=create_engine(url);legacy=legacy_document();legacy["id"]="legacy"
    with Session(engine) as db:db.add(TripRecord(id="legacy",version=4,payload=legacy,updated_at=datetime.now(timezone.utc)));db.commit()
    with TestClient(create_app(url,seed=False)) as c:
        response = c.post("/api/auth/login", headers={"Origin": "http://testserver"}, json={"email": "owner@example.com", "password": "a long test password "})
        assert response.status_code == 200
        claim(c, "legacy")
        t=c.get("/api/trips/legacy").json()["trip"]
        assert t["version"]==6 and t["schema_version"]==2 and t["assignments"]=={"gear_tent":"a"}
        paths=c.get("/api/openapi.json").json()["paths"]
        original_paths = ["/api/trips", "/api/trips/{trip_id}", "/api/plan/generate", "/api/plan/distribute"]
        assert sum(len([k for k in paths[path] if k in {"get","post","put"}]) for path in original_paths)==6
    with Session(engine) as db:assert db.scalar(select(MigrationBackup)).payload==legacy
    engine.dispose()


def test_initial_snapshot_loads_once_and_preserves_edits(tmp_path):
    source = tmp_path / "initial.json"
    trip = small_trip()
    trip.id = "shared-hike"
    source.write_text(json.dumps([trip.model_dump(mode="json")], ensure_ascii=False), encoding="utf-8")
    url = f"sqlite:///{tmp_path/'shared.db'}"
    with TestClient(create_app(url, initial_trips_file=str(source))) as client:
        register(client)
        claim(client, trip.id)
        assert [t["id"] for t in client.get("/api/trips").json()] == [trip.id]
        saved = client.get(f"/api/trips/{trip.id}").json()["trip"]
        saved["title"] = "Изменено другом"
        assert client.put(f"/api/trips/{trip.id}", json=saved).status_code == 200
    # A restart must not depend on the snapshot or overwrite the edited trip.
    source.write_text("invalid JSON", encoding="utf-8")
    with TestClient(create_app(url, initial_trips_file=str(source))) as client:
        response = client.post("/api/auth/login", headers={"Origin": "http://testserver"}, json={"email": "owner@example.com", "password": "a long test password "})
        assert response.status_code == 200
        assert client.get(f"/api/trips/{trip.id}").json()["trip"]["title"] == "Изменено другом"


def test_invalid_snapshot_does_not_partially_seed(tmp_path):
    source = tmp_path / "initial.json"
    source.write_text(json.dumps([small_trip().model_dump(mode="json"), {"title": "Неполный"}]), encoding="utf-8")
    url = f"sqlite:///{tmp_path/'invalid.db'}"
    with pytest.raises(ValidationError):
        with TestClient(create_app(url, initial_trips_file=str(source))):
            pass
    with TestClient(create_app(url, seed=False)) as client:
        register(client)
        assert client.get("/api/trips").json() == []
