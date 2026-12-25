import os
from collections import OrderedDict
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from threading import Lock

from fastapi import Depends, FastAPI, HTTPException
from fastapi.responses import JSONResponse
from sqlalchemy import create_engine, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .account import router as account_router, apply_defaults, seed_kit
from .domain import distribute, food_catalog, generate
from .models import GenerateRequest, Trip
from .db import LATEST_SCHEMA, Membership, MigrationBackup, Outing, SchemaMigration, TripRecord, User, migrate
from .auth import database, identity, router as auth_router
from .profile_models import ParticipantProfile
from .access import check_linked_participants, envelope, membership, permissions_for, plan_projection, preserve_redacted_profiles, require_permission
from .invitations import router as invitations_router
from .members import router as members_router
from .equipment_routes import router as equipment_router
from .audit import record_event
from .plan_permissions import check_plan_edits
from .plan_state import assert_version, persist_trip, require_active
from .proposals import router as proposal_router
from .workflow import router as workflow_router
from .http_errors import configure_http
from .seed import load_seed
from .demo import router as demo_router, seed_demo
from .outings import router as outing_router
from .expenses import router as expense_router
from .medical import router as medical_router
from .todos import router as todo_router
from .personal_kit import router as personal_kit_router
from .templates import TemplateInput, build_template
from .calendar import router as calendar_router
from .food_splits import router as food_split_router
from .questionnaire import food_survey


