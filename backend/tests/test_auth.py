from copy import deepcopy
from datetime import datetime, timedelta, timezone
from concurrent.futures import ThreadPoolExecutor
import os
import subprocess
import sys

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from backend.app.auth import COOKIE, token_hash
from backend.app.db import LATEST_SCHEMA, AuthSession, Invitation, Membership, SchemaMigration, TripRecord, User
from backend.app.main import create_app
from backend.tests.helpers import PASSWORD, register
from backend.tests.test_planner import small_trip


@pytest.fixture
def app(tmp_path):
    return create_app(f"sqlite:///{tmp_path / 'auth.db'}", seed=False)


def create_trip(client):
    response = client.post("/api/trips", json=small_trip().model_dump(mode="json"))
    assert response.status_code == 201, response.text
    return response.json()["trip"]


def invite(client, trip_id, participant_id=None):
    response = client.post(f"/api/trips/{trip_id}/invitations", json={"participant_id": participant_id})
    assert response.status_code == 201, response.text
    return response.json()


def test_email_invitation_requires_matching_account_and_tracks_decline(app):
    with TestClient(app) as owner, TestClient(app) as invitee, TestClient(app) as outsider:
        register(owner)
        register(invitee, "invitee@example.com")
        register(outsider, "other@example.com")
        trip = create_trip(owner)
        path = f"/api/trips/{trip['id']}/invitations"
        request = {"email": "Invitee@example.com"}
        response = owner.post(path, json=request)
        assert response.status_code == 201
        token = {"token": response.json()["token"]}
        assert owner.post(path, json=request).status_code == 409
        assert outsider.post("/api/invitations/preview", json=token).status_code == 404
        assert outsider.post("/api/invitations/accept", json=token).status_code == 404
        assert invitee.post("/api/invitations/preview", json=token).status_code == 200
        assert invitee.post("/api/invitations/decline", json=token).status_code == 204
        assert invitee.post("/api/invitations/decline", json=token).status_code == 204
        assert invitee.post("/api/invitations/accept", json=token).status_code == 409
        assert owner.get(path).json()["invitations"][0]["status"] == "declined"
        renewed = owner.post(path, json=request)
        assert renewed.status_code == 201
        assert invitee.post("/api/invitations/accept", json={"token": renewed.json()["token"]}).status_code == 200


def test_registration_normalization_hashes_and_logout(app):
    with TestClient(app) as client:
        assert client.get("/api/trips").status_code == 401
        user = register(client, " Owner@Example.com ")
        assert user["email"] == "owner@example.com"
        assert set(user) == {"id", "name", "email"}
        cookie = client.cookies[COOKIE]
        with Session(app.state.engine) as db:
            saved = db.get(User, user["id"])
            assert saved.password_hash.startswith("$argon2id$")
            assert PASSWORD not in saved.password_hash
            assert db.get(AuthSession, token_hash(cookie)) is not None
            assert db.get(AuthSession, cookie) is None
        me = client.get("/api/auth/me")
        assert me.status_code == 200 and me.headers["Cache-Control"] == "no-store"
        assert client.post("/api/auth/logout").status_code == 204
        client.cookies.set(COOKIE, cookie)
        assert client.get("/api/auth/me").status_code == 401


def test_password_not_trimmed_duplicate_email_and_login(app):
    with TestClient(app) as client:
        register(client)
        assert client.post("/api/auth/register", json={"name": "Другой", "email": "OWNER@example.com", "password": PASSWORD}).status_code == 409
        wrong = client.post("/api/auth/login", json={"email": "owner@example.com", "password": PASSWORD.strip()})
        absent = client.post("/api/auth/login", json={"email": "missing@example.com", "password": PASSWORD})
        assert wrong.status_code == absent.status_code == 401
        assert wrong.json()["message"] == absent.json()["message"]
        assert wrong.json()["code"] == absent.json()["code"]
        assert client.post("/api/auth/login", json={"email": "OWNER@example.com", "password": PASSWORD}).status_code == 200
        assert client.post("/api/auth/register", json={"name": " ", "email": "new@example.com", "password": PASSWORD}).status_code == 422


def test_origin_csrf_content_type_and_cookie_flags(app):
    with TestClient(app) as client:
        body = {"name": "Имя", "email": "owner@example.com", "password": PASSWORD}
        assert client.post("/api/auth/register", json=body).status_code == 403
        assert client.post("/api/auth/register", json=body, headers={"Origin": "https://evil.example"}).status_code == 403
        response = client.post("/api/auth/register", json=body, headers={"Origin": "http://testserver"})
        assert response.status_code == 201
        assert "HttpOnly" in response.headers["set-cookie"] and "SameSite=lax" in response.headers["set-cookie"]
        client.headers["Origin"] = "http://testserver"
        assert client.post("/api/trips", json=small_trip().model_dump(mode="json")).status_code == 403
        client.headers["X-CSRF-Token"] = response.json()["csrf_token"]
        assert client.post("/api/trips", json=small_trip().model_dump(mode="json"), headers={"Origin": "https://evil.example"}).status_code == 403
        assert client.post("/api/auth/login", content='{"email":"owner@example.com","password":"1234567890"}', headers={"Content-Type": "text/plain"}).status_code in {415, 422}


