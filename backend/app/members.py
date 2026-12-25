from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import Field, field_validator
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from .access import PRIVATE_PROFILE_FIELDS, SHARED_SECTIONS, Duty, MemberAccess, Section, TripAccess, envelope, membership, permissions_for
from .auth import database, identity
from .db import Invitation, InvitationDetails, Membership, TripRecord, User
from .domain import cargo
from .models import Model, Participant, Trip
from .plan_state import assert_version, persist_trip, require_active
from .questionnaire import FoodPreference, SurveyAnswer, preference_key, validate_survey_answers
from .profile_models import ParticipantProfile, Tickets


router = APIRouter(prefix="/api/trips/{trip_id}", tags=["Участники"])


class Versioned(Model):
    version: int = Field(ge=1)


class MemberSettings(Versioned):
    role: Literal["organizer", "member"]
    duties: set[Duty] = Field(default_factory=set)
    grants: set[Section] = Field(default_factory=set)


class SharedSettings(Versioned):
    sections: set[Section]

    @field_validator("sections")
    @classmethod
    def limit_shared_actions(cls, sections):
        if not sections.issubset(SHARED_SECTIONS):
            raise ValueError("Управление распределением выдаётся отдельным участникам")
        return sections


class RemoveMember(Versioned):
    unassign: bool = False


class QuestionnaireUpdate(Versioned):
    gender: Literal["male", "female", "unspecified"]
    base_weight_g: int = Field(ge=0, le=100000)
    exclusions: list[Literal["мясо", "рыба", "молоко", "глютен", "орехи"]] = Field(max_length=5)
    preferences: list[FoodPreference] = Field(max_length=100)
    preference_comment: str = Field(max_length=1000)
    food_answers: dict[str, SurveyAnswer] | None = Field(default=None, max_length=300)
    questionnaire_complete: bool

    @field_validator("preferences")
    @classmethod
    def validate_preferences(cls, preferences):
        keys = {(item.kind, preference_key(item.name)) for item in preferences}
        if len(keys) != len(preferences):
            raise ValueError("У продукта или блюда должна быть одна оценка")
        return preferences

    @field_validator("food_answers")
    @classmethod
    def check_answers(cls, value):
        return validate_survey_answers(value) if value is not None else None


class ProfileUpdate(Versioned):
    profile: ParticipantProfile


class TicketUpdate(Versioned):
    tickets: Tickets


def get_trip(db: Session, trip_id: str) -> Trip:
    return Trip.model_validate(db.get(TripRecord, trip_id).payload)


def find_participant(trip: Trip, participant_id: str) -> Participant:
    person = next((p for p in trip.participants if p.id == participant_id), None)
    if person is None:
        raise HTTPException(404, "Участник не найден")
    return person


def find_member(db: Session, trip_id: str, participant_id: str) -> Membership:
    member = db.scalar(select(Membership).where(
        Membership.trip_id == trip_id, Membership.participant_id == participant_id,
    ))
    if member is None:
        raise HTTPException(404, "Участник ещё не связан с аккаунтом")
    return member


def check_other_organizer(db: Session, member: Membership):
    if member.role != "organizer":
        return
    another = db.scalar(select(Membership.user_id).where(
        Membership.trip_id == member.trip_id, Membership.role == "organizer",
        Membership.user_id != member.user_id,
    ).limit(1))
    if another is None:
        raise HTTPException(409, "Сначала назначьте другого организатора похода")


