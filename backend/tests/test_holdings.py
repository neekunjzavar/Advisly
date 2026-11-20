"""A client's own holdings, cash, finances and goals."""
from datetime import date, timedelta

import pytest

from app.models import AuditEvent, Client, Instrument, User


@pytest.fixture()
def priya(api, db, login):
    user = db.query(User).filter_by(email="priya@northstar.test").one()
    return user.client_id, login("client")


def instrument(db, code):
    return db.query(Instrument).filter_by(code=code).one()


class TestHoldings:
    def test_declare_uses_the_price_on_the_purchase_date(self, api, db, priya):
        cid, headers = priya
        before = len(api.get(f"/v1/clients/{cid}/holdings", headers=headers).json()["lots"])
        fund = instrument(db, "PP-FX-D")
        bought = (date.today() - timedelta(days=100)).isoformat()
        r = api.post(f"/v1/clients/{cid}/holdings", json={"instrument_id": fund.id, "amount": 50_000, "acquired_on": bought}, headers=headers)
        assert r.status_code == 201, r.text
        lot = next(x for x in r.json()["lots"] if x["id"] == r.json()["added"])
        assert len(r.json()["lots"]) == before + 1 and lot["invested"] == pytest.approx(50_000, abs=1) and r.json()["note"] == ""
        assert lot["unit_cost"] != pytest.approx(fund.last_price) and lot["value"] == pytest.approx(lot["quantity"] * fund.last_price, rel=1e-3)
        assert db.query(AuditEvent).filter_by(action="holding.declared").count() == 1

    def test_old_purchases_say_the_earliest_price_was_used(self, api, db, priya):
        cid, headers = priya
        r = api.post(f"/v1/clients/{cid}/holdings", json={"instrument_id": instrument(db, "GOLDBEES").id, "quantity": 100,
                                                           "acquired_on": "2015-06-01"}, headers=headers)
        assert r.status_code == 201 and "earliest price" in r.json()["note"]

    @pytest.mark.parametrize("body, status", [
        ({"amount": 0}, 422), ({"amount": -5}, 422), ({"acquired_on": "2999-01-01"}, 422), ({"acquired_on": "1980-01-01"}, 422),
        ({"instrument_id": "ins_nope"}, 404),
    ])
    def test_bad_input(self, api, db, priya, body, status):
        cid, headers = priya
        base = {"instrument_id": instrument(db, "PP-FX-D").id, "amount": 1000, "acquired_on": date.today().isoformat()}
        assert api.post(f"/v1/clients/{cid}/holdings", json={**base, **body}, headers=headers).status_code == status

    def test_aif_minimum_ticket(self, api, db, priya):
        cid, headers = priya
        r = api.post(f"/v1/clients/{cid}/holdings", json={"instrument_id": instrument(db, "HIM-AIF").id, "amount": 50_000,
                                                           "acquired_on": date.today().isoformat()}, headers=headers)
        assert r.status_code == 422 and "minimum investment" in r.json()["detail"]

    def test_remove_and_cash(self, api, db, priya):
        cid, headers = priya
        lots = api.get(f"/v1/clients/{cid}/holdings", headers=headers).json()["lots"]
        r = api.delete(f"/v1/clients/{cid}/holdings/{lots[0]['id']}", headers=headers)
        assert r.status_code == 200 and len(r.json()["lots"]) == len(lots) - 1
        assert api.delete(f"/v1/clients/{cid}/holdings/lot_nope", headers=headers).status_code == 404
        assert api.put(f"/v1/clients/{cid}/cash", json={"amount": 123_456}, headers=headers).json()["cash"] == 123_456
        assert api.put(f"/v1/clients/{cid}/cash", json={"amount": -1}, headers=headers).status_code == 422

    def test_another_client_and_compliance_cannot_change_them(self, api, db, priya, login):
        cid, _ = priya
        body = {"instrument_id": instrument(db, "PP-FX-D").id, "amount": 1000, "acquired_on": date.today().isoformat()}
        assert api.post(f"/v1/clients/{cid}/holdings", json=body, headers=login("blocked_client")).status_code == 404
        assert api.post(f"/v1/clients/{cid}/holdings", json=body, headers=login("compliance")).status_code == 403
        assert api.get(f"/v1/clients/{cid}/holdings", headers=login("compliance")).status_code == 200
        assert api.post(f"/v1/clients/{cid}/holdings", json=body, headers=login("adviser")).status_code == 201

    def test_sample_statement_only_into_an_empty_portfolio(self, api, db, priya, login):
        cid, headers = priya
        assert api.post(f"/v1/clients/{cid}/holdings/import-sample", headers=headers).status_code == 409
        kavya = db.query(Client).filter_by(name="Kavya Raman").first()
        # Still setting up her account: no holdings yet.
        r = api.post(f"/v1/clients/{kavya.id}/holdings/import-sample", headers=login("onboarding_client"))
        assert r.status_code == 409 and "Finish setting up your account" in r.json()["detail"]
        kavya.status = "active"
        db.commit()
        r = api.post(f"/v1/clients/{kavya.id}/holdings/import-sample", headers=login("onboarding_client"))
        assert r.status_code == 201 and r.json()["imported"] == 6 and r.json()["cash"] == 75_000
        detail = api.get(f"/v1/clients/{kavya.id}", headers=login("onboarding_client")).json()
        assert detail["valuation"]["total_value"] > 1_000_000 and detail["valuation"]["weights"]["equity"] > 70


