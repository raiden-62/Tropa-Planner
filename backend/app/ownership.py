"""Local-only assignment of pre-authentication trips. No HTTP claim endpoint."""
import argparse
import os
from datetime import datetime, timezone

from sqlalchemy import create_engine, select, update
from sqlalchemy.orm import Session

from .db import Membership, Outing, TripRecord, User, migrate
from .models import Trip


def assign_owner(db: Session, trip_id: str, user: User, participant_id: str | None = None):
    record = db.get(TripRecord, trip_id)
    if record is None:
        raise ValueError("Поход не найден")
    if db.get(Outing, trip_id):
        raise ValueError("Назначьте владельца основного похода")
    if db.scalar(select(Membership).where(Membership.trip_id == trip_id)):
        raise ValueError("У похода уже есть владелец; доступ не изменён")
    trip = Trip.model_validate(record.payload)
    participant = next((p for p in trip.participants if p.id == participant_id), None) if participant_id else next((p for p in trip.participants if p.role == "Организатор"), trip.participants[0])
    if participant is None:
        raise ValueError("Участник не найден")
    expected = record.version
    result = db.execute(update(TripRecord).where(TripRecord.id == trip_id, TripRecord.version == expected).values(version=expected + 1, payload={**record.payload, "version": expected + 1}, updated_at=datetime.now(timezone.utc)))
    if result.rowcount != 1:
        raise ValueError("Поход изменился. Повторите команду")
    db.add(Membership(trip_id=trip_id, user_id=user.id, participant_id=participant.id, role="organizer"))


def main():
    parser = argparse.ArgumentParser(description="Назначить владельца старых походов зарегистрированному пользователю")
    parser.add_argument("--email", required=True)
    scope = parser.add_mutually_exclusive_group(required=True)
    scope.add_argument("--trip")
    scope.add_argument("--all-unowned", action="store_true")
    parser.add_argument("--participant", help="ID существующего участника (для одного похода)")
    args = parser.parse_args()
    if args.participant and not args.trip:
        parser.error("--participant используется только с --trip")
    engine = create_engine(os.getenv("DATABASE_URL", "sqlite:///./tourist.db"))
    migrate(engine)
    try:
        with Session(engine) as db:
            user = db.scalar(select(User).where(User.email == args.email.strip().lower()))
            if user is None:
                parser.error("Сначала зарегистрируйте аккаунт в приложении")
            ids = [args.trip] if args.trip else list(db.scalars(select(TripRecord.id).where(
                ~select(Membership.trip_id).where(Membership.trip_id == TripRecord.id).exists(),
                ~select(Outing.id).where(Outing.id == TripRecord.id).exists(),
            )))
            for trip_id in ids:
                assign_owner(db, trip_id, user, args.participant)
            db.commit()
            print(f"Назначено походов: {len(ids)}")
    except ValueError as exc:
        parser.exit(1, f"{exc}\n")
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
