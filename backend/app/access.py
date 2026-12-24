from typing import Literal

from fastapi import HTTPException
from sqlalchemy import JSON, Column, ForeignKey, ForeignKeyConstraint, String, delete, select
from sqlalchemy.orm import Session

from .db import Base, Membership, Outing, TripRecord
from .domain import present
from .equipment import get_equipment_report
from .food import derived_mixtures, meal_issues
from .models import Trip
from .itinerary import itinerary_report
from .workflow_state import readiness

Section = Literal["food", "equipment", "repair", "first_aid", "distribution"]
Duty = Literal["food_lead", "equipment_lead", "repair_lead", "medic", "finance"]
SECTION_NAMES = {
    "food": "питание",
    "equipment": "снаряжение и топливо",
    "repair": "ремнабор",
    "first_aid": "аптечка",
    "distribution": "распределение груза",
}
DUTY_SECTIONS = {
    "food_lead": "food",
    "equipment_lead": "equipment",
    "repair_lead": "repair",
    "medic": "first_aid",
}
SHARED_SECTIONS = set(SECTION_NAMES) - {"distribution"}
PRIVATE_PROFILE_FIELDS = {"exclusions", "preferences", "preference_comment", "food_answers"}


class MemberAccess(Base):
    __tablename__ = "member_access"
    __table_args__ = (ForeignKeyConstraint(["trip_id", "user_id"], ["memberships.trip_id", "memberships.user_id"]),)

    trip_id = Column(String(80), primary_key=True)
    user_id = Column(String(80), primary_key=True)
    duties = Column(JSON, nullable=False, default=list)
    grants = Column(JSON, nullable=False, default=list)


class TripAccess(Base):
    __tablename__ = "trip_access"

    trip_id = Column(String(80), ForeignKey("trips.id"), primary_key=True)
    shared_sections = Column(JSON, nullable=False, default=list)


def permissions_for(db: Session, member: Membership) -> set[str]:
    if member.role == "organizer":
        return set(SECTION_NAMES)
    settings = db.get(MemberAccess, (member.trip_id, member.user_id))
    policy = db.get(TripAccess, member.trip_id)
    sections = set(policy.shared_sections) if policy else set()
    if settings:
        sections.update(settings.grants)
        sections.update(DUTY_SECTIONS[duty] for duty in settings.duties if duty in DUTY_SECTIONS)
        if "equipment_lead" in settings.duties:
            sections.add("distribution")
    return sections


permissions = permissions_for


def require_permission(db: Session, member: Membership, section: Section):
    if section not in permissions_for(db, member):
        raise HTTPException(403, f"Нет права изменять раздел «{SECTION_NAMES[section]}»")


def can_view_other_questionnaires(db: Session, member: Membership) -> bool:
    settings = db.get(MemberAccess, (member.trip_id, member.user_id))
    return member.role == "organizer" or settings is not None and "food_lead" in settings.duties


def preserve_redacted_profiles(member: Membership, before: Trip, submitted: Trip):
    """Restore values that a shared-plan response purposely omitted."""
    participants = {person.id: person for person in before.participants}
    for person in submitted.participants:
        original = participants.get(person.id)
        if original is None or person.id == member.participant_id:
            continue
        for field in PRIVATE_PROFILE_FIELDS | {"questionnaire_complete"}:
            setattr(person, field, getattr(original, field))
        person.profile = original.profile
        person.tickets = original.tickets


def delete_access_data(db: Session, trip_id: str):
    db.execute(delete(MemberAccess).where(MemberAccess.trip_id == trip_id))
    db.execute(delete(TripAccess).where(TripAccess.trip_id == trip_id))


def membership(db: Session, trip_id: str, user_id: str, edit: bool = False, *, group_only: bool = False):
    outing = db.get(Outing, trip_id)
    member = db.get(Membership, (outing.trip_id if outing else trip_id, user_id))
    if member is None or db.get(TripRecord, trip_id) is None:
        raise HTTPException(404, "Поход не найден")
    if outing and group_only:
        raise HTTPException(409, "Управление группой доступно в основном походе.")
    if edit and member.role != "organizer":
        raise HTTPException(403, "Изменять план может только организатор")
    return member


def plan_projection(trip: Trip):
    mixtures = derived_mixtures(trip)
    issues = meal_issues(trip, mixtures)
    result = present(trip, issues, mixtures)
    result["equipment"] = get_equipment_report(trip)
    result["itinerary"] = itinerary_report(trip.itinerary)
    result["mixtures"] = mixtures
    result["readiness"] = readiness(
        trip, items=result["cargo"], procurement=result["procurement"], equipment=result["equipment"], food_issues=issues,
    )
    return result, issues


def envelope(trip: Trip, member: Membership, db: Session, projection=None):
    base, issues = plan_projection(trip) if projection is None else projection
    result = base.copy()
    from .outings import outing_context

    result["outings"] = outing_context(db, member.trip_id)
    result["access"] = {"role": member.role, "participant_id": member.participant_id, "can_edit": member.role == "organizer"}
    assignment = db.get(MemberAccess, (member.trip_id, member.user_id))
    if assignment and assignment.duties:
        result["access"]["duties"] = assignment.duties
    sections = permissions_for(db, member)
    if sections:
        result["access"]["permissions"] = sorted(sections)
    if member.role == "organizer":
        result["access"]["linked_participant_ids"] = list(db.scalars(select(Membership.participant_id).where(Membership.trip_id == member.trip_id)))
        result["access"]["questionnaires_pending"] = [p.id for p in trip.participants if not getattr(p, "questionnaire_complete", False)]
        result["access"]["profiles_pending"] = [p.id for p in trip.participants if not p.profile.ready()]
    can_read = can_view_other_questionnaires(db, member)
    if can_read:
        result["access"]["can_read_food_answers"] = True
    # A saved projection is shared between requests. Redact copies of its rows.
    participants = [person.copy() for person in base["trip"]["participants"]]
    result["trip"] = {**base["trip"], "participants": participants}
    result["trip"].pop("medical_questions", None)
    for person in participants:
        if member.role != "organizer" and person["id"] != member.participant_id:
            person.pop("profile", None)
            person.pop("tickets", None)
        if person["id"] != member.participant_id and not (can_read and person.get("questionnaire_complete")):
            for field in PRIVATE_PROFILE_FIELDS | {"questionnaire_complete"}:
                person.pop(field, None)
            person["exclusions_hidden"] = True
    if not can_read:
        warnings = result["summary"]["warnings"]
        diet_warnings = {issue["message"] for issue in issues if issue["code"] != "meal_heat_conflict"}
        if diet_warnings:
            filtered = [w for w in warnings if w not in diet_warnings]
            filtered.append("Проверьте совместимость меню с пищевыми ограничениями группы.")
            result["summary"] = {**base["summary"], "warnings": filtered}
    return result


def check_linked_participants(db: Session, trip: Trip):
    linked = set(db.scalars(select(Membership.participant_id).where(Membership.trip_id == trip.id)))
    if not linked.issubset({p.id for p in trip.participants}):
        raise HTTPException(409, "Исключите участника через управление доступом, чтобы отозвать его доступ к походу.")