class TestOnboardingClients:
    """Holdings, cash and the money plan open only once onboarding is done."""

    def test_nothing_can_be_added_before_onboarding_is_done(self, api, db, login):
        kavya = db.query(Client).filter_by(name="Kavya Raman").first()
        assert kavya.status == "onboarding"
        base = f"/v1/clients/{kavya.id}"
        body = {"instrument_id": instrument(db, "PP-FX-D").id, "amount": 1000, "acquired_on": date.today().isoformat()}
        for who in ("onboarding_client",):
            headers = login(who)
            for r in (api.post(f"{base}/holdings", json=body, headers=headers),
                      api.put(f"{base}/cash", json={"amount": 5000}, headers=headers),
                      api.put(f"{base}/finances", json={"monthly_income": 100_000, "monthly_expenses": 40_000, "monthly_emi": 0,
                                                        "emergency_fund": 0, "goals": []}, headers=headers)):
                assert r.status_code == 409 and "setting up" in r.json()["detail"], r.text

    def test_me_tells_the_apps_the_client_is_still_onboarding(self, api, login):
        assert api.get("/v1/me", headers=login("onboarding_client")).json()["user"]["client_status"] == "onboarding"
        assert api.get("/v1/me", headers=login("client")).json()["user"]["client_status"] == "active"
        assert "client_status" not in api.get("/v1/me", headers=login("adviser")).json()["user"]


class TestFinances:
    BODY = {"monthly_income": 150_000, "monthly_expenses": 70_000, "monthly_emi": 20_000, "emergency_fund": 270_000,
            "goals": [{"name": "College fund", "target_amount": 2_400_000, "target_year": date.today().year + 10}]}

    def test_save_and_derive(self, api, db, priya):
        cid, headers = priya
        assert api.get(f"/v1/clients/{cid}/finances", headers=headers).json()["set"] is False
        out = api.put(f"/v1/clients/{cid}/finances", json=self.BODY, headers=headers).json()
        assert out["surplus"] == 60_000 and out["savings_rate_pct"] == 40.0 and out["emergency_months"] == 3.0
        assert out["emi_share_pct"] == pytest.approx(13.3) and out["goals"][0]["monthly_needed_without_growth"] == 20_000
        db.expire_all()
        assert db.get(Client, cid).annual_income == 1_800_000  # drives the surcharge band

    def test_goal_in_the_past_and_negative_values(self, api, priya):
        cid, headers = priya
        bad_goal = {**self.BODY, "goals": [{"name": "Old goal", "target_amount": 1000, "target_year": 2001}]}
        r = api.put(f"/v1/clients/{cid}/finances", json=bad_goal, headers=headers)
        assert r.status_code == 422 and "past" in r.json()["detail"]
        assert api.put(f"/v1/clients/{cid}/finances", json={**self.BODY, "monthly_income": -1}, headers=headers).status_code == 422

    def test_the_copilot_can_recall_them(self, api, db, priya):
        from app.agents import memory
        from app.models import MemoryChunk

        cid, headers = priya
        api.put(f"/v1/clients/{cid}/finances", json=self.BODY, headers=headers)
        chunk = db.query(MemoryChunk).filter_by(namespace=memory.client_namespace(cid), title="Monthly finances and goals").one()
        assert "College fund" in chunk.text and "60,000" in chunk.text
