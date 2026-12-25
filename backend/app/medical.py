from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import Field
from sqlalchemy import JSON, Boolean, Column, ForeignKey, Integer, String, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .access import MemberAccess, membership
from .audit import record_event
from .auth import database, identity
from .db import Base, Membership, TripRecord, User
from .models import Model, Trip
from .plan_state import require_active


class MedicalRecord(Base):
    __tablename__ = "medical_questionnaires"
    trip_id = Column(String(80), ForeignKey("trips.id"), primary_key=True)
    participant_id = Column(String(80), primary_key=True)
    version = Column(Integer, nullable=False)
    submitted = Column(Boolean, nullable=False)
    answers = Column(JSON, nullable=False)


QUESTIONS = {
    "blood": "Группа крови и резус",
    "policy": "Номер полиса ОМС",
    "insurance": "Данные страховки",
    "conditions": "Хронические заболевания и их проявления",
    "injuries": "Перенесённые травмы, болезни и последствия",
    "hike_health": "Самочувствие в походах и склонность к простудам",
    "frostbite": "Опыт с обморожениями",
    "medication": "Препараты, которые вы принимаете",
    "allergies": "Аллергия на пищу и лекарства",
    "intolerance": "Непереносимость препаратов",
    "ineffective": "Препараты, которые вам не помогают",
    "group_kit": "Пожелания к групповой аптечке",
    "personal_kit": "Содержимое личной аптечки",
    "first_aid": "Опыт оказания первой помощи",
    "dentist": "Последнее и планируемое посещение стоматолога",
    "notes": "Примечания",
}

router = APIRouter(prefix="/api/trips/{trip_id}/medical", tags=["Медицинская анкета"])
CONFLICT = "Анкета изменилась. Обновите её перед сохранением."


class MedicalInput(Model):
    version: int = Field(ge=0)
    action: Literal["draft", "submit"]
    answers: dict[str, str] = Field(max_length=60)


def medical_actor(request, db, trip_id, user):
    actor = membership(db, trip_id, user.id, group_only=True)
    if not request.app.state.medical_enabled:
        raise HTTPException(404, "Медицинская анкета ещё не включена.")
    access = db.get(MemberAccess, (trip_id, user.id))
    return actor, actor.role == "organizer" or access is not None and "medic" in access.duties


def form(record, questions):
    return {
        "version": record.version if record else 0,
        "status": ("submitted" if record.submitted else "draft") if record else "empty",
        "answers": {k: v for k, v in record.answers.items() if k in questions} if record else {},
        "questions": questions,
    }


@router.get("")
def medical_index(trip_id: str, request: Request, user: User = Depends(identity), db: Session = Depends(database)):
    actor, medic = medical_actor(request, db, trip_id, user)
    if not medic and actor.role != "organizer":
        return []
    roster = db.scalars(select(Membership.participant_id).where(Membership.trip_id == trip_id)).all()
    states = dict(db.execute(select(MedicalRecord.participant_id, MedicalRecord.submitted).where(MedicalRecord.trip_id == trip_id)).all())
    return [{"id": key, "status": ("submitted" if states[key] else "draft") if key in states else "empty",
             "can_read": medic and states.get(key) is True} for key in roster]


@router.get("/{participant_id}")
def read_medical(trip_id: str, participant_id: str, request: Request, user: User = Depends(identity), db: Session = Depends(database)):
    actor, medic = medical_actor(request, db, trip_id, user)
    own = actor.participant_id == participant_id
    if not own and not medic:
        raise HTTPException(403, "Доступно только автору, руководителю и назначенному медику.")
    row = db.get(MedicalRecord, (trip_id, participant_id))
    if not own:
        if row is None or not row.submitted or not db.scalar(select(Membership.user_id).where(
            Membership.trip_id == trip_id, Membership.participant_id == participant_id,
        )):
            raise HTTPException(404, "Отправленная анкета не найдена.")
        record_event(db, trip_id, user, "medical_viewed", "Открыта отправленная медицинская анкета")
        db.commit()
    return form(row, active_questions(db.get(TripRecord, trip_id)))


@router.put("/{participant_id}")
def save_medical(trip_id: str, participant_id: str, data: MedicalInput, request: Request,
                 user: User = Depends(identity), db: Session = Depends(database)):
    actor, _ = medical_actor(request, db, trip_id, user)
    if actor.participant_id != participant_id:
        raise HTTPException(403, "Можно редактировать только свою анкету.")
    record = db.get(TripRecord, trip_id, with_for_update={"read": True}, populate_existing=True)
    require_active(Trip.model_validate(record.payload))
    if any(key not in active_questions(record) or len(value) > 4000 for key, value in data.answers.items()):
        raise HTTPException(422, "Проверьте поля и длину ответов анкеты.")
    row = db.get(MedicalRecord, (trip_id, participant_id))
    if data.version != (row.version if row else 0):
        raise HTTPException(409, CONFLICT)
    # Editing a submitted form creates a new draft and requires a separate submission.
    submitted = data.action == "submit" and (row is None or not row.submitted or row.answers == data.answers)
    values = {"answers": data.answers, "version": data.version + 1, "submitted": submitted}
    try:
        if row is None:
            db.add(MedicalRecord(trip_id=trip_id, participant_id=participant_id, **values))
        else:
            saved = db.execute(update(MedicalRecord).where(
                MedicalRecord.trip_id == trip_id, MedicalRecord.participant_id == participant_id,
                MedicalRecord.version == data.version,
            ).values(**values))
            if saved.rowcount != 1:
                raise HTTPException(409, CONFLICT)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, CONFLICT)
    return form(db.get(MedicalRecord, (trip_id, participant_id)), active_questions(record))


def active_questions(record):
    questions = record.payload.get("medical_questions")
    return QUESTIONS if questions is None else questions


class QuestionChange(Model):
    title: str | None = Field(default=None, min_length=1, max_length=180)
    remove: str | None = None
    version: int


@router.post("/questions/change")
def change_questions(trip_id: str, data: QuestionChange, request: Request,
                     user: User = Depends(identity), db: Session = Depends(database)):
    from .models import new_id
    from .plan_state import assert_version, persist_trip
    from .access import envelope
    actor, allowed = medical_actor(request, db, trip_id, user)
    if not allowed:
        raise HTTPException(403, "Только руководитель или медик.")
    record = db.get(TripRecord, trip_id, with_for_update=True)
    before = Trip.model_validate(record.payload)
    assert_version(before, data.version)
    after = before.model_copy(deep=True)
    questions = dict(active_questions(record))
    if data.remove in questions:
        del questions[data.remove]
        for row in db.scalars(select(MedicalRecord).where(MedicalRecord.trip_id == trip_id)):
            row.answers = {k: v for k, v in row.answers.items() if k != data.remove}
            row.version += 1
    elif data.title and data.title.strip() and len(questions) < 60 and data.title.strip() not in questions.values():
        questions["custom_" + new_id()] = data.title.strip()
    else:
        raise HTTPException(422, "Проверьте вопрос. Допускается до 60 разных вопросов.")
    after.medical_questions = questions
    persist_trip(db, before, after, user, "medical_questions", "Изменены вопросы меданкеты")
    db.commit()
    return envelope(after, actor, db)
