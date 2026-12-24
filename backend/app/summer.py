"""Reusable three-day summer plan. No purchases or packing are confirmed."""
from datetime import timedelta

from .domain import RECIPES, cargo, distribute
from .equipment import EquipmentSet, FuelPlan, estimate_fuel, fuel_units, set_units
from .food import shopping_rows
from .food_models import PurchaseSettings
from .itinerary import Stage
from .models import FoodPacking, Gear, Meal, Participant, Trip
from .todo_models import Todo

ACCOUNTS = {
    "organizer": ("Алексей", "Организатор", "p0", []),
    "food": ("Мария", "Завпит", "p1", ["food_lead"]),
    "finance": ("Дмитрий", "Финансист", "p2", ["finance"]),
    "medic": ("Анна", "Медик", "p3", ["medic"]),
    "repair": ("Михаил", "Реммастер", "p4", ["repair_lead"]),
    "member": ("София", "Участник", "p5", []),
    "member2": ("Елена", "Участник", "p6", []),
}

MENU = [
    ("Овсянка с яблоком и корицей", "Галеты с овощной намазкой", "Орехи, сухофрукты и шоколад", "Гречка с сушёным мясом"),
    ("Гречневая каша с изюмом", "Рисовые хлебцы с хумусом", "Финики и фруктовые пастилки", "Рис с чечевицей и овощами"),
    ("Рисовая каша с курагой", "Галеты с овощной намазкой", "Орехи, сухофрукты и шоколад", "Картофель с сушёными грибами"),
]
CONNECTION = "Резьба EN 417"
EQUIPMENT = [
    ("Лагерь", "Палатка на 4 места с дугами и колышками", 3600, dict(kind="tent", seats=4)),
    ("Лагерь", "Палатка на 3 места с дугами и колышками", 2900, dict(kind="tent", seats=3)),
    ("Лагерь", "Тент с оттяжками", 850, {}),
    ("Кухня", "Газовая горелка со шлангом №1", 310, dict(kind="stove", connection=CONNECTION)),
    ("Кухня", "Газовая горелка со шлангом №2", 310, dict(kind="stove", connection=CONNECTION)),
    ("Кухня", "Котёл с крышкой 5 л", 620, dict(kind="pot", volume_l=5)),
    ("Кухня", "Котёл для чая 3 л", 450, dict(kind="pot", volume_l=3)),
    ("Кухня", "Две зажигалки и спички в гермоупаковке", 65, {}),
    ("Кухня", "Половник, лопатка и прихватки", 190, {}),
    ("Кухня", "Нож и разделочная доска", 210, {}),
    ("Кухня", "Фильтр для воды", 330, {}),
    ("Кухня", "Две складные ёмкости для воды по 5 л", 240, {}),
    ("Кухня", "Губка, мыло и полотенце", 145, {}),
    ("Другое", "Плотные пакеты для мусора", 100, {}),
    ("Другое", "Карта в гермочехле и компас", 150, {}),
    ("Другое", "Внешний аккумулятор и кабели", 460, {}),
    ("Другое", "Сапёрная лопатка для санитарных нужд", 160, {}),
]
KITS = [
    ("Аптечка", 3, [("Гермочехол", 80), ("Перчатки", 40), ("Бинты и стерильные салфетки", 160),
                     ("Пластыри", 70), ("Антисептик", 100), ("Ножницы и пинцет", 60), ("Спасательные одеяла", 120)]),
    ("Ремнабор", 4, [("Чехол", 50), ("Мультитул", 180), ("Армированный скотч", 75), ("Нитки, иглы и булавки", 25),
                      ("Заплаты и клей", 60), ("Шнур и стяжки", 90), ("Втулка для дуг", 25), ("Ремкомплект горелок", 45)]),
]
TASKS = [
    "Уточнить маршрут, стоянки, источники воды, связь и обратный транспорт",
    "Сверить анкеты с меню, сроки и условия хранения продуктов, проверить фасовку",
    "Согласовать бюджет и собрать чеки за общие покупки",
    "Проверить меданкеты и дополнить аптечку под состав группы и маршрут",
    "Проверить дуги, горелки, совместимость баллонов и ремнабор",
    "Проверить обе палатки и тент в сборе",
    "Проверить фильтр, ёмкости для воды и кухонный комплект",
]


