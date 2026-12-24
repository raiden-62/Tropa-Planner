import secrets
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .access import envelope, membership
from .audit import record_event
from .auth import database, identity, normalize_email, token_hash, utc
from .db import Invitation, InvitationDetails, Membership, TripRecord, User
from .models import Participant, Trip, new_id
from .plan_state import persist_trip, require_active

router = APIRouter(prefix="/api", tags=["Приглашения"])


class InvitationInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    participant_id: str | None = Field(default=None, max_length=80)
    email: str | None = Field(default=None, max_length=254)

    @field_validator("email")
    @classmethod
    def check_address(cls, value):
        return normalize_email(value) if value is not None else None


def invitation_status(invite, details=None):
    status = "revoked" if invite.revoked else "declined" if details and details.declined else "used" if invite.used_by else "active"
    return {"id": invite.id, "participant_id": invite.participant_id, "created_at": utc(invite.created_at),
            "status": status, "email": details.email if details else None}


@router.get("/trips/{trip_id}/invitations")
def list_invitations(trip_id: str, user: User = Depends(identity), db: Session = Depends(database)):
    membership(db, trip_id, user.id, edit=True, group_only=True)
    invites = db.execute(select(Invitation, InvitationDetails)
                         .outerjoin(InvitationDetails, InvitationDetails.invitation_id == Invitation.id)
                         .where(Invitation.trip_id == trip_id).order_by(Invitation.created_at.desc())).all()
    linked = list(db.scalars(select(Membership.participant_id).where(Membership.trip_id == trip_id)))
    return {"invitations": [invitation_status(invite, details) for invite, details in invites], "linked_participant_ids": linked}


@router.post("/trips/{trip_id}/invitations", status_code=201)
def create_invitation(trip_id: str, data: InvitationInput, user: User = Depends(identity), db: Session = Depends(database)):
    membership(db, trip_id, user.id, edit=True, group_only=True)
    trip = Trip.model_validate(db.get(TripRecord, trip_id).payload)
    require_active(trip)
    if data.participant_id:
        if data.participant_id not in {p.id for p in trip.participants}:
            raise HTTPException(422, "Участник не найден")
        if db.scalar(select(Membership).where(Membership.trip_id == trip_id, Membership.participant_id == data.participant_id)):
            raise HTTPException(409, "Этот участник уже связан с аккаунтом")
    token = secrets.token_urlsafe(32)
    invite = Invitation(id=new_id(), trip_id=trip_id, token_hash=token_hash(token), participant_id=data.participant_id, created_at=datetime.now(timezone.utc), revoked=False)
    db.add(invite)
    record_event(db, trip_id, user, "invitation_created", "Создано приглашение в поход")
    details = None
    try:
        if data.email:
            db.flush()
            details = InvitationDetails(invitation_id=invite.id, trip_id=trip_id, email=data.email, active_email=data.email)
            db.add(details)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Для этого адреса уже есть действующее приглашение.")
    # Fragment tokens are not sent as URLs to the web server or in referrers.
    return {**invitation_status(invite, details), "token": token}


@router.delete("/trips/{trip_id}/invitations/{invitation_id}", status_code=204)
def revoke_invitation(trip_id: str, invitation_id: str, user: User = Depends(identity), db: Session = Depends(database)):
    membership(db, trip_id, user.id, edit=True, group_only=True)
    require_active(Trip.model_validate(db.get(TripRecord, trip_id).payload))
    invite = db.get(Invitation, invitation_id)
    if invite is None or invite.trip_id != trip_id:
        raise HTTPException(404, "Приглашение не найдено")
    result = db.execute(update(Invitation).where(Invitation.id == invitation_id, Invitation.used_by.is_(None), Invitation.revoked.is_(False)).values(revoked=True))
    if result.rowcount == 1:
        details = db.get(InvitationDetails, invitation_id)
        if details:
            details.active_email = None
        record_event(db, trip_id, user, "invitation_revoked", "Приглашение в поход отозвано")
    db.commit()


class AcceptInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    token: str = Field(min_length=30, max_length=200)


def find_invitation(db, token, user):
    invite = db.scalar(select(Invitation).where(Invitation.token_hash == token_hash(token)))
    if invite is None or invite.revoked or (invite.used_by and invite.used_by != user.id):
        raise HTTPException(404, "Приглашение недействительно или уже использовано")
    details = db.get(InvitationDetails, invite.id)
    if details and details.email and user.email != details.email:
        raise HTTPException(404, "Приглашение недоступно для этого аккаунта")
    return invite, details


