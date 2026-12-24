"""Personal defaults are private. Joining copies a snapshot, never a live reference."""
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import Field, field_validator
from sqlalchemy import update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .auth import database, identity
from .db import AccountPack, AccountProfile, User
from .medical import QUESTIONS
from .models import Model, Participant
from .personal_kit import KitInput, KitRecord, starter_kit
from .profile_models import ParticipantProfile
from .questionnaire import SurveyAnswer, validate_survey_answers
from .questionnaire import FoodPreference

router = APIRouter(prefix="/api/account", tags=["Личный профиль"])


class Defaults(Model):
    version: int = Field(default=0, ge=0)
    profile: ParticipantProfile = Field(default_factory=ParticipantProfile)
    gender: Literal["male", "female", "unspecified"] = "unspecified"
    base_weight_g: int = Field(default=6000, ge=0, le=100000)
    kit: KitInput = Field(default_factory=starter_kit)
    food_answers: dict[str, SurveyAnswer] = Field(default_factory=dict, max_length=300)
    preferences: list[FoodPreference] = Field(default_factory=list, max_length=100)
    preference_comment: str = Field(default="", max_length=1000)
    exclusions: list[Literal["мясо", "рыба", "молоко", "глютен", "орехи"]] = Field(default_factory=list, max_length=5)
    medical: dict[str, Annotated[str, Field(max_length=4000)]] = Field(default_factory=dict, max_length=60)

    @field_validator("medical")
    @classmethod
    def known_questions(cls, answers):
        if not answers.keys() <= QUESTIONS.keys():
            raise ValueError("Сохраняйте только стандартные вопросы в личном профиле.")
        return answers

    @field_validator("kit")
    @classmethod
    def own_items(cls, kit):
        if len(kit.items) > 120:
            raise ValueError("Можно сохранить до 120 личных вещей.")
        if any(item.id.startswith("required_") for item in kit.items):
            raise ValueError("Обязательные вещи задаются в походе.")
        return kit

    @field_validator("food_answers")
    @classmethod
    def check_answers(cls, value):
        return validate_survey_answers(value)

    @field_validator("preferences")
    @classmethod
    def check_ratings(cls, value):
        Participant(name="Проверка", preferences=value)
        return value


def load(db, user_id):
    contact = db.get(AccountProfile, user_id)
    pack = db.get(AccountPack, user_id)
    return Defaults(profile=contact.payload if contact else {}, version=pack.version if pack else 0,
                    **(pack.payload if pack else {}))


@router.get("")
def account(response: Response, user: User = Depends(identity), db: Session = Depends(database)):
    response.headers["Cache-Control"] = "no-store"
    return {"details": load(db, user.id), "questions": QUESTIONS}


@router.put("")
def save(data: Defaults, user: User = Depends(identity), db: Session = Depends(database)):
    conflict = HTTPException(409, "Профиль изменён в другом окне. Откройте его заново.")
    payload = data.model_dump(mode="json", exclude={"profile", "version"})
    try:
        if data.version:
            result = db.execute(update(AccountPack).where(AccountPack.user_id == user.id,
                AccountPack.version == data.version).values(version=data.version+1, payload=payload))
            if result.rowcount != 1:
                raise conflict
        else:
            db.add(AccountPack(user_id=user.id, version=1, payload=payload))
        db.merge(AccountProfile(user_id=user.id, payload=data.profile.model_dump(mode="json")))
        db.commit()
    except IntegrityError:
        db.rollback()
        raise conflict
    return {"version": data.version+1}


def apply_defaults(db, user_id, person):
    details = load(db, user_id)
    if db.get(AccountProfile, user_id):
        person.profile = details.profile
    if not details.version:
        return None
    for field in ("gender", "base_weight_g", "food_answers", "preferences", "preference_comment", "exclusions"):
        setattr(person, field, getattr(details, field))
    person.questionnaire_complete = False
    return details.kit


def seed_kit(db, trip_id, person_id, kit):
    if kit is None or db.get(KitRecord, (trip_id, person_id)):
        return
    items = [item.model_copy(update={"packed": False, "status": "unchecked"}) for item in kit.items]
    db.add(KitRecord(plan_id=trip_id, participant_id=person_id, version=1,
                     payload=KitInput(items=items).model_dump(mode="json", exclude={"version"})))