def summer_trip(draft: Trip | None = None) -> Trip:
    people = [Participant(id=pid, name=name, role=role) for name, role, pid, _ in ACCOUNTS.values()]
    if draft is None:
        trip = Trip(id="demo-login-summer", title="Летний поход · 3 дня", start_date="2027-07-16",
                    end_date="2027-07-18", participants=people)
    else:
        trip = draft.model_copy(deep=True)
        people[0] = trip.participants[0]
        for i, person in enumerate(people[1:], 1):
            person.id = f"summer_{i}" if people[0].id != f"summer_{i}" else f"guest_{i}"
            person.name = person.role if i < 5 else f"Участник {i - 4}"
        trip.participants = people
    trip.season, trip.overnights, trip.hot_meals = "summer", 2, "breakfast_dinner"
    trip.notes = trip.notes or "Две ночёвки в палатках. Горячие завтраки и ужины, обеды без варки. Вся еда со старта. Перед закупкой уточните ограничения и условия хранения. Массы и расход газа примерные."
    trip.itinerary.stages = [
        Stage(title=title, start_date=trip.start_date + timedelta(days=i), schedule=plan)
        for i, (title, plan) in enumerate([
            ("Старт → первая стоянка", "Сбор группы, проверка груза, переход и установка лагеря"),
            ("Переход ко второй стоянке", "Сбор лагеря, переход с обедом без варки, вторая ночёвка"),
            ("Выход с маршрута", "Снять лагерь, проверить стоянку, выйти к транспорту после ужина"),
        ])
    ]
    trip.kit_requirements = {"required_" + key: title for key, title in [
        ("pack", "Рюкзак"), ("sleep", "Спальник"), ("mat", "Коврик"), ("rain", "Дождевик"),
        ("warm", "Тёплый слой"), ("dry", "Сухая сменная одежда"), ("socks", "Треккинговые носки"), ("cap", "Головной убор"),
        ("boots", "Походная обувь"), ("lamp", "Налобный фонарь"), ("bottle", "Бутылка для воды"),
        ("mug", "Кружка"), ("bowl", "Миска"), ("spoon", "Ложка"), ("hygiene", "Средства гигиены"),
        ("sun", "Защита от солнца и насекомых"), ("docs", "Документы в гермопакете"),
    ]}
    trip.todos = [Todo(title=title, assignee=person.id, due=trip.start_date - timedelta(days=3))
                  for person, title in zip(people, TASKS)]
    trip.todos.append(Todo(title="Заполнить анкеты и взвесить личные вещи", everyone=True, due=trip.start_date - timedelta(days=7)))
    recipes = {row["title"]: row for row in RECIPES}
    trip.meals = [Meal(day=day, **(recipes[name] | {"water_ml": water}))
                  for day, menu in enumerate(MENU, 1) for name, water in zip(menu, [350, 0, 0, 400])]
    trip.gear = [Gear(category=category, name=name, weight_g=grams, equipment=dict(found=False, **spec))
                 for category, name, grams, spec in EQUIPMENT]
    for category, index, parts in KITS:
        group = EquipmentSet(category=category, name=category, carry_mode="whole",
                             parts=[dict(name=name, weight_g=g) for name, g in parts],
                             required_parts=[name for name, _ in parts])
        trip.equipment_sets.append(group)
        unit, = set_units(group, [])
        trip.gear.append(unit)
        key = "gear_" + unit.id
        trip.locked_ids.append(key)
        trip.assignments[key] = people[index].id
    trip.fuel_plan = FuelPlan(mode="menu", drinks_l=10.5, grams_per_l=15, extended_g=60,
                              cylinder_g=230, cylinder_weight_g=380, connection=CONNECTION,
                              source="Оценка на 6 готовок и чай. Уточнить расход на своих горелках.")
    trip.gear.extend(fuel_units(trip.fuel_plan, estimate_fuel(trip, check_applied=False)["full_needed"]))
    for i, row in enumerate(shopping_rows(trip)):
        trip.purchase_settings[row["id"]] = PurchaseSettings(in_stock_g=0, buyer_id=people[(1, 5, 6)[i % 3]].id)
    for row in cargo(trip):
        if row["kind"] == "food":
            trip.food_packing[row["id"]] = FoodPacking(packaging_g=row["packaging_g"], packer_id=people[1].id)
    return distribute(Trip.model_validate(trip.model_dump()))
