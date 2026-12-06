"""The adviser side: clients choose their adviser, access that follows it, publishing advice, and resuming work."""
import pytest
from sqlalchemy import func, select

from app.models import (
    AdvisoryAssignment,
    Client,
    Firm,
    Instrument,
    OutboxMessage,
    Proposal,
    RecommendationVersion,
    User,
)
from app.security import hash_password

PW = "Magellan@2026"
NEW_CLIENT = {"name": "Meera Pillai", "email": "meera.pillai@gmail.com", "mobile": "9123406611", "password": "Tulsi#Garden42",
              "category": "individual", "accept_terms": True}


@pytest.fixture(autouse=True)
def _fresh_signup_limit():
    from app.api import accounts

    accounts._signups.clear()


@pytest.fixture()
def people(db):
    """A second adviser in the firm and an adviser at another firm."""
    firm = db.scalar(select(Firm))
    other_firm = Firm(name="Other Sandbox Advisers", sebi_reg_no="INA000000009 (sandbox)", entity_type="non_individual")
    db.add(other_firm)
    db.flush()
    db.add_all([User(firm_id=firm.id, email="rahul@northstar.test", name="Rahul Iyer", role="adviser", password_hash=hash_password(PW)),
                User(firm_id=other_firm.id, email="kiran@other.test", name="Kiran Das", role="adviser", password_hash=hash_password(PW))])
    db.commit()


def sign_in(api, email, password=PW, portal=""):
    r = api.post("/v1/auth/login", json={"email": email, "password": password, "portal": portal})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}


def new_client(api):
    r = api.post("/v1/auth/signup", json=NEW_CLIENT)
    assert r.status_code == 201, r.text
    return r.json()["user"]["client_id"], {"Authorization": f"Bearer {r.json()['token']}"}


def asha(api):
    return sign_in(api, "adviser@northstar.test")


def rahul(api):
    return sign_in(api, "rahul@northstar.test")


def kiran(api):
    return sign_in(api, "kiran@other.test")


def uid(api, headers):
    return api.get("/v1/me", headers=headers).json()["user"]["id"]


def ask(api, client_headers, adviser_headers, message=""):
    """The client asks this adviser to take them on."""
    r = api.post(f"/v1/advisers/{uid(api, adviser_headers)}/request", json={"message": message}, headers=client_headers)
    assert r.status_code == 201, r.text
    return r.json()


def assign(api, adviser_headers, client_id, client_headers):
    row = ask(api, client_headers, adviser_headers, "I would like help planning for retirement.")
    r = api.post(f"/v1/assignments/{row['id']}/accept", headers=adviser_headers)
    assert r.status_code == 200, r.text
    return r.json()


def a_fund(db):
    return db.scalar(select(Instrument).where(Instrument.plan == "direct").order_by(Instrument.code))


class TestChoosingAnAdviser:
    def test_client_sees_every_adviser_in_the_firm_with_client_counts(self, api, db, people):
        _, ch = new_client(api)
        rows = api.get("/v1/advisers", headers=ch).json()
        by_name = {r["name"]: r for r in rows}
        assert set(by_name) == {"Asha Rao", "Rahul Iyer"}  # not Kiran, who is at another firm
        seeded = db.scalar(select(func.count()).select_from(AdvisoryAssignment).where(
            AdvisoryAssignment.adviser_id == by_name["Asha Rao"]["id"], AdvisoryAssignment.status == "active"))
        assert by_name["Asha Rao"]["clients"] == seeded > 0
        assert by_name["Rahul Iyer"]["clients"] == 0
        assert by_name["Asha Rao"]["sebi_reg_no"] and by_name["Asha Rao"]["my_request"] is None
        assert "email" not in str(rows)

    def test_count_goes_up_when_an_adviser_accepts(self, api, db, people):
        cid, ch = new_client(api)
        assign(api, rahul(api), cid, ch)
        mine = next(r for r in api.get("/v1/advisers", headers=ch).json() if r["name"] == "Rahul Iyer")
        assert mine["clients"] == 1 and mine["my_request"]["status"] == "active"

    def test_only_clients_browse_and_only_advisers_answer(self, api, db, people, login):
        assert api.get("/v1/advisers", headers=asha(api)).status_code == 403
        assert api.post(f"/v1/advisers/{uid(api, rahul(api))}/request", json={}, headers=asha(api)).status_code == 403
        assert api.get("/v1/advisor/dashboard", headers=login("compliance")).status_code == 403

    def test_cannot_ask_an_adviser_at_another_firm_or_a_non_adviser(self, api, db, people, login):
        _, ch = new_client(api)
        assert api.post(f"/v1/advisers/{uid(api, kiran(api))}/request", json={}, headers=ch).status_code == 404
        compliance = uid(api, login("compliance"))
        assert api.post(f"/v1/advisers/{compliance}/request", json={}, headers=ch).status_code == 404