def test_session_expiry_persists_and_does_not_change_trip(app):
    with TestClient(app) as client:
        register(client)
        trip = create_trip(client)
        with Session(app.state.engine) as db:
            db.execute(update(AuthSession).values(expires_at=datetime.now(timezone.utc) - timedelta(seconds=1)))
            db.commit()
        assert client.get(f'/api/trips/{trip["id"]}').status_code == 401
        assert client.put(f'/api/trips/{trip["id"]}', json={**trip, "title": "Forbidden"}).status_code == 401
        with Session(app.state.engine) as db:
            assert db.get(TripRecord, trip["id"]).payload["title"] == trip["title"]


def test_member_permissions_and_trip_isolation(app):
    with TestClient(app) as owner:
        register(owner)
        trip = create_trip(owner)
        invitation = invite(owner, trip["id"], "b")
        with TestClient(app) as member:
            register(member, "member@example.com")
            assert member.get("/api/trips").json() == []
            assert member.get(f'/api/trips/{trip["id"]}').status_code == 404
            assert member.post("/api/plan/generate", json={"trip": trip}).status_code == 404
            joined = member.post("/api/invitations/accept", json={"token": invitation["token"]})
            assert joined.status_code == 200, joined.text
            assert joined.json()["access"] == {"role": "member", "participant_id": "b", "can_edit": False}
            assert len(member.get("/api/trips").json()) == 1
            assert member.put(f'/api/trips/{trip["id"]}', json={**trip, "title": "Forbidden"}).status_code == 403
            assert member.post("/api/plan/generate", json={"trip": trip}).status_code == 403
            assert member.post("/api/plan/distribute", json=trip).status_code == 403
            assert member.post(f'/api/trips/{trip["id"]}/invitations', json={}).status_code == 403
            assert member.get(f'/api/trips/{trip["id"]}/invitations').status_code == 403
            assert member.delete(f'/api/trips/{trip["id"]}/invitations/{invitation["id"]}').status_code == 403
            # A member may create a separate trip and becomes its organizer.
            other = small_trip().model_dump(mode="json"); other["id"] = "other-trip"
            assert member.post("/api/trips", json=other).json()["access"]["can_edit"] is True
            assert owner.get("/api/trips/other-trip").status_code == 404
        latest = owner.get(f'/api/trips/{trip["id"]}').json()["trip"]
        assert latest["title"] == trip["title"]
        assert owner.put(f'/api/trips/{trip["id"]}', json={**latest, "title": "Разрешено"}).status_code == 200


def test_duty_label_cannot_elevate_access_and_private_fields_are_filtered(app):
    with TestClient(app) as owner:
        register(owner)
        trip = small_trip().model_dump(mode="json")
        trip["participants"][0]["exclusions"] = ["молоко"]
        trip["participants"][1]["role"] = "Организатор"
        trip = owner.post("/api/trips", json=trip).json()["trip"]
        invitation = invite(owner, trip["id"], "b")
        with TestClient(app) as member:
            register(member, "member@example.com")
            joined = member.post("/api/invitations/accept", json={"token": invitation["token"]}).json()
            assert joined["access"]["can_edit"] is False
            assert "exclusions" not in joined["trip"]["participants"][0]
            assert joined["trip"]["participants"][0]["exclusions_hidden"] is True
            assert joined["trip"]["participants"][1]["exclusions"] == []
            assert member.get(f'/api/trips/{trip["id"]}').json() == joined
            owner_view = owner.get(f'/api/trips/{trip["id"]}').json()
            assert owner_view["trip"]["participants"][0]["exclusions"] == ["молоко"]
            assert "exclusions" not in member.get(f'/api/trips/{trip["id"]}').json()["trip"]["participants"][0]


def test_single_use_no_expiry_and_idempotent_acceptance(app):
    with TestClient(app) as owner:
        register(owner)
        trip = create_trip(owner)
        invitation = invite(owner, trip["id"])
        with Session(app.state.engine) as db:
            row = db.get(Invitation, invitation["id"])
            row.created_at = datetime(2000, 1, 1, tzinfo=timezone.utc)
            assert row.token_hash != invitation["token"]
            db.commit()
        with TestClient(app) as member:
            register(member, "member@example.com", "Новый участник")
            preview = member.post("/api/invitations/preview", json={"token": invitation["token"]})
            assert preview.json()["title"] == trip["title"]
            response = member.post("/api/invitations/accept", json={"token": invitation["token"]})
            assert response.status_code == 200
            joined = response.json()
            assert len(joined["trip"]["participants"]) == 3
            assert joined["trip"]["version"] == trip["version"] + 1
            assert member.post("/api/invitations/accept", json={"token": invitation["token"]}).json() == joined
        with TestClient(app) as outsider:
            register(outsider, "outsider@example.com")
            assert outsider.post("/api/invitations/accept", json={"token": invitation["token"]}).status_code == 404
            assert outsider.post("/api/invitations/preview", json={"token": invitation["token"]}).status_code == 404
        assert owner.put(f'/api/trips/{trip["id"]}', json=trip).status_code == 409


