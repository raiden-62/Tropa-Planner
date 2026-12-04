import argparse
import json
import os
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from .db import TripRecord, migrate
from .domain import demo_trip
from .models import Trip


def load_seed(db: Session, source: str | None, *, only_empty: bool) -> int:
    if only_empty and db.scalar(select(TripRecord.id).limit(1)) is not None:
        return 0
    if source:
        payloads = json.loads(Path(source).read_text(encoding="utf-8"))
        if not isinstance(payloads, list) or not payloads:
            raise ValueError("Файл начальных походов должен содержать непустой список")
        trips = [Trip.model_validate(payload) for payload in payloads]
    else:
        trips = [demo_trip()]
    ids = {trip.id for trip in trips}
    if len(ids) != len(trips):
        raise ValueError("В файле начальных походов повторяется идентификатор")
    existing = set(db.scalars(select(TripRecord.id).where(TripRecord.id.in_(ids))))
    for trip in trips:
        if trip.id in existing:
            continue
        trip.version = 1
        db.add(TripRecord(
            id=trip.id, version=1, payload=trip.model_dump(mode="json"), updated_at=datetime.now(timezone.utc),
        ))
    return len(ids - existing)


def main():
    parser = argparse.ArgumentParser(description="Загрузить демонстрационные походы без перезаписи")
    parser.add_argument("--file", default=os.environ.get("INITIAL_TRIPS_FILE"))
    args = parser.parse_args()
    engine = create_engine(os.environ.get("DATABASE_URL", "sqlite:///./tourist.db"))
    try:
        migrate(engine)
        with Session(engine) as db:
            count = load_seed(db, args.file, only_empty=False)
            db.commit()
        print(f"Загружено походов: {count}")
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
