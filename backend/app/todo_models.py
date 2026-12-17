from datetime import date
from typing import Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, model_validator


TaskStatus = Literal["todo", "doing", "ordered", "done"]


class TodoSpec(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    title: str = Field(min_length=1, max_length=300)
    due: date | None = None
    assignee: str | None = Field(default=None, max_length=80)
    everyone: bool = False

    @model_validator(mode="after")
    def single_scope(self):
        if self.everyone and self.assignee:
            raise ValueError("Выберите одного исполнителя или всю группу")
        return self


class Todo(TodoSpec):
    id: str = Field(default_factory=lambda: uuid4().hex)
    statuses: dict[str, TaskStatus] = Field(default_factory=dict, max_length=41)
    closed: bool = False

    def targets(self, people: list[str]) -> list[str]:
        if self.everyone:
            return [person for person in people if not self.closed or person in self.statuses]
        return [self.assignee or ""]

    def progress(self, people: list[str]) -> tuple[int, int]:
        targets = self.targets(people)
        return sum(self.statuses.get(person) == "done" for person in targets), len(targets)