class TestAssignment:
    def test_client_asks_adviser_accepts_and_both_sides_see_it(self, api, db, people, sent_push):
        cid, ch = new_client(api)
        h = asha(api)
        assert api.get("/v1/me/advisor", headers=ch).json()["ever_asked"] is False
        row = ask(api, ch, h, "Hello")
        mine = api.get("/v1/me/advisor", headers=ch).json()
        assert mine["ever_asked"] is True
        assert mine["active"] is None and mine["requests"][0]["adviser"]["name"] == "Asha Rao"
        assert mine["requests"][0]["adviser"]["firm"] == "Northstar Sandbox Advisors LLP" and mine["requests"][0]["will_see"]
        incoming = [r for r in api.get("/v1/advisor/requests", headers=h).json() if r["status"] == "requested"]
        assert incoming[0]["client"]["display_name"] == "Meera Pillai" and incoming[0]["message"] == "Hello"
        assert any(r["id"] == row["id"] for r in api.get("/v1/advisor/dashboard", headers=h).json()["pending_requests"])
        api.post(f"/v1/assignments/{row['id']}/accept", headers=h)
        assert api.get("/v1/me/advisor", headers=ch).json()["active"]["adviser"]["name"] == "Asha Rao"
        assert cid in [c["id"] for c in api.get("/v1/advisor/clients", headers=h).json()]
        assert db.get(Client, cid).adviser_id
        # Lock screens are public: no names, holdings or amounts in push text.
        for msg in sent_push:
            assert "Meera" not in msg["body"] + msg["title"] and "₹" not in msg["body"]

    def test_unassigned_adviser_cannot_read_private_data(self, api, db, people):
        cid, ch = new_client(api)
        h = asha(api)
        paths = (f"/v1/clients/{cid}", f"/v1/clients/{cid}/holdings", f"/v1/clients/{cid}/finances",
                 f"/v1/advisor/clients/{cid}/workspace", f"/v1/tax/scan/{cid}")
        row = ask(api, ch, h)
        for path in paths:  # a request alone opens nothing
            assert api.get(path, headers=h).status_code == 403, path
        api.post(f"/v1/assignments/{row['id']}/accept", headers=h)
        assert api.get(f"/v1/advisor/clients/{cid}/workspace", headers=h).status_code == 200
        assert api.get(f"/v1/advisor/clients/{cid}/workspace", headers=rahul(api)).status_code == 403

    def test_one_open_request_at_a_time(self, api, db, people):
        _, ch = new_client(api)
        first = ask(api, ch, asha(api))
        r = api.post(f"/v1/advisers/{uid(api, rahul(api))}/request", json={}, headers=ch)
        assert r.status_code == 409 and "Asha Rao" in r.json()["detail"]
        assert ask(api, ch, asha(api))["id"] == first["id"]  # asking the same adviser again is harmless
        assert api.post(f"/v1/assignments/{first['id']}/cancel", headers=ch).json()["status"] == "withdrawn"
        ask(api, ch, rahul(api))

    def test_cannot_ask_while_you_have_an_adviser(self, api, db, people):
        cid, ch = new_client(api)
        assign(api, asha(api), cid, ch)
        r = api.post(f"/v1/advisers/{uid(api, rahul(api))}/request", json={}, headers=ch)
        assert r.status_code == 409 and "End that relationship" in r.json()["detail"]

    def test_concurrent_acceptance_cannot_make_two_active_advisers(self, api, db, people):
        cid, ch = new_client(api)
        row = ask(api, ch, asha(api))
        other = db.scalar(select(User).where(User.email == "rahul@northstar.test"))
        # Simulate another relationship committing between this acceptance's check and its write.
        db.add(AdvisoryAssignment(firm_id=other.firm_id, client_id=cid, adviser_id=other.id, status="active"))
        db.commit()
        assert api.post(f"/v1/assignments/{row['id']}/accept", headers=asha(api)).status_code == 409
        db.expire_all()
        active = db.scalars(select(AdvisoryAssignment).where(AdvisoryAssignment.client_id == cid, AdvisoryAssignment.status == "active")).all()
        assert len(active) == 1

    def test_database_refuses_a_second_active_row(self, db, people):
        from sqlalchemy.exc import IntegrityError

        client = db.scalar(select(Client).where(Client.name == "Priya Nair"))
        other = db.scalar(select(User).where(User.email == "rahul@northstar.test"))
        db.add(AdvisoryAssignment(firm_id=client.firm_id, client_id=client.id, adviser_id=other.id, status="active"))
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()

    def test_adviser_declines_with_a_reason_and_the_client_can_ask_someone_else(self, api, db, people, sent_push):
        _, ch = new_client(api)
        row = ask(api, ch, asha(api))
        reason = {"reason": "My book is full this quarter."}
        assert api.post(f"/v1/assignments/{row['id']}/decline", json=reason, headers=rahul(api)).status_code == 404
        assert api.post(f"/v1/assignments/{row['id']}/decline", json=reason, headers=asha(api)).json()["status"] == "declined"
        mine = api.get("/v1/me/advisor", headers=ch).json()
        assert mine["requests"] == [] and mine["declined"][0]["end_reason"] == reason["reason"]
        assert any("could not take you on" in m["title"] for m in sent_push)
        ask(api, ch, rahul(api))

    def test_only_the_asked_adviser_answers_and_only_the_client_cancels(self, api, db, people, login):
        _, ch = new_client(api)
        row = ask(api, ch, asha(api))
        assert api.post(f"/v1/assignments/{row['id']}/accept", headers=rahul(api)).status_code == 404
        assert api.post(f"/v1/assignments/{row['id']}/accept", headers=ch).status_code == 403
        assert api.post(f"/v1/assignments/{row['id']}/cancel", headers=login("onboarding_client")).status_code == 404
        assert api.post(f"/v1/assignments/{row['id']}/cancel", headers=asha(api)).status_code == 403

    def test_cancelled_request_cannot_be_accepted(self, api, db, people):
        _, ch = new_client(api)
        row = ask(api, ch, asha(api))
        api.post(f"/v1/assignments/{row['id']}/cancel", headers=ch)
        assert api.post(f"/v1/assignments/{row['id']}/accept", headers=asha(api)).status_code == 409


