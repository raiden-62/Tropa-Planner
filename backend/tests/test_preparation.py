from copy import deepcopy
from datetime import datetime, timezone

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from backend.app.domain import cargo, distribute
from backend.app.equipment import EquipmentPart, EquipmentSet, FuelPlan, GearDetails, estimate_fuel, get_equipment_report, set_units
from backend.app.food import nutrition_summary, shopping_rows
from backend.app.food_models import PurchaseSettings
from backend.app.main import create_app
from backend.app.models import Gear, Ingredient, Meal, MealSlot, Participant, Trip
from backend.app.workflow import ChangeSuggestion
from backend.tests.helpers import register


def new_trip(**data):
    base = dict(id="test-hike", title="Тестовый поход", start_date="2027-07-01", end_date="2027-07-02",
                overnights=0, participants=[Participant(id="a", name="А", questionnaire_complete=True)])
    base.update(data)
    return Trip(**base)


def client_for(tmp_path):
    return TestClient(create_app(f"sqlite:///{tmp_path / 'test.db'}", seed=False))


def breakfast(**data):
    return Meal(id="meal-a", day=1, kind="Завтрак", title="Каша",
                ingredients=[Ingredient(id="product-a", name="Гречка", grams=80, kcal_per_100=None)], **data)


def test_shopping_reserve_and_unknown_nutrition_exact_acceptance_values():
    people = [Participant(id=f"p{index}", name=f"Участник {index}") for index in range(4)]
    first = breakfast()
    second = first.model_copy(update={"id": "meal-b", "day": 2})
    trip = new_trip(participants=people, meals=[first, second],
                    purchase_settings={"гречка": PurchaseSettings(in_stock_g=0, reserve_percent=10, package_g=500)},
                    food_packing={
                        "food_meal-a:product-a": {"packaging_g": 5},
                        "food_meal-b:product-a": {"packaging_g": 5},
                        "reserve_гречка": {"packaging_g": 10},
                    })
    product = shopping_rows(trip)[0]
    assert (product["grams"], product["reserve_g"], product["required_g"]) == (640, 64, 704)
    assert (product["package_count"], product["surplus_g"]) == (2, 296)
    assert sum(row["weight_g"] for row in cargo(trip)) == 724
    result = nutrition_summary(trip)
    assert result["per_person_day"]["kcal"]["complete"] is False
    assert result["per_person_day"]["kcal"]["unknown_products"] == ["Гречка"]
    trip.meals[1].eater_ids = ["p0", "p1", "p2"]
    assert shopping_rows(trip)[0]["grams"] == 560


def test_daily_attendance_drives_automatic_portions_and_person_day_totals():
    first = breakfast()
    first.ingredients[0].kcal_per_100 = 100
    second = first.model_copy(deep=True, update={"id": "meal-b", "day": 2})
    trip = new_trip(
        participants=[Participant(id="a", name="А"), Participant(id="b", name="Б")],
        food_attendance={1: ["a"], 2: []},
        meals=[first, second],
    )
    assert [row["content_g"] for row in cargo(trip)] == [80, 0]
    assert cargo(trip)[1]["weight_g"] == 0
    totals = nutrition_summary(trip)
    assert totals["person_days"] == 1
    assert totals["per_person_day"]["kcal"]["known"] == 80
    trip.meals[1].ingredients[0].eater_count_override = 2
    assert [row["content_g"] for row in cargo(trip)] == [80, 160]
    assert nutrition_summary(trip)["person_days"] == 1


