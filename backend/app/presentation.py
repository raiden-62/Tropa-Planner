"""Fictional group and illustrative route for the presentation demo."""
from datetime import timedelta
from math import asin, cos, radians, sin, sqrt

from .calendar_models import CalendarEvent
from .domain import distribute
from .expenses import ExpenseChange
from .itinerary import Itinerary, MapPoint, RouteTrack, RouteWaypoint, Stage, TrackStageLink
from .models import FoodPreference, Trip
from .profile_models import ParticipantProfile, Ticket, Tickets
from .summer import summer_trip

PRESENTATION_TRIP_ID = "demo-login-meshchera"


def presentation_expenses(trip: Trip) -> list[ExpenseChange]:
    everyone = {person.id: 1 for person in trip.participants}
    rail_group = {person: 1 for person in ("p0", "p1", "p3", "p5", "p6")}
    purchases = [
        (12, "Микроавтобус от Рязани до старта и обратно", 12600, "p0", everyone),
        (5, "Основная закупка продуктов на три дня", 8740, "p1", everyone),
        (4, "Газовые баллоны и зажигалки", 1860, "p4", everyone),
        (3, "Билеты до Рязани для пяти участников", 2400, "p2", rail_group),
        (2, "Пополнение аптечки", 1350, "p3", everyone),
        (1, "Хлебцы, овощи и пакеты для фасовки", 960, "p5", everyone),
        (1, "Питьевая вода для трансфера · сверить чек", 1750, "p6", {}),
    ]
    return [
        ExpenseChange(id=f"{i:032x}", date=trip.start_date - timedelta(days=days), title=title,
                      amount=rubles * 100, payer=payer, shares=shares)
        for i, (days, title, rubles, payer, shares) in enumerate(purchases, start=1)
    ]


PROFILES = [
    ("Алексей", "Воронцов", 1999, "male", 7400, "Руководил двумя трёхдневными походами по Мещёре"),
    ("Мария", "Соколова", 2001, "female", 5800, "Ведёт закупку и фасовку продуктов для клуба"),
    ("Дмитрий", "Лебедев", 1998, "male", 6900, "Три летних похода с ночёвками"),
    ("Анна", "Морозова", 2000, "female", 6100, "Прошла курс первой помощи, четыре похода выходного дня"),
    ("Михаил", "Кузнецов", 1997, "male", 7200, "Отвечал за ремонт и кухонное снаряжение в двух походах"),
    ("София", "Белова", 2002, "female", 5400, "Первый трёхдневный поход, была на двух тренировках"),
    ("Елена", "Орлова", 2000, "female", 6000, "Два похода выходного дня, ведёт фотодневник"),
]

# Each leg starts and ends at a named stop. Intermediate points shape the line.
STOPS = ("Лесной кордон", "Сосновая стоянка", "Поляна у старицы", "Выход к дороге")
LEGS = (
    [(55.092, 40.190), (55.086, 40.212), (55.070, 40.219), (55.060, 40.239),
     (55.041, 40.245), (55.039, 40.268), (55.026, 40.279), (55.018, 40.273)],
    [(55.018, 40.273), (55.005, 40.284), (54.997, 40.317), (54.977, 40.322),
     (54.971, 40.347), (54.950, 40.346), (54.943, 40.370), (54.925, 40.376)],
    [(54.925, 40.376), (54.911, 40.387), (54.906, 40.409), (54.888, 40.418),
     (54.882, 40.440), (54.867, 40.448), (54.861, 40.464)],
)
DAY_PLANS = (
    ("10:15", "17:00", "Сбор у кордона, обед на опушке, установка лагеря к 17:00.",
     "Песчаная колея после поворота на юг."),
    ("09:00", "17:30", "Выход после завтрака, обед без варки, ночёвка на поляне.",
     "После дождя возможны сырые участки низины."),
    ("09:00", "15:30", "Свернуть лагерь, перекусить на просеке, встретить машину у дороги в 16:00.",
     "На выходе короткий участок по грунтовой дороге."),
)