class TestRecommendations:
    def _client_with_adviser(self, api, db):
        cid, ch = new_client(api)
        h = asha(api)
        assign(api, h, cid, ch)
        return cid, ch, h

    def _draft(self, api, db, cid, h, **extra):
        body = {"summary": "Start an SIP-style core holding",
                "legs": [{"instrument_id": a_fund(db).id, "side": "buy", "amount": 25_000, "reason": "Core equity"}],
                "client_note": "I recommend starting a core holding with ₹25,000.", **extra}
        r = api.post(f"/v1/advisor/clients/{cid}/recommendations", json=body, headers=h)
        assert r.status_code == 201, r.text
        return r.json()

    def test_draft_is_private_until_published(self, api, db, people):
        cid, ch, h = self._client_with_adviser(api, db)
        draft = self._draft(api, db, cid, h)
        assert api.get("/v1/me/advice", headers=ch).json() == []
        assert api.get(f"/v1/recommendations/{draft['id']}", headers=ch).status_code == 404
        assert all(x["id"] != draft["id"] for x in api.get(f"/v1/clients/{cid}", headers=ch).json()["proposals"])

    def test_publish_needs_a_rationale_records_who_and_never_trades(self, api, db, people):
        cid, ch, h = self._client_with_adviser(api, db)
        draft = self._draft(api, db, cid, h)
        r = api.post(f"/v1/recommendations/{draft['id']}/publish", headers=h)
        assert r.status_code == 422 and "rationale" in r.text
        api.patch(f"/v1/recommendations/{draft['id']}", headers=h, json={
            "summary": "Start a core holding", "rationale": "You have cash idle and a long horizon; a low-cost core fund fits.",
            "risks": "Equity prices can fall.", "assumptions": "Five-year horizon."})
        r = api.post(f"/v1/recommendations/{draft['id']}/publish", headers=h)
        assert r.status_code == 200, r.text
        out = r.json()
        assert out["status"] == "adviser_approved" and out["version"] == 1 and out["published_by"] == "Asha Rao"
        assert out["impact"]["estimates_note"] and "after" in out["impact"]
        v = db.scalar(select(RecommendationVersion).where(RecommendationVersion.proposal_id == draft["id"]))
        assert v.published_by_name == "Asha Rao" and len(v.content_sha256) == 64
        assert db.get(Proposal, draft["id"]).client_confirmed_at is None  # publishing placed no trade
        inbox = api.get("/v1/me/advice", headers=ch).json()
        assert inbox[0]["rationale"].startswith("You have cash idle") and inbox[0]["can_respond"]

    def test_publish_needs_a_note_the_adviser_has_seen(self, api, db, people):
        cid, ch, h = self._client_with_adviser(api, db)
        draft = self._draft(api, db, cid, h, client_note="", rationale="A low-cost core fund suits your long horizon.")
        r = api.post(f"/v1/recommendations/{draft['id']}/publish", headers=h)
        assert r.status_code == 422 and "note in plain words" in r.text
        assert api.get("/v1/me/advice", headers=ch).json() == []
        # Drafting the note publishes nothing: the adviser reads it on the draft first.
        r = api.post(f"/v1/recommendations/{draft['id']}/note", headers=h)
        assert r.status_code == 200 and r.json()["status"] == "proposed" and r.json()["client_note"]
        assert api.get("/v1/me/advice", headers=ch).json() == []
        assert api.post(f"/v1/recommendations/{draft['id']}/note", headers=ch).status_code == 403
        assert api.post(f"/v1/recommendations/{draft['id']}/publish", headers=h).status_code == 200
        assert api.post(f"/v1/recommendations/{draft['id']}/note", headers=h).status_code == 409

    def test_revising_keeps_the_client_on_the_published_version(self, api, db, people):
        cid, ch, h = self._client_with_adviser(api, db)
        draft = self._draft(api, db, cid, h, rationale="A low-cost core fund suits your long horizon.")
        api.post(f"/v1/recommendations/{draft['id']}/publish", headers=h)
        api.post(f"/v1/recommendations/{draft['id']}/revise", headers=h)
        api.patch(f"/v1/recommendations/{draft['id']}", headers=h, json={"summary": "Working change", "rationale": "Still drafting this new text."})
        seen = api.get(f"/v1/recommendations/{draft['id']}", headers=ch).json()
        assert seen["rationale"] == "A low-cost core fund suits your long horizon." and seen["status"] == "being_revised"
        assert not seen["can_respond"]
        r = api.post(f"/v1/recommendations/{draft['id']}/publish", headers=h).json()
        assert r["version"] == 2 and len(r["versions"]) == 2

    def test_client_can_ask_a_question_and_the_adviser_answers(self, api, db, people):
        cid, ch, h = self._client_with_adviser(api, db)
        draft = self._draft(api, db, cid, h, rationale="A low-cost core fund suits your long horizon.")
        api.post(f"/v1/recommendations/{draft['id']}/publish", headers=h)
        r = api.post(f"/v1/recommendations/{draft['id']}/messages", json={"body": "What if markets fall next month?"}, headers=ch)
        assert r.status_code == 201 and r.json()["client_response"] == "question"
        dash = api.get("/v1/advisor/dashboard", headers=h).json()
        assert any("question" in reason for c in dash["needs_attention"] for reason in c["attention"])
        r = api.post(f"/v1/recommendations/{draft['id']}/messages", json={"body": "We invest in parts over three months."}, headers=h)
        assert [m["role"] for m in r.json()["messages"]] == ["client", "adviser"]

    def test_client_approval_goes_through_the_gate(self, api, db, people):
        cid, ch, h = self._client_with_adviser(api, db)
        draft = self._draft(api, db, cid, h, rationale="A low-cost core fund suits your long horizon.")
        api.post(f"/v1/recommendations/{draft['id']}/publish", headers=h)
        r = api.post(f"/v1/proposals/{draft['id']}/confirm", headers=ch)
        assert r.status_code == 200
        # A new client has no verified KYC, signed profile or agreement yet, so the gatekeeper stops it.
        assert r.json()["status"] == "blocked"
        assert set(r.json()["failed"]) >= {"KYC", "RISK_PROFILE", "AGREEMENT"}

    def test_a_client_cannot_act_on_another_accounts_recommendation(self, api, db, people, login):
        cid, ch, h = self._client_with_adviser(api, db)
        draft = self._draft(api, db, cid, h, rationale="A low-cost core fund suits your long horizon.")
        api.post(f"/v1/recommendations/{draft['id']}/publish", headers=h)
        other = login("client")
        assert api.post(f"/v1/proposals/{draft['id']}/confirm", headers=other).status_code == 404
        assert api.post(f"/v1/proposals/{draft['id']}/reject", json={"reason": "Not for me"}, headers=other).status_code == 404
        assert api.post(f"/v1/recommendations/{draft['id']}/messages", json={"body": "hello"}, headers=other).status_code == 404

    def test_ending_removes_access_but_the_client_keeps_published_advice(self, api, db, people):
        cid, ch, h = self._client_with_adviser(api, db)
        draft = self._draft(api, db, cid, h, rationale="A low-cost core fund suits your long horizon.")
        api.post(f"/v1/recommendations/{draft['id']}/publish", headers=h)
        unpublished = self._draft(api, db, cid, h)
        aid = api.get("/v1/me/advisor", headers=ch).json()["active"]["id"]
        assert api.post(f"/v1/assignments/{aid}/end", json={"reason": "Moving abroad"}, headers=ch).status_code == 200
        assert api.get(f"/v1/advisor/clients/{cid}/workspace", headers=h).status_code == 403
        assert api.get(f"/v1/recommendations/{draft['id']}", headers=h).status_code == 403
        inbox = api.get("/v1/me/advice", headers=ch).json()
        assert [x["id"] for x in inbox] == [draft["id"]] and unpublished["id"] not in str(inbox)
        r = api.post(f"/v1/proposals/{draft['id']}/confirm", headers=ch)
        assert r.status_code == 409 and "no longer your adviser" in r.text


