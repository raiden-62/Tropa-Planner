import json
import os
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from .domain import PlanningError, demo_trip, distribute, food_catalog, generate
from .models import GenerateRequest, Trip
from .db import Base, Membership, MigrationBackup, TripRecord, User, migrate
from .auth import database, identity, router as auth_router
from .access import check_linked_participants, envelope, membership, require_permission
from .invitations import router as invitations_router
from .members import router as members_router
from .equipment_routes import router as equipment_router
from .audit import record_event
from .plan_permissions import check_plan_edits
from .plan_state import assert_version, persist_trip, require_active
from .proposals import router as proposal_router
from .workflow import router as workflow_router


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
    app.include_router(members_router)
    app.include_router(equipment_router)
    app.include_router(proposal_router)
    app.include_router(workflow_router)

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
        return [{"id": r.id, "title": r.payload["title"], "region": r.payload["region"], "start_date": r.payload["start_date"], "status": r.payload.get("status", "preparation")} for r in records]

    @app.get("/api/food/catalog", tags=["Питание"])
    def get_food_catalog(user: User = Depends(identity)):
        return food_catalog()

    @app.post("/api/trips", status_code=201, tags=["Походы"])
    def create_trip(trip: Trip, user: User = Depends(identity), db: Session = Depends(database)):
        existing = db.get(TripRecord, trip.id)
        if existing:
            owner = db.get(Membership, (trip.id, user.id))
            if owner is not None and owner.role == "organizer":
                return envelope(Trip.model_validate(existing.payload), owner, db)
            raise HTTPException(409, "Поход с таким ID уже существует")
        trip.version = 1
        trip.status = "preparation"
        trip.participants[0].name = user.name
        trip.participants[0].role = "Организатор"
        db.add(TripRecord(id=trip.id, version=1, payload=trip.model_dump(mode="json"), updated_at=datetime.now(timezone.utc)))
        db.flush()
        member = Membership(trip_id=trip.id, user_id=user.id, participant_id=trip.participants[0].id, role="organizer")
        db.add(member)
        record_event(db, trip.id, user, "trip_created", "Создан поход")
        db.commit()
        return envelope(trip, member, db)

    @app.get("/api/trips/{trip_id}", tags=["Походы"])
    def get_trip(trip_id: str, user: User = Depends(identity), db: Session = Depends(database)):
        member = membership(db, trip_id, user.id)
        record = db.get(TripRecord, trip_id)
        return envelope(Trip.model_validate(record.payload), member, db)

    @app.put("/api/trips/{trip_id}", tags=["Походы"])
    def save_trip(trip_id: str, trip: Trip, user: User = Depends(identity), db: Session = Depends(database)):
        member = membership(db, trip_id, user.id)
        if trip.id != trip_id:
            raise HTTPException(422, "ID похода в запросе не совпадает с адресом")
        before = Trip.model_validate(db.get(TripRecord, trip_id).payload)
        require_active(before)
        # An authorized trip version is required even if a stale client lost a linked row.
        if member.role != "organizer":
            check_plan_edits(db, member, before, trip)
        assert_version(before, trip.version)
        check_plan_edits(db, member, before, trip)
        check_linked_participants(db, trip)
        persist_trip(db, before, trip, user, "plan_saved")
        db.commit()
        return envelope(trip, member, db)

    @app.post("/api/plan/generate", tags=["Расчёты"])
    def generate_plan(request: GenerateRequest, user: User = Depends(identity), db: Session = Depends(database)):
        member = membership(db, request.trip.id, user.id, edit=True)
        before = Trip.model_validate(db.get(TripRecord, request.trip.id).payload)
        require_active(before)
        assert_version(before, request.trip.version)
        return envelope(generate(request.trip, request.variant), member, db)

    @app.post("/api/plan/distribute", tags=["Расчёты"])
    def distribute_plan(trip: Trip, user: User = Depends(identity), db: Session = Depends(database)):
        member = membership(db, trip.id, user.id)
        require_permission(db, member, "distribution")
        before = Trip.model_validate(db.get(TripRecord, trip.id).payload)
        require_active(before)
        assert_version(before, trip.version)
        check_plan_edits(db, member, before, trip)
        return envelope(distribute(trip), member, db)

    return app


app = create_app()
