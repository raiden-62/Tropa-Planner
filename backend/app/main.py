import json
import os
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy import create_engine, select, update
from sqlalchemy.orm import Session

from .domain import PlanningError, demo_trip, distribute, generate
from .models import GenerateRequest, Trip
from .db import Base, Membership, MigrationBackup, TripRecord, User, migrate
from .auth import database, identity, router as auth_router
from .access import check_linked_participants, envelope, membership
from .invitations import router as invitations_router


def create_app(database_url: str | None = None, seed: bool = True, initial_trips_file: str | None = None) -> FastAPI:
    url = database_url or os.getenv("DATABASE_URL", "sqlite:///./tourist.db")
    engine = create_engine(url, connect_args={"check_same_thread": False} if url.startswith("sqlite") else {}, pool_pre_ping=True)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        migrate(engine)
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
    app.state.engine = engine
    app.include_router(auth_router)
    app.include_router(invitations_router)

    @app.middleware("http")
    async def private_responses(request, call_next):
        response = await call_next(request)
        if request.url.path.startswith("/api"):
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.get("/api/health/ready", include_in_schema=False)
    def ready():
        with Session(engine) as db:
            db.execute(select(TripRecord.id).limit(1))
        return {"status": "ok"}

    @app.exception_handler(PlanningError)
    async def planning_error(request, exc):
        return JSONResponse(status_code=422, content={"message": str(exc)})

    @app.exception_handler(RequestValidationError)
    async def validation_error(request, exc):
        errors = [{"field": ".".join(map(str, e["loc"][1:])), "message": e["msg"]} for e in exc.errors()]
        return JSONResponse(status_code=422, content={"message": "Проверьте введённые данные", "errors": errors})

    @app.get("/api/trips", tags=["Походы"])
    def list_trips(user: User = Depends(identity), db: Session = Depends(database)):
        records = db.scalars(select(TripRecord).join(Membership, Membership.trip_id == TripRecord.id).where(Membership.user_id == user.id).order_by(TripRecord.updated_at.desc())).all()
        return [{"id": r.id, "title": r.payload["title"], "region": r.payload["region"], "start_date": r.payload["start_date"]} for r in records]

    @app.post("/api/trips", status_code=201, tags=["Походы"])
    def create_trip(trip: Trip, user: User = Depends(identity), db: Session = Depends(database)):
        if db.get(TripRecord, trip.id):
            raise HTTPException(409, "Поход с таким ID уже существует")
        trip.version = 1
        trip.participants[0].name = user.name
        trip.participants[0].role = "Организатор"
        db.add(TripRecord(id=trip.id, version=1, payload=trip.model_dump(mode="json"), updated_at=datetime.now(timezone.utc)))
        db.flush()
        member = Membership(trip_id=trip.id, user_id=user.id, participant_id=trip.participants[0].id, role="organizer")
        db.add(member)
        db.commit()
        return envelope(trip, member, db)

    @app.get("/api/trips/{trip_id}", tags=["Походы"])
    def get_trip(trip_id: str, user: User = Depends(identity), db: Session = Depends(database)):
        member = membership(db, trip_id, user.id)
        record = db.get(TripRecord, trip_id)
        return envelope(Trip.model_validate(record.payload), member, db)

    @app.put("/api/trips/{trip_id}", tags=["Походы"])
    def save_trip(trip_id: str, trip: Trip, user: User = Depends(identity), db: Session = Depends(database)):
        member = membership(db, trip_id, user.id, edit=True)
        if trip.id != trip_id:
            raise HTTPException(422, "ID похода в запросе не совпадает с адресом")
        expected = trip.version
        trip.version += 1
        check_linked_participants(db, trip)
        result = db.execute(update(TripRecord).where(TripRecord.id == trip_id, TripRecord.version == expected).values(version=trip.version, payload=trip.model_dump(mode="json"), updated_at=datetime.now(timezone.utc)))
        if result.rowcount != 1:
            db.rollback()
            if db.get(TripRecord, trip_id) is None:
                raise HTTPException(404, "Поход не найден")
            raise HTTPException(409, "Поход изменён в другой вкладке. Скачайте свой план, затем обновите страницу и повторите правки.")
        db.commit()
        return envelope(trip, member, db)

    @app.post("/api/plan/generate", tags=["Расчёты"])
    def generate_plan(request: GenerateRequest, user: User = Depends(identity), db: Session = Depends(database)):
        member = membership(db, request.trip.id, user.id, edit=True)
        return envelope(generate(request.trip, request.variant), member, db)

    @app.post("/api/plan/distribute", tags=["Расчёты"])
    def distribute_plan(trip: Trip, user: User = Depends(identity), db: Session = Depends(database)):
        member = membership(db, trip.id, user.id, edit=True)
        return envelope(distribute(trip), member, db)

    return app


app = create_app()
