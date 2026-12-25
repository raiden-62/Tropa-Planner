from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field
from sqlalchemy.orm import Session

from .access import MemberAccess, envelope, membership
from .auth import database, identity
from .db import TripRecord, User
from .models import Model, Trip
from .plan_state import assert_version, persist_trip, require_active
from .todo_models import TaskStatus, Todo, TodoSpec


router = APIRouter(prefix="/api/trips/{trip_id}/todos", tags=["Общие дела"])


class TodoInput(TodoSpec):
    version: int = Field(ge=1)


class ProgressInput(Model):
    version: int = Field(ge=1)
    status: TaskStatus


def manages_tasks(db, member):
    access = db.get(MemberAccess, (member.trip_id, member.user_id))
    return member.role == "organizer" or bool(access and access.duties)


def current_plan(db, trip_id):
    return Trip.model_validate(db.get(TripRecord, trip_id).payload)


@router.get("")
def list_todos(trip_id: str, user: User = Depends(identity), db: Session = Depends(database)):
    member = membership(db, trip_id, user.id)
    trip = current_plan(db, trip_id)
    offset = timezone(timedelta(minutes=trip.utc_offset_minutes))
    today = datetime.now(offset).date()
    people = [person.id for person in trip.participants]
    items = []
    for todo in trip.todos:
        completed, total = todo.progress(people)
        targets = todo.targets(people)
        target = "" if targets == [""] and member.role == "organizer" else member.participant_id
        items.append({
            **todo.model_dump(mode="json"), "completed": completed, "total": total,
            "overdue": completed < total and todo.due is not None and todo.due < today,
            "my_target": target if target in targets else None,
        })
    return {"version": trip.version, "items": items, "manage": manages_tasks(db, member)}


def replace_todo(trip, task):
    trip.todos = [task if row.id == task.id else row for row in trip.todos]


@router.post("")
def create_todo(trip_id: str, data: TodoInput, user: User = Depends(identity), db: Session = Depends(database)):
    return save_todo(trip_id, None, data, user, db)


@router.put("/{todo_id}")
def update_todo(trip_id: str, todo_id: str, data: TodoInput, user: User = Depends(identity), db: Session = Depends(database)):
    return save_todo(trip_id, todo_id, data, user, db)


def save_todo(trip_id, todo_id, data, user, db):
    member = membership(db, trip_id, user.id)
    if not manages_tasks(db, member):
        raise HTTPException(403, "Требуется должность в группе.")
    before = current_plan(db, trip_id)
    require_active(before)
    assert_version(before, data.version)
    if data.assignee is not None and data.assignee not in {person.id for person in before.participants}:
        raise HTTPException(422, "Выберите исполнителя из состава выезда.")
    after = before.model_copy(deep=True)
    fields = data.model_dump(exclude={"version"})
    if todo_id is None:
        if len(before.todos) >= 300:
            raise HTTPException(422, "Достигнут предел количества дел.")
        after.todos.append(Todo(**fields))
    else:
        current = next((todo for todo in after.todos if todo.id == todo_id), None)
        if current is None:
            raise HTTPException(404, "Дело не найдено.")
        reset = (current.assignee, current.everyone) != (data.assignee, data.everyone)
        replace_todo(after, current.model_copy(update={**fields, **({"statuses": {}, "closed": False} if reset else {})}))
    persist_trip(db, before, after, user, "todo_saved", "Сохранено дело")
    db.commit()
    return envelope(after, member, db)


@router.post("/{todo_id}/progress")
def update_progress(trip_id: str, todo_id: str, data: ProgressInput, user: User = Depends(identity), db: Session = Depends(database)):
    member = membership(db, trip_id, user.id)
    before = current_plan(db, trip_id)
    require_active(before)
    assert_version(before, data.version)
    after = before.model_copy(deep=True)
    todo = next((row for row in after.todos if row.id == todo_id), None)
    if todo is None:
        raise HTTPException(404, "Дело не найдено.")
    people = [person.id for person in after.participants]
    target = "" if not todo.everyone and todo.assignee is None and member.role == "organizer" else member.participant_id
    if target not in todo.targets(people):
        raise HTTPException(403, "Можно отмечать только порученные вам дела.")
    todo.statuses[target] = data.status
    completed, total = todo.progress(people)
    todo.closed = todo.everyone and completed == total and total > 0
    persist_trip(db, before, after, user, "task_completed", "Обновлено состояние дела")
    db.commit()
    return envelope(after, member, db)


@router.delete("/{todo_id}")
def remove_todo(trip_id: str, todo_id: str, version: int, user: User = Depends(identity), db: Session = Depends(database)):
    member = membership(db, trip_id, user.id)
    if not manages_tasks(db, member):
        raise HTTPException(403, "Требуется должность в группе.")
    before = current_plan(db, trip_id)
    require_active(before)
    assert_version(before, version)
    after = before.model_copy(update={"todos": [todo for todo in before.todos if todo.id != todo_id]})
    if len(after.todos) == len(before.todos):
        raise HTTPException(404, "Дело не найдено.")
    persist_trip(db, before, after, user, "todo_deleted", "Удалено дело")
    db.commit()
    return envelope(after, member, db)