@router.get("/members")
def list_members(trip_id: str, user: User = Depends(identity), db: Session = Depends(database)):
    actor = membership(db, trip_id, user.id, group_only=True)
    organizers_view = actor.role == "organizer"
    member_rows = db.scalars(select(Membership).where(Membership.trip_id == trip_id)).all()
    rules = {row.user_id: row for row in db.scalars(select(MemberAccess).where(MemberAccess.trip_id == trip_id))}
    users = {}
    if organizers_view:
        users = dict(db.execute(select(User.id, User.email).join(Membership, Membership.user_id == User.id)
                                .where(Membership.trip_id == trip_id)).all())
    trip_access = db.get(TripAccess, trip_id)
    rows = []
    for member in member_rows:
        rule = rules.get(member.user_id)
        row = {"participant_id": member.participant_id, "role": member.role, "duties": rule.duties if rule else []}
        if organizers_view:
            row["grants"] = rule.grants if rule else []
            row["email"] = users.get(member.user_id)
            row["permissions"] = sorted(permissions_for(db, member))
        rows.append(row)
    return {"members": rows, "shared_sections": trip_access.shared_sections if trip_access else []}


@router.put("/members/{participant_id}")
def update_member(trip_id: str, participant_id: str, data: MemberSettings, user: User = Depends(identity), db: Session = Depends(database)):
    actor = membership(db, trip_id, user.id, edit=True, group_only=True)
    before = get_trip(db, trip_id)
    require_active(before)
    assert_version(before, data.version)
    participant = find_participant(before, participant_id)
    target = find_member(db, trip_id, participant_id)
    if data.role != target.role:
        check_other_organizer(db, target)
    after = before.model_copy(deep=True)
    # Keep the prototype's public first-duty label in sync without deriving any rights from it.
    duty_labels = {"food_lead": "Завпит", "equipment_lead": "Завснар", "repair_lead": "Реммастер", "medic": "Медик", "finance": "Финансист"}
    label = "Организатор" if data.role == "organizer" else next((duty_labels[duty] for duty in duty_labels if duty in data.duties), "Участник")
    find_participant(after, participant_id).role = label
    persist_trip(db, before, after, user, "member_access", f"Изменены роли и права участника: {participant.name}")
    target.role = data.role
    settings = db.get(MemberAccess, (trip_id, target.user_id))
    if settings is None:
        settings = MemberAccess(trip_id=trip_id, user_id=target.user_id)
        db.add(settings)
    settings.duties, settings.grants = sorted(data.duties), sorted(data.grants)
    db.commit()
    return envelope(after, actor, db)


@router.put("/member-access")
def update_shared_access(trip_id: str, data: SharedSettings, user: User = Depends(identity), db: Session = Depends(database)):
    actor = membership(db, trip_id, user.id, edit=True, group_only=True)
    before = get_trip(db, trip_id)
    require_active(before)
    assert_version(before, data.version)
    after = before.model_copy(deep=True)
    persist_trip(db, before, after, user, "shared_access", "Изменены права группы на редактирование разделов")
    policy = db.get(TripAccess, trip_id)
    if policy is None:
        policy = TripAccess(trip_id=trip_id)
        db.add(policy)
    policy.shared_sections = sorted(data.sections)
    db.commit()
    return envelope(after, actor, db)