class TestStaffAccess:
    def test_public_signup_only_ever_makes_clients(self, api, db):
        r = api.post("/v1/auth/signup", json={**NEW_CLIENT, "role": "adviser"})
        assert r.json()["user"]["role"] == "client"

    def test_portal_mismatch_is_refused(self, api, db, login):
        r = api.post("/v1/auth/login", json={"email": "priya@northstar.test", "password": PW, "portal": "advisor"})
        assert r.status_code == 403 and "Client sign in" in r.text
        r = api.post("/v1/auth/login", json={"email": "adviser@northstar.test", "password": PW, "portal": "client"})
        assert r.status_code == 403 and "Advisor sign in" in r.text

    def test_invitation_creates_an_adviser(self, api, db, login):
        assert api.post("/v1/firm/invitations", json={"email": "nisha.rao@gmail.com", "name": "Nisha Rao", "role": "adviser"},
                        headers=login("adviser")).status_code == 403
        r = api.post("/v1/firm/invitations", json={"email": "nisha.rao@gmail.com", "name": "Nisha Rao", "role": "adviser"},
                     headers=login("admin"))
        assert r.status_code == 201
        token = r.json()["sandbox_message"]["body"].split("token=")[1].split()[0]
        assert api.get(f"/v1/auth/invitations/{token}").json()["role"] == "adviser"
        r = api.post("/v1/auth/invitations/accept", json={"token": token, "password": "Harbour#Lights9"})
        assert r.status_code == 201 and r.json()["user"]["role"] == "adviser"
        assert api.post("/v1/auth/invitations/accept", json={"token": token, "password": "Harbour#Lights9"}).status_code == 400

    def test_admin_cannot_invite_an_admin(self, api, db, login):
        r = api.post("/v1/firm/invitations", json={"email": "x.y@gmail.com", "name": "X Y", "role": "admin"}, headers=login("admin"))
        assert r.status_code == 422