def test_tent_parts_and_configurable_fuel_do_not_double_count():
    tent = EquipmentSet(id="tent", name="Палатка", category="Лагерь", seats=2,
                        parts=[EquipmentPart(id=str(index), name=name, weight_g=grams, found=True) for index, (name, grams) in enumerate(
                            [("Тент", 1200), ("Внутренняя палатка", 900), ("Дуги", 500)])],
                        required_parts=["Тент", "Внутренняя палатка", "Дуги"])
    stove = Gear(id="stove", name="Горелка", category="Кухня", weight_g=300,
                 equipment=GearDetails(kind="stove", connection="Резьбовой"))
    trip = new_trip(overnights=1, gear=[stove, *set_units(tent, [])], equipment_sets=[tent],
                    fuel_plan=FuelPlan(mode="manual", water_l=10, grams_per_l=10, reserve_factor=1.2,
                                       cylinder_g=100, cylinder_weight_g=150, connection="Резьбовой"))
    assert get_equipment_report(trip)["seats"] == 2
    assert sum(row.weight_g for row in trip.gear if row.equipment.set_id == "tent") == 2600
    fuel = estimate_fuel(trip)
    assert (fuel["required_g"], fuel["full_needed"], fuel["additional_weight_g"]) == (120, 2, 300)
    trip.fuel_plan.connection = "Цанговый"
    assert any(issue["blocking"] for issue in estimate_fuel(trip)["issues"])
    trip.equipment_sets[0].parts[2].found = False
    assert any(issue["code"] == "set_parts_missing" for issue in get_equipment_report(trip)["issues"])


def test_kit_holder_survives_validation_and_partial_stock_is_reported():
    kit = EquipmentSet(id="kit", name="Аптечка", category="Аптечка", carry_mode="whole",
                       parts=[EquipmentPart(name="Пластыри", quantity=2, weight_g=73, availability="partial", assembled=False)])
    gear = set_units(kit, [])
    gear[0].holder = "Участник"
    trip = new_trip(gear=gear, equipment_sets=[kit])
    assert cargo(trip)[0]["weight_g"] == 146
    assert set_units(kit, gear)[0].holder == "Участник"
    codes = {issue["code"] for issue in get_equipment_report(trip)["issues"]}
    assert {"kit_partial", "kit_not_assembled"} <= codes


def test_versioned_proposals_are_distinct_and_apply_explicitly(tmp_path):
    with client_for(tmp_path) as client:
        register(client)
        trip = new_trip()
        original = client.post("/api/trips", json=trip.model_dump(mode="json")).json()["trip"]
        path = f"/api/trips/{trip.id}"
        result = client.post(path + "/proposals", json={"version": 1, "kind": "generation"})
        assert result.status_code == 200, result.text
        choices = result.json()["options"]
        assert len(choices) == 3
        assert len({tuple((meal["title"], meal["day"]) for meal in choice["meals"]) for choice in choices}) == 3
        assert client.get(path).json()["trip"] == original
        applied = client.post(path + f"/proposals/{choices[0]['id']}/apply", json={"version": 1})
        assert applied.status_code == 200, applied.text
        assert applied.json()["trip"]["meals"]
        assert applied.json()["trip"]["version"] == 2
        assert client.post(path + f"/proposals/{choices[1]['id']}/apply", json={"version": 2}).status_code == 409
        preview = client.post(path + "/proposals", json={"version": 2, "kind": "distribution"}).json()["options"][0]
        assert client.get(path).json()["trip"]["assignments"] == {}
        distributed = client.post(path + f"/proposals/{preview['id']}/apply", json={"version": 2})
        assert distributed.status_code == 200, distributed.text
        assert distributed.json()["summary"]["distribution_valid"]


def test_small_catalog_explains_why_only_one_plan_is_available(tmp_path):
    with client_for(tmp_path) as client:
        register(client)
        trip = new_trip(
            recipes=[breakfast(requires_heat=False)], use_builtin_recipes=False,
            skipped_meals=[MealSlot(day=day, kind=kind) for day in (1, 2)
                           for kind in ("Завтрак", "Обед", "Ужин", "Перекус") if (day, kind) != (1, "Завтрак")],
        )
        response = client.post("/api/trips", json=trip.model_dump(mode="json"))
        assert response.status_code == 201
        path = f"/api/trips/{trip.id}"
        options = client.post(path + "/proposals", json={"version": 1, "kind": "generation"}).json()
        assert len(options["options"]) == 1
        assert any("вариантов: 1" in message for message in options["messages"])
        revision = response.json()["trip"]
        revision["participants"][0]["preferences"] = [{"kind": "meal", "name": "Каша", "rating": "allergy"}]
        assert client.put(path, json=revision).status_code == 200
        impossible = client.post(path + "/proposals", json={"version": 2, "kind": "generation"}).json()
        assert impossible["options"] == []
        assert any("нет подходящих блюд" in message for message in impossible["messages"])