def test_revocation_and_existing_participant_binding(app):
    with TestClient(app) as owner:
        register(owner)
        trip = create_trip(owner)
        revoked = invite(owner, trip["id"])
        assert owner.delete(f'/api/trips/{trip["id"]}/invitations/{revoked["id"]}').status_code == 204
        bound = invite(owner, trip["id"], "b")
        with TestClient(app) as member:
            user = register(member, "member@example.com")
            assert member.post("/api/invitations/accept", json={"token": revoked["token"]}).status_code == 404
            response = member.post("/api/invitations/accept", json={"token": bound["token"]})
            assert response.status_code == 200
            assert len(response.json()["trip"]["participants"]) == 2
            with Session(app.state.engine) as db:
                assert db.get(Membership, (trip["id"], user["id"])).participant_id == "b"
        latest = owner.get(f'/api/trips/{trip["id"]}').json()["trip"]
        latest["participants"] = latest["participants"][:1]
        assert owner.put(f'/api/trips/{trip["id"]}', json=latest).status_code == 409


def test_linked_organizer_cannot_be_deleted_or_reassigned_via_payload(app):
    with TestClient(app) as owner:
        user = register(owner)
        trip = create_trip(owner)
        edited = deepcopy(trip)
        edited["participants"] = edited["participants"][1:]
        assert owner.put(f'/api/trips/{trip["id"]}', json=edited).status_code == 409
        edited = deepcopy(trip); edited["participants"][0]["role"] = "Участник"
        assert owner.put(f'/api/trips/{trip["id"]}', json=edited).status_code == 200
        with Session(app.state.engine) as db:
            assert db.get(Membership, (trip["id"], user["id"])).role == "organizer"


def test_old_trips_not_claimed_by_registration_and_migration_is_idempotent(tmp_path):
    url = f"sqlite:///{tmp_path / 'legacy.db'}"
    app = create_app(url)
    with TestClient(app) as client:
        register(client)
        with Session(app.state.engine) as db:
            trip_id = db.scalar(select(TripRecord.id))
            original = deepcopy(db.get(TripRecord, trip_id).payload)
            assert db.get(SchemaMigration, 1)
        assert client.get("/api/trips").json() == []
        command = subprocess.run([sys.executable, "-m", "backend.app.ownership", "--email", "owner@example.com", "--all-unowned"], env={**os.environ, "DATABASE_URL": url}, capture_output=True, text=True)
        assert command.returncode == 0, command.stderr
        assert client.get(f"/api/trips/{trip_id}").status_code == 200
        with Session(app.state.engine) as db:
            current = db.get(TripRecord, trip_id).payload
            assert current["participants"] == original["participants"]
            assert current["meals"] == original["meals"]
            assert current["assignments"] == original["assignments"]
    with TestClient(create_app(url)) as client:
        response = client.post("/api/auth/login", headers={"Origin": "http://testserver"}, json={"email": "owner@example.com", "password": PASSWORD})
        assert response.status_code == 200
        assert len(client.get("/api/trips").json()) == 1
        with Session(client.app.state.engine) as db:
            assert db.scalars(select(SchemaMigration.version).order_by(SchemaMigration.version)).all() == list(range(1, LATEST_SCHEMA + 1))


def test_auth_attempts_are_limited(app):
    with TestClient(app) as client:
        client.headers["Origin"] = "http://testserver"
        for _ in range(30):
            assert client.post("/api/auth/login", json={"email": "none@example.com", "password": PASSWORD}).status_code == 401
        assert client.post("/api/auth/login", json={"email": "none@example.com", "password": PASSWORD}).status_code == 429


def test_two_accounts_cannot_consume_same_invitation(app):
    with TestClient(app) as owner, TestClient(app) as first, TestClient(app) as second:
        register(owner)
        trip = create_trip(owner)
        invitation = invite(owner, trip["id"])
        register(first, "first@example.com")
        register(second, "second@example.com")
        def accept(client):
            return client.post("/api/invitations/accept", json={"token": invitation["token"]}).status_code
        with ThreadPoolExecutor(max_workers=2) as pool:
            codes = list(pool.map(accept, [first, second]))
        assert codes.count(200) == 1
        assert any(code in {404, 409} for code in codes)
        with Session(app.state.engine) as db:
            assert len(db.scalars(select(Membership).where(Membership.trip_id == trip["id"])).all()) == 2
            assert len(db.get(TripRecord, trip["id"]).payload["participants"]) == 3
