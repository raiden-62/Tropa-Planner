from datetime import date
from typing import Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, model_validator


Attendance = Literal["primary", "alternate", "declined"]


class EventSpec(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    title: str = Field(min_length=1, max_length=160)
    start_on: date
    end_on: date | None = None
    alternate_on: date | None = None
    category: Literal["fixed", "flexible", "choice", "recommended", "optional"] = "optional"
    description: str = Field(default="", max_length=2000)

    @model_validator(mode="after")
    def valid_dates(self):
        if self.end_on and self.end_on < self.start_on:
            raise ValueError("Окончание события не может быть раньше начала")
        if self.category == "choice" and (not self.alternate_on or self.alternate_on == self.start_on):
            raise ValueError("Укажите две разные даты на выбор")
        if self.category != "choice" and self.alternate_on:
            raise ValueError("Вторая дата доступна при выборе одного из двух дней")
        return self


class CalendarEvent(EventSpec):
    id: str = Field(default_factory=lambda: uuid4().hex)
    responses: dict[str, Attendance] = Field(default_factory=dict, max_length=40)