def test_readiness_tasks_archive_restore_and_delete(tmp_path):
    with client_for(tmp_path) as owner:
        register(owner)
        meal = breakfast(eater_ids=["a"], requires_heat=False)
        people = [Participant(id="a", name="А", questionnaire_complete=True),
                  Participant(id="b", name="Б", questionnaire_complete=True)]
        trip = new_trip(participants=people, meals=[meal],
                        skipped_meals=[dict(day=d, kind=k) for d in (1, 2)
                                       for k in ("Завтрак", "Обед", "Ужин", "Перекус") if (d,k) != (1,"Завтрак")],
                        purchase_settings={"гречка": PurchaseSettings(in_stock_g=0, buyer_id="b")},
                        food_packing={"food_meal-a:product-a": {"packaging_g": 5, "packer_id": "a"}},
                        equipment_rules={"require_repair": False, "require_first_aid": False},
                        assignments={"food_meal-a:product-a": "b"}, locked_ids=["food_meal-a:product-a"])
        owner.post("/api/trips", json=distribute(trip).model_dump(mode="json"))
        path = f"/api/trips/{trip.id}"
        invite = owner.post(path + "/invitations", json={"participant_id": "b"}).json()
        with TestClient(owner.app) as member:
            register(member, "member@example.test", "Участник")
            joined = member.post("/api/invitations/accept", json={"token": invite["token"]}).json()
            version = joined["trip"]["version"]
            status = lambda stage, expected: owner.post(path + "/status", json={"version": expected, "status": stage})
            assert status("finalized", version).status_code == 409
            assert member.post(path + "/tasks", json={"version": version, "task_id": "portion:food_meal-a:product-a", "done": True}).status_code == 403
            bought = member.post(path + "/tasks", json={"version": version, "task_id": "buy:гречка", "done": True})
            assert bought.status_code == 200, bought.text
            assert bought.json()["trip"]["food_packing"]["food_meal-a:product-a"]["packed"] is False
            data = bought.json()
            for kind in ("portion", "handoff", "pack"):
                response = owner.post(path + "/tasks", json={"version": data["trip"]["version"], "task_id": f"{kind}:food_meal-a:product-a", "done": True})
                assert response.status_code == 200, response.text
                data = response.json()
            finalized = status("finalized", data["trip"]["version"])
            assert finalized.status_code == 200, finalized.text
            ready = status("ready", finalized.json()["trip"]["version"])
            assert ready.json()["trip"]["status"] == "ready"
            edited = {**ready.json()["trip"], "notes": "Изменение"}
            changed = owner.put(path, json=edited).json()["trip"]
            assert changed["status"] == "preparation"
            archived = status("archived", changed["version"]).json()["trip"]
            assert member.get(path).json()["trip"]["status"] == "archived"
            assert owner.put(path, json=archived).status_code == 409
            restored = status("preparation", archived["version"]).json()["trip"]
            assert restored["status"] == "preparation"
            events = owner.get(path + "/history").json()
            assert any(row["actor"] == "Участник" and row["action"] == "task_completed" for row in events)
            assert owner.delete(path, params={"version": restored["version"]}).status_code == 204
            assert member.get(path).status_code == 404