@router.post("/invitations/preview")
def preview_invitation(data: AcceptInput, user: User = Depends(identity), db: Session = Depends(database)):
    invite, details = find_invitation(db, data.token, user)
    record = db.get(TripRecord, invite.trip_id)
    if record is None:
        raise HTTPException(404, "Поход не найден")
    if record.payload.get("status") == "archived" and db.get(Membership, (invite.trip_id, user.id)) is None:
        raise HTTPException(409, "Присоединиться к архивному походу нельзя")
    return {"title": record.payload["title"], "trip_id": invite.trip_id, "already_joined": db.get(Membership, (invite.trip_id, user.id)) is not None,
            "start_date": record.payload["start_date"], "end_date": record.payload["end_date"], "notes": record.payload.get("notes", ""),
            "declined": bool(details and details.declined)}


@router.post("/invitations/decline", status_code=204)
def decline_invitation(data: AcceptInput, user: User = Depends(identity), db: Session = Depends(database)):
    invite, details = find_invitation(db, data.token, user)
    record = db.get(TripRecord, invite.trip_id, with_for_update={"read": True})
    require_active(Trip.model_validate(record.payload))
    if details and details.declined:
        return
    if db.get(Membership, (invite.trip_id, user.id)) is not None:
        raise HTTPException(409, "Вы уже участник этого похода.")
    claimed = db.execute(update(Invitation).where(
        Invitation.id == invite.id, Invitation.used_by.is_(None), Invitation.revoked.is_(False),
    ).values(used_by=user.id))
    if claimed.rowcount != 1:
        raise HTTPException(409, "Приглашение изменилось. Обновите ссылку.")
    if details is None:
        details = InvitationDetails(invitation_id=invite.id, trip_id=invite.trip_id)
        db.add(details)
    details.declined = True
    details.active_email = None
    record_event(db, invite.trip_id, user, "invitation_declined", "Приглашение отклонено")
    db.commit()


@router.post("/invitations/accept")
def accept_invitation(data: AcceptInput, user: User = Depends(identity), db: Session = Depends(database)):
    invite, details = find_invitation(db, data.token, user)
    if details and details.declined:
        raise HTTPException(409, "Приглашение отклонено. Попросите организатора создать новое.")
    existing = db.get(Membership, (invite.trip_id, user.id))
    record = db.get(TripRecord, invite.trip_id)
    if record is None:
        raise HTTPException(404, "Поход не найден")
    if existing:
        # Idempotent for existing members; do not consume another person's invitation.
        return envelope(Trip.model_validate(record.payload), existing, db)
    before = Trip.model_validate(record.payload)
    require_active(before)
    trip = before.model_copy(deep=True)
    if invite.participant_id:
        if invite.participant_id not in {p.id for p in trip.participants}:
            raise HTTPException(409, "Участник удалён из плана. Попросите новую ссылку.")
        if db.scalar(select(Membership).where(Membership.trip_id == trip.id, Membership.participant_id == invite.participant_id)):
            raise HTTPException(409, "Этот участник уже связан с аккаунтом")
        participant_id = invite.participant_id
    else:
        if len(trip.participants) >= 40:
            raise HTTPException(409, "В походе уже 40 участников")
        participant = Participant(name=user.name, load_category=trip.carry_categories[0].id, load_factor=trip.carry_categories[0].factor)
        participant_id = participant.id
        trip.participants.append(participant)
        trip.distribution_hash = None
        for packing in trip.food_packing.values():
            packing.packed = False
    from .account import apply_defaults, seed_kit
    kit = apply_defaults(db, user.id, next(p for p in trip.participants if p.id == participant_id))
    # Lock the trip first, as participant removal does, then claim the invitation.
    persist_trip(db, before, trip, user, "member_joined", "Участник присоединился к походу")
    claimed = db.execute(update(Invitation).where(Invitation.id == invite.id, Invitation.used_by.is_(None), Invitation.revoked.is_(False)).values(used_by=user.id))
    if claimed.rowcount != 1:
        db.rollback()
        raise HTTPException(409, "Приглашение изменилось. Повторите попытку.")
    if details:
        details.active_email = None
    member = Membership(trip_id=trip.id, user_id=user.id, participant_id=participant_id, role="member")
    db.add(member)
    seed_kit(db, trip.id, participant_id, kit)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Участник уже присоединился. Обновите список походов.")
    return envelope(trip, member, db)