class TestSessions:
    def test_web_session_is_an_httponly_cookie_and_changes_need_the_app_header(self, api, db):
        r = api.post("/v1/auth/login", json={"email": "adviser@northstar.test", "password": PW}, headers={"X-Magellan-CSRF": "1"})
        assert r.status_code == 200 and "token" not in r.json()
        cookie = next(c for c in r.headers.get_list("set-cookie") if c.startswith("mgl_staff_session="))
        assert "HttpOnly" in cookie and "samesite=lax" in cookie.lower()
        staff = {"X-Magellan-Session": "staff"}
        assert api.get("/v1/me", headers=staff).json()["user"]["email"] == "adviser@northstar.test"
        # Another site can make the browser send the cookie, but cannot add this header.
        assert api.post("/v1/copilot/ask", json={"question": "How many clients?"}, headers=staff).status_code == 403
        api.post("/v1/auth/logout", headers={"X-Magellan-CSRF": "1", **staff})
        assert api.get("/v1/me", headers=staff).status_code == 401

    def test_client_and_adviser_can_be_signed_in_side_by_side_in_one_browser(self, api, db):
        csrf = {"X-Magellan-CSRF": "1"}
        assert api.post("/v1/auth/login", json={"email": "priya@northstar.test", "password": PW}, headers=csrf).status_code == 200
        assert api.post("/v1/auth/login", json={"email": "adviser@northstar.test", "password": PW}, headers=csrf).status_code == 200
        client, staff = {"X-Magellan-Session": "client"}, {"X-Magellan-Session": "staff"}
        assert api.get("/v1/me", headers=client).json()["user"]["role"] == "client"
        assert api.get("/v1/me", headers=staff).json()["user"]["role"] == "adviser"
        # Without saying which, two sessions are ambiguous, so neither is used.
        assert api.get("/v1/me").status_code == 401
        # Signing out of the client tab leaves the adviser tab signed in.
        api.post("/v1/auth/logout", headers={**csrf, **client})
        assert api.get("/v1/me", headers=client).status_code == 401
        assert api.get("/v1/me", headers=staff).json()["user"]["role"] == "adviser"

    def test_a_cookie_is_only_accepted_for_its_own_kind_of_session(self, api, db):
        from app.security import SESSION_COOKIES

        r = api.post("/v1/auth/login", json={"email": "priya@northstar.test", "password": PW}, headers={"X-Magellan-CSRF": "1"})
        assert r.status_code == 200
        token = api.cookies.get(SESSION_COOKIES["client"])
        api.cookies.clear()
        api.cookies.set(SESSION_COOKIES["staff"], token)  # a client's token placed in the staff cookie
        assert api.get("/v1/me", headers={"X-Magellan-Session": "staff"}).status_code == 401

    def test_phone_keeps_using_a_bearer_token(self, api, db):
        r = api.post("/v1/auth/login", json={"email": "adviser@northstar.test", "password": PW})
        assert r.json()["token"]


class TestDrafts:
    def test_autosave_is_private_and_follows_access(self, api, db, people):
        cid, ch = new_client(api)
        h = asha(api)
        assign(api, h, cid, ch)
        body = {"kind": "recommendation", "ref_id": "new", "client_id": cid, "section": "rationale",
                "payload": {"rationale": "Half-written thought"}}
        assert api.put("/v1/drafts", json=body, headers=h).status_code == 200
        got = api.get(f"/v1/drafts?kind=recommendation&ref_id=new&client_id={cid}", headers=h).json()
        assert got["section"] == "rationale" and got["payload"]["rationale"] == "Half-written thought"
        assert api.get(f"/v1/drafts?kind=recommendation&ref_id=new&client_id={cid}", headers=rahul(api)).status_code == 403
        assert api.put("/v1/drafts", json=body, headers=ch).status_code == 403
        aid = api.get("/v1/me/advisor", headers=ch).json()["active"]["id"]
        api.post(f"/v1/assignments/{aid}/end", json={"reason": "Changed my mind"}, headers=ch)
        assert api.get(f"/v1/drafts?kind=recommendation&ref_id=new&client_id={cid}", headers=h).status_code == 403


class TestOtpIsNeverStored:
    def test_code_is_not_in_the_outbox_or_session(self, api, db):
        from app.agents.ekyc_flow import aadhaar_valid
        from app.models import KycSession

        cid, ch = new_client(api)
        api.post(f"/v1/clients/{cid}/onboarding", headers=ch)
        aadhaar = next(f"99994105705{d}" for d in range(10) if aadhaar_valid(f"99994105705{d}"))
        r = api.post(f"/v1/clients/{cid}/kyc/session", headers=ch, json={
            "name": "Meera Pillai", "date_of_birth": "1992-04-12", "pan": "ABCPP1234Q", "aadhaar": aadhaar, "consent": True})
        assert r.status_code == 201, r.text
        code = r.json()["sandbox_message"]["body"][:6]
        assert code.isdigit()
        sms = db.scalars(select(OutboxMessage).where(OutboxMessage.channel == "sms")).all()
        assert sms and all(code not in m.body for m in sms)
        session = db.scalar(select(KycSession).where(KycSession.client_id == cid))
        assert code not in str(session.data)
        again = api.get(f"/v1/clients/{cid}/kyc/session", headers=ch).json()["session"]
        assert again["step"] == "otp" and again["otp_expires_at"] and again["otp_resend_at"]


@pytest.fixture()
def sent_push(monkeypatch):
    from app import push

    sent = []
    monkeypatch.setattr(push, "notify_users", lambda db, ids, title, body, data=None: sent.append({"title": title, "body": body}) or 1)
    return sent



