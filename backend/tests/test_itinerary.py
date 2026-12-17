from backend.app.itinerary import Itinerary, RouteAssessment, RouteObstacle, Stage, itinerary_report


def test_itinerary_map_distance_and_transport_totals():
    route = Itinerary(stages=[
        Stage(title="Переход", distance_source="map", map_cm=5.9, ascent_m=145, descent_m=39),
        Stage(title="Переезд", hiking=False, distance_km=10),
        Stage(title="Резервный переход"),
    ])
    report = itinerary_report(route)
    assert report["stages"][0]["equivalent_km"] == 7.65
    assert report["all"]["km"] == 16.2
    assert report["hiking"] == {"km": 6.2, "equivalent_km": 7.65, "ascent_m": 145.0, "descent_m": 39.0, "incomplete": 1}


def test_route_assessment_preserves_the_manual_result_and_methodology():
    route = Itinerary(assessment=RouteAssessment(
        methodology="Учебный пример", category="II", overall_score=12,
        obstacles=[RouteObstacle(name="Переправа", count=2, points_each=3), RouteObstacle(name="Перевал")],
    ))
    report = itinerary_report(route)
    assert report["obstacle_points"] == 6 and report["obstacles_without_points"] == 1
    assert route.assessment.category == "II" and route.assessment.overall_score == 12