def _distance_km(a: MapPoint, b: MapPoint) -> float:
    lat_a, lat_b = radians(a.lat), radians(b.lat)
    arc = sin((lat_b - lat_a) / 2) ** 2 + cos(lat_a) * cos(lat_b) * sin(radians(b.lng - a.lng) / 2) ** 2
    return 2 * 6371.0088 * asin(sqrt(arc))


def presentation_trip() -> Trip:
    trip = summer_trip()
    trip.id = PRESENTATION_TRIP_ID
    trip.title = "Мещёра · три дня вдоль Пры"
    trip.region = "Рязанская область, Мещёрская низменность"
    trip.notes = ("Учебный план клуба «Север». Семь участников, две ночёвки в палатках. "
                  "Маршрут и расписание составлены для демонстрации.")
    trip.conditions = "Сосновый лес и песчаные просеки, местами сырые низины. Горячие завтраки и ужины."

    for index, (person, profile) in enumerate(zip(trip.participants, PROFILES), start=1):
        first, last, birth_year, gender, weight_g, experience = profile
        person.name = f"{first} {last}"
        person.gender = gender
        person.base_weight_g = weight_g
        person.profile = ParticipantProfile(
            first_name=first, last_name=last, birth_year=birth_year, experience=experience,
            phone=f"+7 000 100-00-{index:02}",
            contacts=[{"name": "Контакт для связи", "phone": f"+7 000 200-00-{index:02}"}],
        )
        person.questionnaire_complete = True
        person.preferences = [FoodPreference(kind="meal", name=trip.meals[index - 1].title, rating="love")]
        person.tickets = Tickets(
            outbound=Ticket(status="bought", note="До Рязани. Далее общий микроавтобус.", carriage="4", seat=str(13 + index)),
            inbound=Ticket(status="planned", note="Вечерний поезд из Рязани после общего трансфера."),
        )

    legs = [[MapPoint(lat=lat, lng=lng) for lat, lng in leg] for leg in LEGS]
    stop_points = [legs[0][0], *(leg[-1] for leg in legs)]
    waypoints = [
        RouteWaypoint(id=f"stop-{i}", name=name, lat=point.lat, lng=point.lng, stage_id=f"leg-{min(i, 2)}")
        for i, (name, point) in enumerate(zip(STOPS, stop_points))
    ]
    stages = []
    for i, (leg, plan) in enumerate(zip(legs, DAY_PLANS)):
        start, end, schedule, obstacles = plan
        day = trip.start_date + timedelta(days=i)
        stages.append(Stage(
            id=f"leg-{i}", title=f"{STOPS[i]} → {STOPS[i + 1]}",
            start_date=day, end_date=day, start_time=start, end_time=end,
            distance_source="track", distance_km=round(sum(_distance_km(a, b) for a, b in zip(leg, leg[1:])), 5),
            track_link=TrackStageLink(branch="main_route", from_id=waypoints[i].id, to_id=waypoints[i + 1].id),
            schedule=schedule, obstacles=obstacles,
        ))
    track_line = [point for leg in legs for point in leg[:-1]] + [legs[-1][-1]]
    trip.itinerary = Itinerary(
        main_route="Лесной кордон, две стоянки и выход к дороге. Трек учебный.",
        simplified_route="При затяжном дожде сократить второй переход и согласовать ранний выезд.",
        stages=stages,
        map_tracks={"main_route": RouteTrack(segments=[track_line], waypoints=waypoints)},
    )
    trip.calendar = [
        CalendarEvent(title="Тренировка и примерка рюкзаков", start_on=trip.start_date - timedelta(days=12),
                      category="recommended", description="Пройти 8 км с неполной загрузкой."),
        CalendarEvent(title="Контрольный сбор и взвешивание", start_on=trip.start_date - timedelta(days=2),
                      category="fixed", description="Сверить вес общего груза и разобрать продукты по пакетам."),
        CalendarEvent(title="Поход по Мещёре", start_on=trip.start_date, end_on=trip.end_date,
                      category="fixed", description="Сбор группы у лесного кордона в 10:00."),
    ]
    for task, status in zip(trip.todos, ("done", "doing", "ordered", "done", "doing", "done", "todo")):
        task.statuses = {task.assignee: status}
    trip.todos[-1].statuses = {person.id: "done" for person in trip.participants[:5]}
    return distribute(Trip.model_validate(trip.model_dump()))
