import hashlib
import hmac
import os
import re
import secrets
from datetime import datetime, timedelta, timezone

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .db import AuthAttempt, AuthSession, User
from .models import new_id

COOKIE = "tropa_session"
SESSION_SECONDS = 60 * 60 * 24 * 7
hasher = PasswordHasher()
DUMMY_HASH = hasher.hash(secrets.token_urlsafe(32))


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def csrf_token(token: str) -> str:
    return hmac.new(token.encode(), b"tropa-csrf-v1", hashlib.sha256).hexdigest()


def utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value


def database(request: Request):
    with Session(request.app.state.engine) as db:
        yield db


def check_origin(request: Request):
    origin = request.headers.get("origin", "")
    allowed = {str(request.base_url).rstrip("/")}
    allowed.update(s.strip().rstrip("/") for s in os.getenv("APP_ORIGINS", "").split(",") if s.strip())
    if origin not in allowed:
        raise HTTPException(403, "Запрос с этого сайта запрещён")


def identity(request: Request, db: Session = Depends(database)) -> User:
    token = request.cookies.get(COOKIE, "")
    session = db.get(AuthSession, token_hash(token)) if token else None
    if session is None or utc(session.expires_at) <= datetime.now(timezone.utc):
        raise HTTPException(401, "Сессия завершена. Войдите снова — ваши правки останутся на экране.")
    user = db.get(User, session.user_id)
    if user is None:
        raise HTTPException(401, "Войдите в аккаунт")
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        check_origin(request)
        if not hmac.compare_digest(request.headers.get("x-csrf-token", "").encode(), csrf_token(token).encode()):
            raise HTTPException(403, "Не удалось подтвердить запрос. Обновите сессию и повторите действие.")
    return user


def normalize_email(value: str) -> str:
    email = value.strip().lower()
    if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
        raise ValueError("Укажите корректный email")
    return email


class Credentials(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: str = Field(max_length=254)
    password: str = Field(min_length=10, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value):
        return normalize_email(value)


class Registration(Credentials):
    name: str = Field(min_length=1, max_length=80)

    @field_validator("name")
    @classmethod
    def normalize_name(cls, value):
        value = value.strip()
        if not value:
            raise ValueError("Укажите имя")
        return value


def public_user(user: User):
    return {"id": user.id, "name": user.name, "email": user.email}


def session_response(user: User, token: str):
    return {"user": public_user(user), "csrf_token": csrf_token(token)}


def issue_session(db: Session, user: User, request: Request, response: Response):
    token = secrets.token_urlsafe(32)
    old = request.cookies.get(COOKIE)
    if old:
        db.execute(delete(AuthSession).where(AuthSession.token_hash == token_hash(old)))
    db.execute(delete(AuthSession).where(AuthSession.expires_at <= datetime.now(timezone.utc)))
    db.add(AuthSession(token_hash=token_hash(token), user_id=user.id, expires_at=datetime.now(timezone.utc) + timedelta(seconds=SESSION_SECONDS)))
    db.commit()
    secure = os.getenv("COOKIE_SECURE", "false").lower() == "true"
    response.set_cookie(COOKIE, token, max_age=SESSION_SECONDS, httponly=True, secure=secure, samesite="lax", path="/api")
    response.headers["Cache-Control"] = "no-store"
    return session_response(user, token)


def guard_credentials(request: Request, db: Session):
    check_origin(request)
    if request.headers.get("content-type", "").split(";")[0].strip().lower() != "application/json":
        raise HTTPException(415, "Ожидается JSON")
    # Persist counters across process restarts; IP addresses are stored only hashed.
    key = token_hash(f"auth:{request.client.host if request.client else 'unknown'}")
    now = datetime.now(timezone.utc)
    db.execute(delete(AuthAttempt).where(AuthAttempt.started_at < now - timedelta(minutes=15)))
    attempt = db.get(AuthAttempt, key)
    if attempt is None:
        db.add(AuthAttempt(key=key, count=1, started_at=now))
        try:
            db.commit()
            return
        except IntegrityError:
            db.rollback()
    result = db.execute(update(AuthAttempt).where(AuthAttempt.key == key, AuthAttempt.count < 30).values(count=AuthAttempt.count + 1))
    db.commit()
    if result.rowcount != 1:
        raise HTTPException(429, "Слишком много попыток. Повторите через 15 минут.")


router = APIRouter(prefix="/api/auth", tags=["Аккаунт"])


@router.post("/register", status_code=201)
def register(data: Registration, request: Request, response: Response, db: Session = Depends(database)):
    guard_credentials(request, db)
    user = User(id=new_id(), name=data.name, email=data.email, password_hash=hasher.hash(data.password))
    db.add(user)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Не удалось создать аккаунт с этим email")
    return issue_session(db, user, request, response)


@router.post("/login")
def login(data: Credentials, request: Request, response: Response, db: Session = Depends(database)):
    guard_credentials(request, db)
    user = db.scalar(select(User).where(User.email == data.email))
    try:
        hasher.verify(user.password_hash if user else DUMMY_HASH, data.password)
    except VerificationError:
        raise HTTPException(401, "Неверный email или пароль")
    if user is None:
        raise HTTPException(401, "Неверный email или пароль")
    if hasher.check_needs_rehash(user.password_hash):
        user.password_hash = hasher.hash(data.password)
    return issue_session(db, user, request, response)


@router.get("/me")
def me(request: Request, response: Response, user: User = Depends(identity)):
    response.headers["Cache-Control"] = "no-store"
    return session_response(user, request.cookies[COOKIE])


@router.post("/logout", status_code=204)
def logout(request: Request, response: Response, user: User = Depends(identity), db: Session = Depends(database)):
    db.execute(delete(AuthSession).where(AuthSession.token_hash == token_hash(request.cookies[COOKIE])))
    db.commit()
    response.delete_cookie(COOKIE, path="/api")