def create_app(database_url: str | None = None, seed: bool = True, initial_trips_file: str | None = None, *, demo_mode: bool | None = None) -> FastAPI:
    if demo_mode is None:
        demo_mode = os.getenv("TROPA_DEMO_MODE") == "1"
    if demo_mode:
        url = database_url or "sqlite:///./demo-data/sandbox.db"
        if database_url is None:
            from pathlib import Path
            Path("demo-data").mkdir(exist_ok=True)
    else:
        url = database_url or os.getenv("DATABASE_URL", "sqlite:///./tourist.db")
    engine = create_engine(url, connect_args={"check_same_thread": False} if url.startswith("sqlite") else {}, pool_pre_ping=True)
    projections = OrderedDict()
    projection_lock = Lock()

    def saved_projection(record):
        key = (record.id, record.version, record.updated_at)
        with projection_lock:
            if key in projections:
                projections.move_to_end(key)
                return projections[key]
        trip = Trip.model_validate(record.payload)
        snapshot = (trip, plan_projection(trip))
        with projection_lock:
            projections[key] = snapshot
            while len(projections) > 16:
                projections.popitem(last=False)
        return snapshot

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
        if demo_mode:
            with Session(engine) as db:
                seed_demo(db)
                db.commit()
        elif seed:
            with Session(engine) as db:
                load_seed(db, initial_trips_file or os.getenv("INITIAL_TRIPS_FILE"), only_empty=True)
                db.commit()
        yield
        engine.dispose()

    app = FastAPI(title="Тропа · API прототипа", version="0.2.0", lifespan=lifespan, docs_url="/api/docs", openapi_url="/api/openapi.json", redoc_url=None, swagger_ui_oauth2_redirect_url=None)
    app.state.engine = engine
    app.state.demo_mode = demo_mode
    app.state.medical_enabled = True
    app.include_router(account_router)
    app.include_router(auth_router)
    app.include_router(demo_router)
    app.include_router(invitations_router)
    app.include_router(members_router)
    app.include_router(equipment_router)
    app.include_router(proposal_router)
    app.include_router(workflow_router)
    app.include_router(outing_router)
    app.include_router(expense_router)
    app.include_router(medical_router)
    app.include_router(todo_router)
    app.include_router(personal_kit_router)
    app.include_router(calendar_router)
    app.include_router(food_split_router)
    configure_http(app)

    @app.get("/api/health/live", include_in_schema=False)
    def live():
        return {"status": "ok"}

    @app.get("/api/health/ready", include_in_schema=False)
    def ready():
        with Session(engine) as db:
            if db.get(SchemaMigration, LATEST_SCHEMA) is None:
                raise HTTPException(503, "База данных ещё обновляется")
        return {"status": "ok"}

    @app.get("/api/trips", tags=["Походы"])
    def list_trips(user: User = Depends(identity), db: Session = Depends(database)):
        records = db.scalars(select(TripRecord).join(Membership, Membership.trip_id == TripRecord.id).where(Membership.user_id == user.id).order_by(TripRecord.updated_at.desc())).all()
        return [{"id": r.id, "title": r.payload["title"], "region": r.payload["region"], "start_date": r.payload["start_date"], "status": r.payload.get("status", "preparation")} for r in records]

    @app.get("/api/food/catalog", tags=["Питание"])
    def get_food_catalog(user: User = Depends(identity)):
        return food_catalog()

    @app.get("/api/food/survey", tags=["Питание"])
    def get_food_survey(user: User = Depends(identity)):
        return food_survey()

    def save_new_trip(trip: Trip, user: User, db: Session, starter=False):
        def existing_response():
            saved = db.get(TripRecord, trip.id)
            owner = db.get(Membership, (trip.id, user.id))
            if saved is not None and owner is not None and owner.role == "organizer":
                return envelope(Trip.model_validate(saved.payload), owner, db)
            raise HTTPException(409, "Поход с таким ID уже существует")

        if db.get(TripRecord, trip.id):
            return existing_response()
        trip.version = 1
        trip.status = "preparation"
        kit = apply_defaults(db, user.id, trip.participants[0])
        if starter and trip.days == 3 and len(trip.participants) == 1 and trip.season == "summer":
            from .summer import summer_trip
            trip = summer_trip(trip)
        elif starter:
            trip = generate(trip, "balanced")
        trip.participants[0].name = user.name
        trip.participants[0].role = "Организатор"
        db.add(TripRecord(id=trip.id, version=1, payload=trip.model_dump(mode="json"), updated_at=datetime.now(timezone.utc)))
        try:
            db.flush()
            seed_kit(db, trip.id, trip.participants[0].id, kit)
            member = Membership(trip_id=trip.id, user_id=user.id, participant_id=trip.participants[0].id, role="organizer")
            db.add(member)
            record_event(db, trip.id, user, "trip_created", "Создан поход")
            db.commit()
        except IntegrityError:
            db.rollback()
            return existing_response()
        return envelope(trip, member, db)

    @app.post("/api/trips", status_code=201, tags=["Походы"])
    def create_trip(trip: Trip, starter: bool = False, user: User = Depends(identity), db: Session = Depends(database)):
        return save_new_trip(trip, user, db, starter)

    @app.post("/api/trips/{source_id}/copy", status_code=201, tags=["Походы"])
    def copy_trip(source_id: str, data: TemplateInput, user: User = Depends(identity), db: Session = Depends(database)):
        membership(db, source_id, user.id, edit=True)
        if source_id == data.id:
            raise HTTPException(422, "Выберите новый ID похода.")
        source = Trip.model_validate(db.get(TripRecord, source_id).payload)
        return save_new_trip(build_template(source, data, user.name), user, db)

    @app.get("/api/profile")
    def profile(user: User = Depends(identity), db: Session = Depends(database)):
        from .db import AccountProfile
        row = db.get(AccountProfile, user.id)
        return row.payload if row else {}

    @app.put("/api/profile")
    def save_profile(data: ParticipantProfile, user: User = Depends(identity), db: Session = Depends(database)):
        from .db import AccountProfile
        db.merge(AccountProfile(user_id=user.id, payload=data.model_dump(mode="json")))
        db.commit()
        return data

    @app.get("/api/trips/{trip_id}", tags=["Походы"])
    def get_trip(trip_id: str, user: User = Depends(identity), db: Session = Depends(database)):
        member = membership(db, trip_id, user.id)
        record = db.get(TripRecord, trip_id)
        trip, projection = saved_projection(record)
        return JSONResponse(envelope(trip, member, db, projection))

    @app.put("/api/trips/{trip_id}", tags=["Походы"])
    def save_trip(trip_id: str, trip: Trip, user: User = Depends(identity), db: Session = Depends(database)):
        member = membership(db, trip_id, user.id)
        if trip.id != trip_id:
            raise HTTPException(422, "ID похода в запросе не совпадает с адресом")
        before = Trip.model_validate(db.get(TripRecord, trip_id).payload)
        require_active(before)
        if db.get(Outing, trip_id) and before.participants != trip.participants:
            # Redacted responses omit fields from other participants.
            preserve_redacted_profiles(member, before, trip)
            fields = {"load_factor", "load_category"}
            if [person.model_dump(exclude=fields) for person in before.participants] != [
                person.model_dump(exclude=fields) for person in trip.participants
            ]:
                raise HTTPException(422, "Состав выезда меняется через настройки выезда.")
        if not permissions_for(db, member) and before.equipment_offers == trip.equipment_offers:
            raise HTTPException(403, "Ваша роль не позволяет изменить этот раздел плана.")
        assert_version(before, trip.version)
        if trip.days < before.days and not {meal.id for meal in before.meals if meal.day > trip.days}.issubset(
            {meal.id for meal in trip.meal_reserve.meals}
        ):
            raise HTTPException(422, "Перенесите блюда исключённых дней в резерв перед сокращением похода.")
        check_plan_edits(db, member, before, trip)
        check_linked_participants(db, trip)
        if {person.id for person in before.participants} - {person.id for person in trip.participants}:
            raise HTTPException(409, "Удаляйте участников через управление доступом, чтобы проверить связанные назначения.")
        persist_trip(db, before, trip, user, "plan_saved")
        db.commit()
        return JSONResponse(envelope(trip, member, db))

    @app.post("/api/plan/generate", tags=["Расчёты"])
    def generate_plan(request: GenerateRequest, user: User = Depends(identity), db: Session = Depends(database)):
        member = membership(db, request.trip.id, user.id, edit=True)
        before = Trip.model_validate(db.get(TripRecord, request.trip.id).payload)
        require_active(before)
        assert_version(before, request.trip.version)
        preserve_redacted_profiles(member, before, request.trip)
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
