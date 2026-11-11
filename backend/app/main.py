import json
import os
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy import JSON, Column, DateTime, Integer, String, create_engine, select, update
from sqlalchemy.orm import DeclarativeBase, Session

from .domain import PlanningError, demo_trip, distribute, generate, present
from .models import GenerateRequest, Trip


class Base(DeclarativeBase):
    pass


class TripRecord(Base):
    __tablename__ = "trips"
    id = Column(String(80), primary_key=True)
    version = Column(Integer, nullable=False)
    payload = Column(JSON, nullable=False)
    updated_at = Column(DateTime(timezone=True), nullable=False)


class MigrationBackup(Base):
    __tablename__ = "trip_migration_backups"
    id = Column(String(200), primary_key=True)
    payload = Column(JSON, nullable=False)


def create_app(database_url: str | None = None, seed: bool = True, initial_trips_file: str | None = None) -> FastAPI:
    url = database_url or os.getenv("DATABASE_URL", "sqlite:///./tourist.db")
    engine = create_engine(url, connect_args={"check_same_thread": False} if url.startswith("sqlite") else {}, pool_pre_ping=True)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        Base.metadata.create_all(engine)
        with Session(engine) as db:
            for record in db.scalars(select(TripRecord)).all():
                if record.payload.get("schema_version") != 2:
                    db.add(MigrationBackup(id=f"{record.id}:{record.version}:v2", payload=record.payload))
                    upgraded = Trip.model_validate(record.payload)
                    upgraded.version = record.version + 1
                    record.version = upgraded.version
                    record.payload = upgraded.model_dump(mode="json")
                    record.updated_at = datetime.now(timezone.utc)
            db.commit()
        if seed:
            with Session(engine) as db:
                if db.scalar(select(TripRecord.id).limit(1)) is None:
                    source = initial_trips_file or os.getenv("INITIAL_TRIPS_FILE")
                    if source:
                        payloads = json.loads(Path(source).read_text(encoding="utf-8"))
                        if not isinstance(payloads, list) or not payloads:
                            raise ValueError("Файл начальных походов должен содержать непустой список")
                        trips = [Trip.model_validate(payload) for payload in payloads]
                    else:
                        trips = [demo_trip()]
                    for trip in trips:
                        trip.version = 1
                        db.add(TripRecord(id=trip.id, version=1, payload=trip.model_dump(mode="json"), updated_at=datetime.now(timezone.utc)))
                    db.commit()
        yield
        engine.dispose()

    app = FastAPI(title="Тропа · API прототипа", version="0.2.0", lifespan=lifespan, docs_url="/api/docs", openapi_url="/api/openapi.json", redoc_url=None, swagger_ui_oauth2_redirect_url=None)

    @app.exception_handler(PlanningError)
    async def planning_error(request, exc):
        return JSONResponse(status_code=422, content={"message": str(exc)})

    @app.exception_handler(RequestValidationError)
    async def validation_error(request, exc):
        errors = [{"field": ".".join(map(str, e["loc"][1:])), "message": e["msg"]} for e in exc.errors()]
        return JSONResponse(status_code=422, content={"message": "Проверьте введённые данные", "errors": errors})

    @app.get("/api/trips", tags=["Походы"])
    def list_trips():
        with Session(engine) as db:
            records = db.scalars(select(TripRecord).order_by(TripRecord.updated_at.desc())).all()
            return [{"id": r.id, "title": r.payload["title"], "region": r.payload["region"], "start_date": r.payload["start_date"]} for r in records]

    @app.post("/api/trips", status_code=201, tags=["Походы"])
    def create_trip(trip: Trip):
        with Session(engine) as db:
            if db.get(TripRecord, trip.id):
                raise HTTPException(409, "Поход с таким ID уже существует")
            trip.version = 1
            db.add(TripRecord(id=trip.id, version=1, payload=trip.model_dump(mode="json"), updated_at=datetime.now(timezone.utc)))
            db.commit()
        return present(trip)

    @app.get("/api/trips/{trip_id}", tags=["Походы"])
    def get_trip(trip_id: str):
        with Session(engine) as db:
            record = db.get(TripRecord, trip_id)
            if record is None:
                raise HTTPException(404, "Поход не найден")
            return present(Trip.model_validate(record.payload))

    @app.put("/api/trips/{trip_id}", tags=["Походы"])
    def save_trip(trip_id: str, trip: Trip):
        if trip.id != trip_id:
            raise HTTPException(422, "ID похода в запросе не совпадает с адресом")
        expected = trip.version
        trip.version += 1
        with Session(engine) as db:
            result = db.execute(update(TripRecord).where(TripRecord.id == trip_id, TripRecord.version == expected).values(version=trip.version, payload=trip.model_dump(mode="json"), updated_at=datetime.now(timezone.utc)))
            if result.rowcount != 1:
                db.rollback()
                if db.get(TripRecord, trip_id) is None:
                    raise HTTPException(404, "Поход не найден")
                raise HTTPException(409, "Поход изменён в другой вкладке. Скачайте свой план, затем обновите страницу и повторите правки.")
            db.commit()
        return present(trip)

    @app.post("/api/plan/generate", tags=["Расчёты"])
    def generate_plan(request: GenerateRequest):
        return present(generate(request.trip, request.variant))

    @app.post("/api/plan/distribute", tags=["Расчёты"])
    def distribute_plan(trip: Trip):
        return present(distribute(trip))

    return app


app = create_app()