class TestAdviserApplications:
    BODY = {"name": "Kabir Shah", "email": "kabir.shah@gmail.com", "mobile": "9812345670", "password": "Monsoon#Bay77",
            "nism_xa": "NISM-XA-2024-118822", "nism_xb": "NISM-XB-2024-118823", "experience_years": 4, "accept_terms": True}

    def test_applying_gives_no_access_until_approved(self, api, db, login):
        r = api.post("/v1/auth/adviser-applications", json=self.BODY)
        assert r.status_code == 201, r.text
        token = r.json()["status_token"]
        r = api.post("/v1/auth/login", json={"email": self.BODY["email"], "password": self.BODY["password"]})
        assert r.status_code == 403 and "waiting" in r.text
        assert db.scalar(select(User).where(User.email == self.BODY["email"])) is None
        apps = api.get("/v1/firm/adviser-applications", headers=login("admin")).json()
        aid = next(a["id"] for a in apps if a["email"] == self.BODY["email"])
        assert api.post(f"/v1/firm/adviser-applications/{aid}/approve", json={}, headers=login("adviser")).status_code == 403
        assert api.post(f"/v1/firm/adviser-applications/{aid}/approve", json={}, headers=login("admin")).status_code == 200
        assert api.get(f"/v1/auth/adviser-applications/status?token={token}").json()["status"] == "approved"
        h = sign_in(api, self.BODY["email"], self.BODY["password"], portal="advisor")
        assert api.get("/v1/advisor/dashboard", headers=h).status_code == 200

    def test_rejected_applicant_cannot_sign_in(self, api, db, login):
        api.post("/v1/auth/adviser-applications", json=self.BODY)
        aid = api.get("/v1/firm/adviser-applications", headers=login("admin")).json()[0]["id"]
        assert api.post(f"/v1/firm/adviser-applications/{aid}/reject", json={"note": "Certificates expired"}, headers=login("admin")).status_code == 200
        r = api.post("/v1/auth/login", json={"email": self.BODY["email"], "password": self.BODY["password"]})
        assert r.status_code == 403 and "not approved" in r.text

    def test_demo_firm_approval_happens_after_the_wait_and_is_marked_simulated(self, api, db, monkeypatch):
        from datetime import timedelta

        from app import applications
        from app.models import AdviserApplication

        monkeypatch.setattr(applications, "auto_approval_seconds", lambda: 10)
        token = api.post("/v1/auth/adviser-applications", json=self.BODY).json()["status_token"]
        assert api.get(f"/v1/auth/adviser-applications/status?token={token}").json()["status"] == "pending"
        a = db.scalar(select(AdviserApplication))
        a.created_at -= timedelta(seconds=11)
        db.commit()
        out = api.get(f"/v1/auth/adviser-applications/status?token={token}").json()
        assert out["status"] == "approved" and out["simulated"] and "simulated" in out["decided_by"]

    def test_wrong_password_on_a_pending_application_says_nothing(self, api, db):
        api.post("/v1/auth/adviser-applications", json=self.BODY)
        r = api.post("/v1/auth/login", json={"email": self.BODY["email"], "password": "Wrong#Pass99"})
        assert r.status_code == 401

    def test_duplicate_and_same_certificates_are_refused(self, api, db):
        assert api.post("/v1/auth/adviser-applications", json={**self.BODY, "nism_xb": self.BODY["nism_xa"]}).status_code == 422
        api.post("/v1/auth/adviser-applications", json=self.BODY)
        assert api.post("/v1/auth/adviser-applications", json=self.BODY).status_code == 409


class TestPortfolioCheck:
    def test_scan_only_reads_and_the_adviser_decides_what_becomes_a_draft(self, api, db, people, login):
        h = asha(api)
        before = db.query(Proposal).count()
        out = api.post("/v1/advisor/rebalance/scan", headers=h)
        assert out.status_code == 200, out.text
        rows = out.json()["results"]
        assert rows and {r["outcome"] for r in rows} <= {"suggestion", "no_trades", "open_proposal", "in_band", "no_profile", "no_holdings"}
        db.expire_all()
        assert db.query(Proposal).count() == before  # the check itself drafts nothing
        suggestion = next(r for r in rows if r["outcome"] == "suggestion")
        assert suggestion["legs"] and suggestion["drift"]["breached"] and "estimated_tax" in suggestion
        cid = suggestion["client"]["id"]
        # Another adviser cannot accept on this client's behalf.
        assert api.post(f"/v1/advisor/clients/{cid}/rebalance/accept", headers=rahul(api)).status_code == 403
        r = api.post(f"/v1/advisor/clients/{cid}/rebalance/accept", headers=h)
        assert r.status_code == 201, r.text
        draft = r.json()
        assert draft["status"] == "proposed" and draft["version"] == 0 and draft["legs"]
        # Still private: the adviser has to explain and publish it before the client sees anything.
        assert db.get(Proposal, draft["id"]).published_at is None
        assert api.post(f"/v1/advisor/clients/{cid}/rebalance/accept", headers=h).status_code == 409
        again = api.post("/v1/advisor/rebalance/scan", headers=h).json()["results"]
        assert next(x for x in again if x["client"]["id"] == cid)["outcome"] == "open_proposal"

    def test_only_the_advisers_own_clients_are_checked(self, api, db, people):
        assert api.post("/v1/advisor/rebalance/scan", headers=rahul(api)).json()["results"] == []

    def test_dismissal_is_recorded(self, api, db, people):
        from app.models import AuditEvent

        h = asha(api)
        cid = api.get("/v1/advisor/clients", headers=h).json()[0]["id"]
        assert api.post(f"/v1/advisor/clients/{cid}/rebalance/dismiss", json={"reason": "Client is adding cash next week"}, headers=h).status_code == 200
        assert db.query(AuditEvent).filter_by(action="rebalance.analysis_dismissed", subject=cid).count() == 1


