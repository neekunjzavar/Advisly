"""Sign-in, sign-up, lockout and password management."""
import re

import pytest

from app.api import accounts
from app.models import Client, User

NEW = {"name": "Meera Iyer", "email": "meera.iyer@example.com", "mobile": "9123406688", "password": "River-stone-42",
       "accept_terms": True}


@pytest.fixture(autouse=True)
def _fresh_limits():
    accounts._signups.clear()
    accounts._forgot_ips.clear()
    yield
    accounts._signups.clear()
    accounts._forgot_ips.clear()


def bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


class TestSignIn:
    def test_demo_buttons_are_off_by_default(self, api):
        assert api.post("/v1/auth/demo-login", json={"role": "adviser"}).status_code == 404
        config = api.get("/v1/auth/config").json()
        assert config["demo_login"] is False and config["public_signup"] is True

    def test_lockout_after_five_failures_even_with_the_right_password(self, api, settings):
        for _ in range(settings.login_max_failures):
            assert api.post("/v1/auth/login", json={"email": "adviser@northstar.test", "password": "nope"}).status_code == 401
        r = api.post("/v1/auth/login", json={"email": "adviser@northstar.test", "password": settings.demo_password})
        assert r.status_code == 429 and "Try again in 15 minutes" in r.json()["detail"]

    def test_unknown_email_gets_the_same_answer(self, api):
        r = api.post("/v1/auth/login", json={"email": "nobody@example.com", "password": "whatever-1"})
        assert r.status_code == 401 and r.json()["detail"] == "Email or password is incorrect."

    def test_success_resets_the_counter(self, api, settings):
        for _ in range(settings.login_max_failures - 1):
            api.post("/v1/auth/login", json={"email": "adviser@northstar.test", "password": "nope"})
        assert api.post("/v1/auth/login", json={"email": "Adviser@Northstar.test", "password": settings.demo_password}).status_code == 200
        assert api.post("/v1/auth/login", json={"email": "adviser@northstar.test", "password": "nope"}).status_code == 401
        assert api.post("/v1/auth/login", json={"email": "adviser@northstar.test", "password": settings.demo_password}).status_code == 200


class TestSignUp:
    def test_opens_a_client_account_without_an_adviser(self, api, db):
        r = api.post("/v1/auth/signup", json=NEW)
        assert r.status_code == 201
        user = r.json()["user"]
        assert user["role"] == "client"
        client = db.get(Client, user["client_id"])
        # No adviser is assigned at sign-up: advisers ask, and the client accepts one.
        assert client.status == "onboarding" and client.adviser_id is None and client.mobile == "9123406688"
        me = api.get(f"/v1/clients/{client.id}", headers=bearer(r.json()["token"]))
        assert me.status_code == 200
        start = api.post(f"/v1/clients/{client.id}/onboarding", headers=bearer(r.json()["token"]))
        assert start.json()["current_step"] == "kyc"

    @pytest.mark.parametrize("change, status", [
        ({"password": "Sh0rt!x"}, 422),            # 7 characters
        ({"password": "river-stone-42"}, 422),     # no uppercase letter
        ({"password": "RIVER-STONE-42"}, 422),     # no lowercase letter
        ({"password": "River-stone-xx"}, 422),     # no number
        ({"password": "RiverStone42"}, 422),       # no symbol
        ({"password": " River-stone-42"}, 422),    # leading space
        ({"password": "Meera.Iyer-2026"}, 422),    # contains the email name
        ({"password": "Password@123"}, 422),       # breached
        ({"password": "A" * 120 + "a1!" + "x" * 6}, 422),  # longer than 128
        ({"mobile": "12345"}, 422),
        ({"accept_terms": False}, 422),
        ({"email": "adviser@northstar.test"}, 422),
    ])
    def test_refuses_bad_input(self, api, change, status):
        assert api.post("/v1/auth/signup", json={**NEW, **change}).status_code == status

    def test_duplicate_email(self, api):
        api.post("/v1/auth/signup", json=NEW)
        r = api.post("/v1/auth/signup", json={**NEW, "name": "Someone Else"})
        assert r.status_code == 409

    def test_can_be_turned_off(self, api, settings, monkeypatch):
        monkeypatch.setattr(settings, "public_signup", False)
        assert api.post("/v1/auth/signup", json=NEW).status_code == 403

    def test_rate_limited(self, api):
        for i in range(accounts.SIGNUPS_PER_HOUR):
            api.post("/v1/auth/signup", json={**NEW, "email": f"person{i}@example.com"})
        assert api.post("/v1/auth/signup", json={**NEW, "email": "late@example.com"}).status_code == 429