def prune_participant(trip: Trip, participant_id: str, unassign: bool):
    trip.food_attendance = {
        day: [person for person in roster if person != participant_id] for day, roster in trip.food_attendance.items()
    }
    carrier = any(person == participant_id for person in trip.assignments.values())
    purchases = [row for row in getattr(trip, "purchase_settings", {}).values() if row.buyer_id == participant_id]
    packing = [row for row in trip.food_packing.values() if getattr(row, "packer_id", None) == participant_id]
    offers = [offer for offer in getattr(trip, "equipment_offers", []) if offer.owner_id == participant_id]
    offer_ids = {offer.id for offer in offers}
    if any(getattr(getattr(item, "equipment", None), "offer_id", None) in offer_ids for item in trip.gear):
        raise HTTPException(409, "Снаряжение участника используется в плане. Сначала замените эти вещи или измените источник.")
    if (carrier or purchases or packing) and not unassign:
        raise HTTPException(409, "У участника есть груз или задачи. Переназначьте их или подтвердите снятие назначений.")
    for row in purchases:
        row.buyer_id = None
    for row in packing:
        row.packer_id = None
    if offers:
        trip.equipment_offers = [offer for offer in trip.equipment_offers if offer.id not in offer_ids]
    trip.participants = [person for person in trip.participants if person.id != participant_id]
    for todo in trip.todos:
        todo.statuses.pop(participant_id, None)
        if todo.assignee == participant_id and not todo.closed:
            todo.assignee = None
    for event in trip.calendar:
        event.responses.pop(participant_id, None)

    # Explicit attendance must stay meaningful after removal. Meals whose final eater left are removed.
    meals = []
    for meal in trip.meals:
        eater_ids = getattr(meal, "eater_ids", None)
        if eater_ids is not None:
            meal.eater_ids = [person for person in eater_ids if person != participant_id]
            if not meal.eater_ids:
                continue
        meals.append(meal)
    trip.meals = meals
    live_cargo = {item["id"] for item in cargo(trip)}
    trip.assignments = {key: person for key, person in trip.assignments.items() if key in live_cargo and person != participant_id}
    trip.locked_ids = [key for key in trip.locked_ids if key in trip.assignments]
    trip.food_packing = {key: row for key, row in trip.food_packing.items() if key in live_cargo}
    trip.distribution_hash = None


@router.post("/members/{participant_id}/remove")
def remove_member(trip_id: str, participant_id: str, data: RemoveMember, user: User = Depends(identity), db: Session = Depends(database)):
    actor = membership(db, trip_id, user.id, group_only=True)
    if participant_id != actor.participant_id and actor.role != "organizer":
        raise HTTPException(403, "Исключать других участников может организатор")
    before = get_trip(db, trip_id)
    require_active(before)
    assert_version(before, data.version)
    participant = find_participant(before, participant_id)
    target = db.scalar(select(Membership).where(
        Membership.trip_id == trip_id, Membership.participant_id == participant_id,
    ))
    if target is not None:
        check_other_organizer(db, target)
    after = before.model_copy(deep=True)
    prune_participant(after, participant_id, data.unassign)
    removed_self = target is not None and target.user_id == user.id
    summary = f"Участник вышел: {participant.name}" if removed_self else f"Участник исключён: {participant.name}"
    persist_trip(db, before, after, user, "member_removed", summary)
    from .outings import outing_records

    for row in outing_records(db, trip_id):
        outing = Trip.model_validate(row.payload)
        if outing.status == "archived" or not any(person.id == participant_id for person in outing.participants):
            continue
        if len(outing.participants) == 1:
            raise HTTPException(409, f"Сначала обновите состав выезда «{outing.title}» или архивируйте его.")
        changed = outing.model_copy(deep=True)
        prune_participant(changed, participant_id, data.unassign)
        persist_trip(db, outing, changed, user, "outing_roster", "Обновлён состав после выбытия участника")
    if target is not None:
        rule = db.get(MemberAccess, (trip_id, target.user_id))
        if rule:
            db.delete(rule)
            db.flush()
        from .personal_kit import KitRecord
        for plan_id in [trip_id, *(r.id for r in outing_records(db, trip_id))]:
            personal = db.get(KitRecord, (plan_id, participant_id))
            if personal:
                db.delete(personal)
        from .medical import MedicalRecord
        medical = db.get(MedicalRecord, (trip_id, participant_id))
        if medical:
            db.delete(medical)
        db.delete(target)
    invitation_ids = select(Invitation.id).where(
        Invitation.trip_id == trip_id, Invitation.participant_id == participant_id,
        Invitation.used_by.is_(None),
    )
    db.execute(update(InvitationDetails).where(InvitationDetails.invitation_id.in_(invitation_ids)).values(active_email=None))
    db.execute(update(Invitation).where(Invitation.id.in_(invitation_ids)).values(revoked=True))
    db.commit()
    if removed_self:
        return Response(status_code=204)
    return envelope(after, actor, db)