def test_food_edit_permissions_and_stale_suggestion(tmp_path):
    with client_for(tmp_path) as owner:
        register(owner)
        trip = new_trip(participants=[Participant(id="a", name="А"), Participant(id="b", name="Б")], meals=[breakfast()])
        owner.post("/api/trips", json=trip.model_dump(mode="json"))
        path = f"/api/trips/{trip.id}"
        link = owner.post(path + "/invitations", json={"participant_id": "b"}).json()["token"]
        with TestClient(owner.app) as member:
            register(member, "member@example.test")
            first = member.post("/api/invitations/accept", json={"token": link}).json()["trip"]
            edited = deepcopy(first)
            for p in edited["participants"]:
                p.pop("exclusions_hidden", None)
            edited["meals"][0]["title"] = "Новый завтрак"
            assert member.put(path, json=edited).status_code == 403
            data = {"version": first["version"], "section": "food", "item_id": "meal-a", "changes": {"title": "Другое блюдо"}, "reason": "Упростить подготовку"}
            proposal = member.post(path + "/suggestions", json=data).json()
            granted = owner.put(path + "/members/b", json={"version": first["version"], "role": "member", "duties": ["food_lead"]})
            assert granted.status_code == 200, granted.text
            edited = member.get(path).json()["trip"]
            edited["meals"][0]["title"] = "Новый завтрак"
            after = member.put(path, json=edited)
            assert after.status_code == 200, after.text
            assert after.json()["trip"]["meals"][0]["title"] == "Новый завтрак"
            assert owner.get(path + "/suggestions").json()[0]["status"] == "needs_review"
            decision = owner.post(f"{path}/suggestions/{proposal['id']}/decision", json={"version": after.json()["trip"]["version"], "accept": True})
            assert decision.status_code == 409


def test_kit_weight_cannot_be_proposed_or_approved(tmp_path):
    with client_for(tmp_path) as owner:
        register(owner)
        kit = EquipmentSet(id="kit", name="Аптечка", category="Аптечка", carry_mode="whole",
                           parts=[EquipmentPart(name="Чехол", weight_g=100)])
        kit_row, = set_units(kit, [])
        loose_item = Gear(id="bottle", name="Бутылка", weight_g=100)
        trip = new_trip(equipment_sets=[kit], gear=[kit_row, loose_item])
        path = f"/api/trips/{trip.id}"
        created = owner.post("/api/trips", json=trip.model_dump(mode="json"))
        assert created.status_code == 201, created.text
        version = created.json()["trip"]["version"]
        data = {"version": version, "section": "equipment", "item_id": kit_row.id,
                "changes": {"weight_g": 150}, "reason": "Уточнить вес"}
        invalid = owner.post(path + "/suggestions", json=data)
        assert invalid.status_code == 422
        assert invalid.json()["message"] == "Название и вес комплекта меняются в его параметрах."

        with Session(owner.app.state.engine) as db:
            db.add(ChangeSuggestion(id="old-kit-edit", trip_id=trip.id, author="Участник",
                                    section="equipment", item_id=kit_row.id, baseline=kit_row.model_dump(mode="json"),
                                    changes=data["changes"], reason=data["reason"], status="pending",
                                    created_at=datetime.now(timezone.utc)))
            db.commit()
        assert owner.get(path + "/suggestions").json()[0]["status"] == "kit_edit_required"
        decision = path + "/suggestions/old-kit-edit/decision"
        assert owner.post(decision, json={"version": version, "accept": True}).status_code == 422
        assert owner.post(decision, json={"version": version, "accept": False}).status_code == 200

        valid = owner.post(path + "/suggestions", json={**data, "item_id": loose_item.id})
        assert valid.status_code == 201, valid.text
        proposal_id = valid.json()["id"]
        applied = owner.post(f"{path}/suggestions/{proposal_id}/decision", json={"version": version, "accept": True})
        assert applied.status_code == 200, applied.text
        assert {row["name"]: row["weight_g"] for row in applied.json()["trip"]["gear"]} == {"Аптечка": 100, "Бутылка": 150}
