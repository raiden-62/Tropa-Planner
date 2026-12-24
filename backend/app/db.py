"""Persistent identity data; trip payloads retain their existing format."""
from datetime import datetime, timezone

from sqlalchemy import JSON, Boolean, Column, DateTime, ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy.orm import DeclarativeBase, Session


class Base(DeclarativeBase):
    pass


class TripRecord(Base):
    __tablename__ = "trips"
    id = Column(String(80), primary_key=True)
    version = Column(Integer, nullable=False)
    payload = Column(JSON, nullable=False)
    updated_at = Column(DateTime(timezone=True), nullable=False)


class Outing(Base):
    """The root plan is also the main outing and keeps its original ID."""
    __tablename__ = "outings"
    id = Column(String(80), ForeignKey("trips.id"), primary_key=True)
    trip_id = Column(String(80), ForeignKey("trips.id"), nullable=False, index=True)


class MigrationBackup(Base):
    __tablename__ = "trip_migration_backups"
    id = Column(String(200), primary_key=True)
    payload = Column(JSON, nullable=False)


class SchemaMigration(Base):
    __tablename__ = "schema_migrations"
    version = Column(Integer, primary_key=True)
    applied_at = Column(DateTime(timezone=True), nullable=False)


class User(Base):
    __tablename__ = "users"
    id = Column(String(80), primary_key=True)
    name = Column(String(80), nullable=False)
    email = Column(String(254), unique=True, nullable=False)
    password_hash = Column(String(512), nullable=False)


class AuthSession(Base):
    __tablename__ = "auth_sessions"
    token_hash = Column(String(64), primary_key=True)
    user_id = Column(String(80), ForeignKey("users.id"), nullable=False, index=True)
    expires_at = Column(DateTime(timezone=True), nullable=False)


class Membership(Base):
    __tablename__ = "memberships"
    __table_args__ = (UniqueConstraint("trip_id", "participant_id"),)
    trip_id = Column(String(80), ForeignKey("trips.id"), primary_key=True)
    user_id = Column(String(80), ForeignKey("users.id"), primary_key=True)
    participant_id = Column(String(80), nullable=False)
    role = Column(String(20), nullable=False)  # Access role, independent of duty labels.


class Invitation(Base):
    __tablename__ = "invitations"
    id = Column(String(80), primary_key=True)
    trip_id = Column(String(80), ForeignKey("trips.id"), nullable=False, index=True)
    token_hash = Column(String(64), unique=True, nullable=False)
    participant_id = Column(String(80), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False)
    revoked = Column(Boolean, nullable=False, default=False)
    used_by = Column(String(80), ForeignKey("users.id"), nullable=True)


class InvitationDetails(Base):
    __tablename__ = "invitation_details"
    __table_args__ = (UniqueConstraint("trip_id", "active_email"),)
    invitation_id = Column(String(80), ForeignKey("invitations.id"), primary_key=True)
    trip_id = Column(String(80), ForeignKey("trips.id"), nullable=False)
    email = Column(String(254), nullable=True)
    active_email = Column(String(254), nullable=True)
    declined = Column(Boolean, nullable=False, default=False)


class AuthAttempt(Base):
    __tablename__ = "auth_attempts"
    key = Column(String(64), primary_key=True)
    count = Column(Integer, nullable=False)
    started_at = Column(DateTime(timezone=True), nullable=False)


LATEST_SCHEMA = 9


def migrate(engine):
    """Apply additive changes on existing SQLite and PostgreSQL databases."""
    from .access import MemberAccess, TripAccess
    from .audit import AuditEvent
    from .proposals import PlanOption
    from .workflow import ChangeSuggestion
    from .expenses import ExpenseRecord
    from .medical import MedicalRecord
    from .personal_kit import KitRecord

    steps = (
        (1, (TripRecord, MigrationBackup, User, AuthSession, Membership, Invitation, AuthAttempt)),
        (2, (MemberAccess, TripAccess, AuditEvent, PlanOption, ChangeSuggestion)),
        (3, (Outing,)),
        (4, (ExpenseRecord,)),
        (5, (MedicalRecord,)),
        (6, (KitRecord,)),
        (7, (InvitationDetails,)),
        (8, (AccountProfile,)),
        (9, (AccountPack,)),
    )
    with engine.begin() as connection:
        SchemaMigration.__table__.create(connection, checkfirst=True)
        with Session(bind=connection) as db:
            for version, models in steps:
                if db.get(SchemaMigration, version) is None:
                    Base.metadata.create_all(connection, tables=[model.__table__ for model in models])
                    db.add(SchemaMigration(version=version, applied_at=datetime.now(timezone.utc)))
                    db.flush()


class AccountProfile(Base):
    __tablename__ = "account_profiles"
    user_id = Column(String(80), ForeignKey("users.id"), primary_key=True)
    payload = Column(JSON, nullable=False)


class AccountPack(Base):
    __tablename__ = "account_packs"
    user_id = Column(String(80), ForeignKey("users.id"), primary_key=True)
    version = Column(Integer, nullable=False)
    payload = Column(JSON, nullable=False)