@router.put("/members/{participant_id}/questionnaire")
def update_questionnaire(trip_id: str, participant_id: str, data: QuestionnaireUpdate, user: User = Depends(identity), db: Session = Depends(database)):
    actor = membership(db, trip_id, user.id, group_only=True)
    if actor.participant_id != participant_id:
        raise HTTPException(403, "Можно редактировать только свою анкету")
    before = get_trip(db, trip_id)
    require_active(before)
    assert_version(before, data.version)
    after = before.model_copy(deep=True)
    participant = find_participant(after, participant_id)
    updates = data.model_dump(exclude={"version"})
    if data.food_answers is None:
        updates.pop("food_answers")
    original = participant.model_dump()
    if participant.questionnaire_complete and any(
        updates[field] != original[field] for field in PRIVATE_PROFILE_FIELDS & updates.keys()
    ):
        updates["questionnaire_complete"] = False
    revised = Participant.model_validate({**original, **updates})
    after.participants = [revised if p.id == participant_id else p for p in after.participants]
    persist_trip(db, before, after, user, "questionnaire_updated", "Участник обновил свою анкету")
    from .outings import outing_records

    for row in outing_records(db, trip_id):
        outing = Trip.model_validate(row.payload)
        if outing.status == "archived" or not any(person.id == participant_id for person in outing.participants):
            continue
        updated = outing.model_copy(deep=True)
        current = find_participant(updated, participant_id)
        for field in PRIVATE_PROFILE_FIELDS | {"questionnaire_complete"}:
            setattr(current, field, getattr(revised, field))
        persist_trip(db, outing, updated, user, "questionnaire_updated", "Участник обновил свою анкету")
    db.commit()
    return envelope(after, actor, db)


@router.put("/members/{participant_id}/profile")
def update_profile(trip_id: str, participant_id: str, data: ProfileUpdate, user: User = Depends(identity), db: Session = Depends(database)):
    actor = membership(db, trip_id, user.id, group_only=True)
    if actor.participant_id != participant_id:
        raise HTTPException(403, "Можно редактировать только свой профиль.")
    before = get_trip(db, trip_id)
    require_active(before)
    assert_version(before, data.version)
    after = before.model_copy(deep=True)
    person = find_participant(after, participant_id)
    person.profile = data.profile
    full_name = " ".join(part for part in (data.profile.last_name, data.profile.first_name, data.profile.patronymic) if part)
    if full_name:
        person.name = full_name[:80]
    persist_trip(db, before, after, user, "profile_updated", "Участник обновил профиль")
    from .outings import outing_records

    for row in outing_records(db, trip_id):
        outing = Trip.model_validate(row.payload)
        if outing.status == "archived" or not any(p.id == participant_id for p in outing.participants):
            continue
        updated = outing.model_copy(deep=True)
        current = find_participant(updated, participant_id)
        current.profile = person.profile
        current.name = person.name
        persist_trip(db, outing, updated, user, "profile_updated", "Участник обновил профиль")
    db.commit()
    return envelope(after, actor, db)


@router.put("/members/{participant_id}/tickets")
def update_tickets(trip_id: str, participant_id: str, data: TicketUpdate, user: User = Depends(identity), db: Session = Depends(database)):
    actor = membership(db, trip_id, user.id)
    if actor.participant_id != participant_id:
        raise HTTPException(403, "Можно редактировать только свои билеты.")
    before = get_trip(db, trip_id)
    require_active(before)
    assert_version(before, data.version)
    after = before.model_copy(deep=True)
    for ticket in (data.tickets.outbound, data.tickets.inbound):
        if ticket.status == "bought" and not (ticket.carriage and ticket.seat):
            raise HTTPException(422, "Укажите вагон и место для купленного билета.")
        if ticket.status != "bought":
            ticket.carriage = ticket.seat = ""
    find_participant(after, participant_id).tickets = data.tickets
    persist_trip(db, before, after, user, "tickets_updated", "Обновлены билеты выезда")
    db.commit()
    return envelope(after, actor, db)
