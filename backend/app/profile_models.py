from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class Contact(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(default="", max_length=100)
    phone: str = Field(default="", max_length=60)


class ParticipantProfile(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    first_name: str = Field(default="", max_length=50)
    last_name: str = Field(default="", max_length=50)
    patronymic: str = Field(default="", max_length=50)
    birth_date: date | None = None
    birth_year: int | None = Field(default=None, ge=1900, le=2100)
    phone: str = Field(default="", max_length=60)
    telegram: str = Field(default="", max_length=120)
    vk: str = Field(default="", max_length=120)
    metro: str = Field(default="", max_length=120)
    experience: str = Field(default="", max_length=2000)
    contacts: list[Contact] = Field(default_factory=list, max_length=6)

    @model_validator(mode="after")
    def valid_birth(self):
        if self.birth_date:
            if self.birth_year is not None and self.birth_date.year != self.birth_year:
                raise ValueError("Год рождения должен совпадать с датой")
            self.birth_year = self.birth_date.year
        if self.birth_year and self.birth_year > date.today().year:
            raise ValueError("Год рождения не может быть в будущем")
        if self.birth_date and self.birth_date > date.today():
            raise ValueError("Дата рождения не может быть в будущем")
        return self

    def ready(self):
        return bool(self.first_name and self.last_name and self.phone and any(contact.phone for contact in self.contacts))


class Ticket(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    status: Literal["unknown", "planned", "bought", "unneeded"] = "unknown"
    note: str = Field(default="", max_length=500)
    carriage: str = Field(default="", pattern=r"^(?:0*[1-9][0-9]*)?$", max_length=3)
    seat: str = Field(default="", pattern=r"^(?:0*[1-9][0-9]*)?$", max_length=3)


class Tickets(BaseModel):
    model_config = ConfigDict(extra="forbid")
    outbound: Ticket = Field(default_factory=Ticket)
    inbound: Ticket = Field(default_factory=Ticket)