class TestPasswords:
    def _reset_token(self, api) -> str:
        r = api.post("/v1/auth/password/forgot", json={"email": "adviser@northstar.test"})
        assert r.status_code == 200
        return re.search(r"token=([\w-]+)", r.json()["sandbox_message"]["body"]).group(1)

    def test_reset_flow_signs_out_old_sessions(self, api, login):
        old = login("adviser")
        token = self._reset_token(api)
        assert api.post("/v1/auth/password/reset/check", json={"token": token}).json() == {"valid": True}
        assert api.post("/v1/auth/password/reset", json={"token": token, "password": "weak"}).status_code == 422
        r = api.post("/v1/auth/password/reset", json={"token": token, "password": "Harbour-light-77"})
        assert r.status_code == 200
        # It does not sign in: the person goes back to the sign-in page with the new password.
        assert "token" not in r.json() and "mgl_staff_session" not in r.cookies
        assert r.json()["portal"] == "advisor"
        assert api.get("/v1/me", headers=old).status_code == 401
        assert api.post("/v1/auth/password/reset/check", json={"token": token}).json() == {"valid": False}
        assert api.post("/v1/auth/password/reset", json={"token": token, "password": "Harbour-light-78"}).status_code == 400
        assert api.post("/v1/auth/login", json={"email": "adviser@northstar.test", "password": "Harbour-light-77"}).status_code == 200

    def test_reset_sends_a_password_changed_email(self, api, db):
        from app.models import OutboxMessage
        token = self._reset_token(api)
        api.post("/v1/auth/password/reset", json={"token": token, "password": "Harbour-light-77"})
        subjects = [m.subject for m in db.query(OutboxMessage).filter(OutboxMessage.to == "adviser@northstar.test")]
        assert "Your Advisly password was changed" in subjects

    def test_only_the_newest_link_works(self, api):
        first = self._reset_token(api)
        second = self._reset_token(api)
        assert api.post("/v1/auth/password/reset", json={"token": first, "password": "Harbour-light-77"}).status_code == 400
        assert api.post("/v1/auth/password/reset", json={"token": second, "password": "Harbour-light-77"}).status_code == 200

    def test_expired_link_is_refused(self, api, db):
        from datetime import timedelta
        from app.models import PasswordReset, utcnow
        token = self._reset_token(api)
        for row in db.query(PasswordReset).all():
            row.expires_at = utcnow() - timedelta(minutes=1)
        db.commit()
        assert api.post("/v1/auth/password/reset", json={"token": token, "password": "Harbour-light-77"}).status_code == 400

    def test_same_password_is_refused(self, api, settings):
        token = self._reset_token(api)
        r = api.post("/v1/auth/password/reset", json={"token": token, "password": settings.demo_password})
        assert r.status_code == 422

    def test_reset_emails_are_capped_per_account(self, api):
        for _ in range(accounts.RESETS_PER_EMAIL_PER_HOUR):
            self._reset_token(api)
        r = api.post("/v1/auth/password/forgot", json={"email": "adviser@northstar.test"})
        # Same answer as always, so the cap does not reveal that the account exists; nothing more is sent.
        assert r.status_code == 200 and "sandbox_message" not in r.json()
        assert r.json()["message"] == api.post("/v1/auth/password/forgot", json={"email": "nobody@example.com"}).json()["message"]

    def test_link_is_never_shown_in_production(self, api, settings, monkeypatch):
        monkeypatch.setattr(settings, "env", "production")
        r = api.post("/v1/auth/password/forgot", json={"email": "adviser@northstar.test"})
        assert r.status_code == 200 and "sandbox_message" not in r.json()

    def test_brevo_is_used_when_configured(self, api, settings, monkeypatch, db):
        from app import notify
        from app.models import OutboxMessage
        sent = []

        class Ok:
            status_code = 201
            text = '{"messageId":"x"}'

        def fake_post(url, json, timeout, headers):
            sent.append((url, json, headers))
            return Ok()

        monkeypatch.setattr(settings, "brevo_api_key", "test-key")
        monkeypatch.setattr(settings, "mail_from", "Advisly <sender@example.com>")
        monkeypatch.setattr(notify.httpx, "post", fake_post)
        monkeypatch.setattr(notify, "RESERVED_DOMAINS", ())  # the seeded accounts are on .test
        r = api.post("/v1/auth/password/forgot", json={"email": "adviser@northstar.test"})
        assert r.status_code == 200 and "sandbox_message" not in r.json()
        url, payload, headers = sent[0]
        assert headers["api-key"] == "test-key"
        assert payload["sender"] == {"name": "Advisly", "email": "sender@example.com"}
        assert payload["to"] == [{"email": "adviser@northstar.test"}]
        assert "/reset-password/?token=" in payload["textContent"] and "Reset password" in payload["htmlContent"]
        # The link was sent, so the outbox does not keep it.
        kept = db.query(OutboxMessage).filter(OutboxMessage.subject == "Reset your Advisly password").all()
        assert kept and all("token=" not in m.body for m in kept)

    def test_reserved_test_domains_are_never_emailed(self, api, settings, monkeypatch):
        from app import notify
        sent = []
        monkeypatch.setattr(settings, "brevo_api_key", "test-key")
        monkeypatch.setattr(notify.httpx, "post", lambda *a, **k: sent.append(a))
        # The seeded adviser is on northstar.test, which can never receive mail.
        r = api.post("/v1/auth/password/forgot", json={"email": "adviser@northstar.test"})
        assert r.status_code == 200 and "sandbox_message" not in r.json() and sent == []
        assert notify.deliverable("someone@gmail.com") and not notify.deliverable("a@mail.example.com")

    def test_failed_brevo_send_shows_nothing(self, api, settings, monkeypatch):
        from app import notify

        class Refused:
            status_code = 401
            text = '{"code":"unauthorized"}'

        monkeypatch.setattr(settings, "brevo_api_key", "bad-key")
        monkeypatch.setattr(notify, "RESERVED_DOMAINS", ())
        monkeypatch.setattr(notify.httpx, "post", lambda *a, **k: Refused())
        r = api.post("/v1/auth/password/forgot", json={"email": "adviser@northstar.test"})
        assert r.status_code == 200 and "sandbox_message" not in r.json()

    def test_unknown_email_reveals_nothing(self, api):
        r = api.post("/v1/auth/password/forgot", json={"email": "nobody@example.com"})
        assert r.status_code == 200 and "sandbox_message" not in r.json()

    def test_reset_link_is_hashed_at_rest(self, api, db):
        token = self._reset_token(api)
        from app.models import PasswordReset
        assert all(token not in row.token_hash for row in db.query(PasswordReset).all())

    def test_change_password(self, api, login, settings, db):
        headers = login("compliance")
        bad = api.post("/v1/auth/password/change", json={"current_password": "wrong", "new_password": "Harbour-light-77"}, headers=headers)
        assert bad.status_code == 400
        r = api.post("/v1/auth/password/change", json={"current_password": settings.demo_password,
                                                       "new_password": "Harbour-light-77"}, headers=headers)
        assert r.status_code == 200
        assert api.get("/v1/me", headers=headers).status_code == 401
        assert api.get("/v1/me", headers=bearer(r.json()["token"])).status_code == 200
        user = db.query(User).filter_by(email="compliance@northstar.test").one()
        db.refresh(user)
        assert user.password_hash.startswith("scrypt$")


