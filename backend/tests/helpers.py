from sqlalchemy.orm import Session
from sqlalchemy import select

from backend.app.db import User
from backend.app.ownership import assign_owner

PASSWORD = "a long test password "


def register(client, email="owner@example.com", name="Организатор"):
    client.headers["Origin"] = "http://testserver"
    response = client.post("/api/auth/register", json={"name": name, "email": email, "password": PASSWORD})
    assert response.status_code == 201, response.text
    client.headers["X-CSRF-Token"] = response.json()["csrf_token"]
    return response.json()["user"]


def claim(client, trip_id, email="owner@example.com", participant_id=None):
    with Session(client.app.state.engine) as db:
        user = db.scalar(select(User).where(User.email == email))
        assign_owner(db, trip_id, user, participant_id)
        db.commit()
