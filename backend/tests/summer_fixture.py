from sqlalchemy.orm import Session

from backend.app.models import Trip
from backend.app.outings import store_outing
from backend.app.summer import summer_trip


def add_training(client):
    group = summer_trip()
    trip = Trip(id="demo-login-summer-training", title="Тренировка", start_date="2027-07-01",
                end_date="2027-07-01", participants=[p for p in group.participants if p.id in {"p0", "p1", "p5"}])
    with Session(client.app.state.engine) as db:
        store_outing(db, group.id, trip)
        db.commit()
