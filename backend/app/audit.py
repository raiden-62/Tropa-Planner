from datetime import datetime, timezone

from sqlalchemy import Column, DateTime, ForeignKey, String

from .db import Base, User
from .models import new_id


class AuditEvent(Base):
    __tablename__ = "audit_events"
    id = Column(String(80), primary_key=True)
    trip_id = Column(String(80), ForeignKey("trips.id"), nullable=False, index=True)
    actor = Column(String(80), nullable=False)
    action = Column(String(60), nullable=False)
    summary = Column(String(300), nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False)


def record_event(db, trip_id: str, user: User, action: str, summary: str) -> None:
    db.add(AuditEvent(
        id=new_id(), trip_id=trip_id, actor=user.name, action=action,
        summary=summary, created_at=datetime.now(timezone.utc),
    ))