class TestTaxCheck:
    def test_scan_only_reads_and_the_adviser_decides_what_becomes_a_draft(self, api, db, people):
        h = asha(api)
        before = db.query(Proposal).count()
        out = api.post("/v1/advisor/tax/scan", headers=h)
        assert out.status_code == 200, out.text
        body = out.json()
        assert body["thresholds"] == {"min_loss": 5000.0, "min_net_saving": 1000.0}
        rows = body["results"]
        assert rows and {r["outcome"] for r in rows} <= {"suggestion", "no_saving", "open_proposal", "no_losses", "no_profile", "no_holdings"}
        assert all(r["note"] for r in rows)  # every client says why, so an empty result is never a mystery
        db.expire_all()
        assert db.query(Proposal).count() == before  # the scan itself drafts nothing
        found = next(r for r in rows if r["outcome"] == "suggestion")
        assert found["estimated_saving"] > 0 and found["tax_after"] < found["tax_before"]
        assert any(o["actionable"] and o["replacement"] for o in found["opportunities"])
        cid = found["client"]["id"]
        # Another adviser cannot accept on this client's behalf.
        assert api.post(f"/v1/advisor/clients/{cid}/tax/accept", headers=rahul(api)).status_code == 403
        r = api.post(f"/v1/advisor/clients/{cid}/tax/accept", headers=h)
        assert r.status_code == 201, r.text
        draft = r.json()
        assert draft["kind"] == "tax_harvest" and draft["status"] == "proposed" and draft["version"] == 0
        sides = {leg["side"] for leg in draft["legs"]}
        assert sides == {"sell", "buy"}  # every sale is paired with a similar fund, so allocation holds
        assert db.get(Proposal, draft["id"]).published_at is None
        assert api.post(f"/v1/advisor/clients/{cid}/tax/accept", headers=h).status_code == 409
        again = api.post("/v1/advisor/tax/scan", headers=h).json()["results"]
        assert next(x for x in again if x["client"]["id"] == cid)["outcome"] == "open_proposal"

    def test_only_the_advisers_own_clients_are_scanned(self, api, db, people):
        assert api.post("/v1/advisor/tax/scan", headers=rahul(api)).json()["results"] == []

    def test_nothing_to_draft_is_refused_and_dismissal_is_recorded(self, api, db, people):
        from app.models import AuditEvent

        h = asha(api)
        rows = api.post("/v1/advisor/tax/scan", headers=h).json()["results"]
        cid = next(r for r in rows if r["outcome"] == "no_losses")["client"]["id"]
        assert api.post(f"/v1/advisor/clients/{cid}/tax/accept", headers=h).status_code == 409
        assert api.post(f"/v1/advisor/clients/{cid}/tax/dismiss", json={"reason": "Client expects gains later"}, headers=h).status_code == 200
        assert db.query(AuditEvent).filter_by(action="tax_harvest.analysis_dismissed", subject=cid).count() == 1


    def test_an_advisers_own_run_never_drafts_for_another_advisers_client(self, api, db, people):
        before = db.query(Proposal).count()
        for agent in ("tax_harvester", "rebalancer"):
            r = api.post(f"/v1/agents/{agent}/run", headers=rahul(api))
            assert r.status_code == 200 and r.json()["proposals"] == 0, r.text
        db.expire_all()
        assert db.query(Proposal).count() == before

    def test_a_lone_stock_swaps_within_its_asset_class_and_says_so(self, db, people):
        from app.agents import tax_harvester
        from app.models import Instrument

        stock = db.query(Instrument).filter_by(code="INFY").one()
        assert db.query(Instrument).filter(Instrument.sub_class == stock.sub_class, Instrument.id != stock.id).count() == 0
        swap = tax_harvester.replacement_for(db, stock)
        assert swap is not None and swap.asset_class == "equity" and swap.kind == "equity" and swap.id != stock.id
        assert "changes the sector or style" in tax_harvester._note(5000, swap, 20000, stock)
        fund = db.query(Instrument).filter_by(code="PP-FX-D").one()
        assert tax_harvester.replacement_for(db, fund).sub_class == fund.sub_class