def test_password_rules():
    from app.api.accounts import password_problem, unmet_password_rules

    assert unmet_password_rules("abc") == ["length", "upper", "digit", "symbol"]
    assert unmet_password_rules("Abcdef1!") == []
    assert password_problem("Abcdef1!") is None
    assert password_problem("abcdefgh") == ("Password needs: an uppercase letter (A-Z); a number (0-9); "
                                            "a symbol, such as ! @ # $ % & *.")


def test_auth_config_publishes_the_rules(api):
    rules = api.get("/v1/auth/config").json()["password_rules"]
    assert [r["key"] for r in rules] == ["length", "upper", "lower", "digit", "symbol"]


def test_change_password_refuses_the_same_password(api, login, settings):
    headers = login("adviser")
    r = api.post("/v1/auth/password/change", json={"current_password": settings.demo_password,
                                                    "new_password": settings.demo_password}, headers=headers)
    assert r.status_code == 422 and "different" in r.json()["detail"]


def test_web_pages_revalidate_and_assets_are_immutable(tmp_path):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from app.main import WebFiles

    (tmp_path / "_next" / "static").mkdir(parents=True)
    (tmp_path / "_next" / "static" / "a1b2.js").write_text("x")
    (tmp_path / "signup").mkdir()
    (tmp_path / "signup" / "index.html").write_text("<p>sign up</p>")
    web = FastAPI()
    web.mount("/", WebFiles(directory=tmp_path, html=True))
    client = TestClient(web)
    assert client.get("/signup/").headers["cache-control"] == "no-cache"
    assert "immutable" in client.get("/_next/static/a1b2.js").headers["cache-control"]


class TestLegal:
    def test_facts_follow_the_rule_pack_and_ai_provider(self, api):
        facts = api.get("/v1/legal").json()
        assert facts["rules"]["fee_flat_cap_rupees"] == 151_000 and facts["rules"]["record_retention_years"] == 5
        assert facts["firm"]["sebi_reg_no"] and facts["terms_version"] and facts["privacy_version"]
        assert facts["ai"]["provider"] in ("anthropic", "google", "self_hosted", "none")

    def test_signup_records_which_versions_were_accepted(self, api, db):
        from app.api.legal import PRIVACY_VERSION, TERMS_VERSION
        from app.models import AuditEvent

        r = api.post("/v1/auth/signup", json={**NEW, "terms_version": TERMS_VERSION, "privacy_version": PRIVACY_VERSION})
        assert r.status_code == 201
        import json

        consent = json.loads(db.query(AuditEvent).filter_by(action="consent.accepted").one().payload)
        assert consent["terms_version"] == TERMS_VERSION and consent["privacy_version"] == PRIVACY_VERSION

    def test_signup_refuses_an_out_of_date_version(self, api):
        r = api.post("/v1/auth/signup", json={**NEW, "terms_version": "2020-01-01"})
        assert r.status_code == 409 and "changed" in r.json()["detail"]