class TestAdviserCompliance:
    """Fees, the audit trail and grievances: an adviser works with their own clients' records and nobody else's."""

    def test_firm_wide_records_are_closed_to_advisers(self, api, people):
        h = asha(api)
        for path in ("/v1/invoices", "/v1/fees/families", "/v1/audit/events", "/v1/audit/verify", "/v1/grievances", "/v1/alerts"):
            assert api.get(path, headers=h).status_code == 403, path
        for agent in ("orchestrator", "sentinel"):
            assert api.post(f"/v1/agents/{agent}/run", headers=h).status_code == 403

    def test_billing_covers_only_my_clients_and_respects_the_family_limit(self, api, db, people):
        from app.models import Invoice

        assert api.post("/v1/advisor/fees/run", headers=rahul(api)).json()["invoices"] == 0
        before = db.query(Invoice).count()
        h = asha(api)
        run = api.post("/v1/advisor/fees/run", headers=h)
        assert run.status_code == 200 and run.json()["invoices"] > 0, run.text
        assert api.post("/v1/advisor/fees/run", headers=h).json()["invoices"] == 0  # once a quarter
        out = api.get("/v1/advisor/fees", headers=h).json()
        mine = {c["id"] for c in api.get("/v1/advisor/clients", headers=h).json()}
        assert out["invoices"] and {i["client_id"] for i in out["invoices"]} <= mine
        assert out["limits"]["aua_cap_pct"] == 2.5 and out["limits"]["flat_cap_rupees"] > 0
        capped = [f for f in out["families"] if f["cap_applies"]]
        assert capped and all(f["billed"] <= f["cap"] for f in capped)
        db.expire_all()
        assert db.query(Invoice).count() == before + run.json()["invoices"]
        assert api.get("/v1/advisor/fees", headers=rahul(api)).json()["invoices"] == []

    def test_audit_trail_is_scoped_to_my_clients_and_verifies(self, api, db, people):
        from app.models import AuditEvent, Proposal

        h = asha(api)
        clients = api.get("/v1/advisor/clients", headers=h).json()
        cid = next(c["id"] for c in clients if c["name"] == "Priya Nair")
        api.post("/v1/advisor/rebalance/scan", headers=h)
        mine = api.get("/v1/advisor/audit/events?limit=200", headers=h).json()
        assert mine["total"] > 0 and mine["events"]
        one = api.get(f"/v1/advisor/audit/events?client_id={cid}&limit=200", headers=h).json()
        assert 0 < one["total"] <= mine["total"]
        allowed = {cid} | {x.id for x in db.query(Proposal).filter_by(client_id=cid)}
        direct = [e for e in one["events"] if e["subject"].startswith(("cl_", "prp_"))]
        assert direct and all(e["subject"] in allowed for e in direct)
        # Rahul has no clients: he sees his own actions only, never Asha's clients.
        theirs = api.get("/v1/advisor/audit/events?limit=200", headers=rahul(api)).json()["events"]
        rahul_id = db.query(User).filter_by(email="rahul@northstar.test").one().id
        assert all(e["actor"].endswith(rahul_id) for e in theirs)
        assert api.get(f"/v1/advisor/audit/events?client_id={cid}", headers=rahul(api)).status_code == 403
        assert api.get(f"/v1/advisor/clients/{cid}/audit/export", headers=rahul(api)).status_code == 403
        v = api.post(f"/v1/advisor/audit/verify?client_id={cid}", headers=h).json()
        assert v["valid"] is True and v["checked"] > 0 and v["entries_in_scope"] == one["total"]
        assert db.query(AuditEvent).filter_by(action="audit.verified", subject=cid).count() == 1
        pack = api.get(f"/v1/advisor/clients/{cid}/audit/export", headers=h).json()
        assert pack["chain"]["valid"] and pack["entries"] == len(pack["events"]) > 0
        seqs = [e["seq"] for e in pack["events"]]
        assert seqs == sorted(seqs) and all(len(e["hash"]) == 64 for e in pack["events"])

    def test_complaints_go_to_the_clients_own_adviser(self, api, db, people):
        h = asha(api)
        assert api.post("/v1/advisor/grievances/sync", headers=rahul(api)).json() == {"new": 0, "clients": 0}
        assert api.post("/v1/advisor/grievances/sync", headers=h).json()["new"] == 1
        out = api.get("/v1/advisor/grievances", headers=h).json()
        g = out["grievances"][0]
        mine = {c["id"] for c in api.get("/v1/advisor/clients", headers=h).json()}
        assert g["client_id"] in mine and g["client_name"] and g["category"] and g["route_to"] and g["status"] == "atr_drafted"
        assert api.get("/v1/advisor/grievances", headers=rahul(api)).json()["grievances"] == []
        text = g["draft_atr"].replace("[Adviser to complete]", "Reviewed the advice record and the signed risk profile")
        # A colleague cannot file on it, and the placeholders must be completed first.
        assert api.post(f"/v1/grievances/{g['id']}/file-atr", json={"text": text}, headers=rahul(api)).status_code == 404
        assert api.post(f"/v1/grievances/{g['id']}/file-atr", json={"text": g["draft_atr"]}, headers=h).status_code == 422
        assert api.post(f"/v1/grievances/{g['id']}/file-atr", json={"text": text}, headers=h).json()["status"] == "atr_filed"



class TestBadges:
    def test_counts_show_what_is_waiting_and_where(self, api, db, people):
        h = rahul(api)
        assert api.get("/v1/advisor/badges", headers=h).json() == {"requests": 0, "attention": 0, "grievances": 0}
        cid, ch = new_client(api)
        row = ask(api, ch, h)
        assert api.get("/v1/advisor/badges", headers=h).json()["requests"] == 1
        api.post(f"/v1/assignments/{row['id']}/accept", headers=h)
        badges = api.get("/v1/advisor/badges", headers=h).json()
        assert badges["requests"] == 0
        # A brand-new client is missing paperwork, so they need attention: the dashboard links straight to them.
        assert badges["attention"] == api.get("/v1/advisor/dashboard", headers=h).json()["counts"]["needs_attention"] == 1

    def test_only_advisers(self, api, login):
        assert api.get("/v1/advisor/badges", headers=login("client")).status_code == 403
