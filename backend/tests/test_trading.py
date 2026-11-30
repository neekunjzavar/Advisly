"""Shares and ETFs trade in whole shares (quantity x price); mutual funds are bought for a rupee amount."""
from datetime import date

import pytest
from sqlalchemy import select

from app import trading
from app.agents import order_router
from app.agents.base import run_agent
from app.models import CashBalance, Client, Instrument, Lot, Proposal, User


def by_code(db, code):
    return db.scalar(select(Instrument).where(Instrument.code == code))


@pytest.fixture()
def priya(db, login):
    user = db.query(User).filter_by(email="priya@northstar.test").one()
    return user.client_id, login("client")


class TestSizing:
    def test_rupees_of_a_share_buy_whole_shares_and_leave_the_change(self, db):
        infy = by_code(db, "INFY")
        infy.last_price = 1084.5
        leg = trading.leg(infy, "buy", "test", amount=12_000)
        assert (leg["unit"], leg["quantity"], leg["amount"]) == ("shares", 11.0, 11_929.5)

    def test_less_than_one_share_is_no_trade(self, db):
        lt = by_code(db, "LT")
        lt.last_price = 4190.6
        assert trading.leg(lt, "buy", "test", amount=4_000) is None

    def test_a_sale_never_exceeds_the_shares_held(self, db):
        infy = by_code(db, "INFY")
        infy.last_price = 1000.0
        leg = trading.leg(infy, "sell", "test", amount=50_000, held=12.0)
        assert (leg["quantity"], leg["amount"]) == (12.0, 12_000.0)

    def test_a_fund_is_bought_for_the_amount_in_fractional_units(self, db):
        fund = by_code(db, "MIR-LC-D")
        fund.last_price = 133.215
        leg = trading.leg(fund, "buy", "test", amount=12_000)
        assert (leg["unit"], leg["amount"], leg["quantity"]) == ("rupees", 12_000.0, 90.08)

    def test_redeeming_the_whole_fund_holding_by_amount_sells_exactly_what_is_held(self, db):
        # 6,49,999.99 / 201.5371 is 3225.2126...: rounding to three decimals gave 3225.213, more than is held.
        fund = by_code(db, "MIR-LC-D")
        fund.last_price = 201.5371
        leg = trading.leg(fund, "sell", "test", amount=649_999.99, held=3225.2126)
        assert leg["quantity"] == 3225.2126

    def test_a_fund_redemption_never_rounds_units_up(self, db):
        fund = by_code(db, "MIR-LC-D")
        fund.last_price = 201.5371
        leg = trading.leg(fund, "sell", "test", amount=100_000)
        assert leg["quantity"] == 496.186 and leg["quantity"] * fund.last_price <= 100_000

    def test_plain_words_for_the_client_note(self, db):
        infy = by_code(db, "INFY")
        infy.last_price = 1084.5
        assert trading.describe(trading.leg(infy, "buy", "", amount=50_000)) == "Buy 46 shares of Infosys Ltd (about ₹49,887)"
        assert trading.describe(trading.leg(by_code(db, "MIR-LC-D"), "buy", "", amount=50_000)).startswith("Invest ₹50,000 in Mirae")


class TestAgentsUseWholeShares:
    def test_every_share_and_etf_leg_the_agents_draft_is_whole(self, api, login, db):
        api.post("/v1/agents/rebalancer/run", headers=login("adviser"))
        legs = [leg for p in db.scalars(select(Proposal)).all() for leg in p.legs]
        exchange = [leg for leg in legs if leg.get("unit") == "shares"]
        assert exchange, "the seeded books hold shares and ETFs, so some baskets should trade them"
        for leg in exchange:
            assert leg["quantity"] == int(leg["quantity"]) and leg["quantity"] >= 1
            assert leg["amount"] == pytest.approx(leg["quantity"] * leg["price"], abs=0.01)


class TestExecution:
    def test_router_fills_whole_shares_at_the_fill_price(self, db):
        client = db.scalar(select(Client).where(Client.name == "Priya Nair"))
        infy = by_code(db, "INFY")
        infy.last_price = 1000.0
        leg = trading.leg(infy, "buy", "test", amount=12_500)  # 12 shares at 1,000
        infy.last_price = 1010.0  # the price moved before the fill
        cash_before = db.get(CashBalance, client.id).amount
        with run_agent(db, client.firm_id, "order_router", "test") as ctx:
            paid = order_router.apply_buy(ctx, client, leg, date.today())
        lot = db.scalars(select(Lot).where(Lot.client_id == client.id, Lot.instrument_id == infy.id)
                         .order_by(Lot.acquired_on.desc())).first()
        assert (lot.quantity, lot.unit_cost, paid) == (12.0, 1010.0, 12_120.0)
        assert db.get(CashBalance, client.id).amount == pytest.approx(cash_before - 12_120.0)


class TestAdviserBaskets:
    def _draft(self, api, login, db, serve, legs):
        client = db.scalar(select(Client).where(Client.name == "Priya Nair"))  # Asha Rao already advises her
        return api.post(f"/v1/advisor/clients/{client.id}/recommendations", json={"summary": "t", "legs": legs},
                        headers=login("adviser"))

    def test_shares_by_quantity_funds_by_amount(self, api, login, db, serve):
        infy, fund = by_code(db, "INFY"), by_code(db, "PP-FX-D")
        r = self._draft(api, login, db, serve, [{"instrument_id": infy.id, "side": "buy", "quantity": 10},
                                               {"instrument_id": fund.id, "side": "buy", "amount": 25_000}])
        assert r.status_code == 201, r.text
        legs = {leg["code"]: leg for leg in r.json()["legs"]}
        assert (legs["INFY"]["unit"], legs["INFY"]["quantity"]) == ("shares", 10.0)
        assert legs["INFY"]["amount"] == pytest.approx(10 * infy.last_price, abs=0.01)
        assert (legs["PP-FX-D"]["unit"], legs["PP-FX-D"]["amount"]) == ("rupees", 25_000.0)

    @pytest.mark.parametrize("leg, words", [
        ({"side": "buy", "quantity": 2.5}, "whole"),
        ({"side": "buy"}, "how many shares"),
    ])
    def test_part_shares_or_no_quantity_are_refused(self, api, login, db, serve, leg, words):
        r = self._draft(api, login, db, serve, [{"instrument_id": by_code(db, "INFY").id, **leg}])
        assert r.status_code == 422 and words in r.json()["detail"]

    def test_funds_are_not_bought_by_units(self, api, login, db, serve):
        r = self._draft(api, login, db, serve, [{"instrument_id": by_code(db, "PP-FX-D").id, "side": "buy", "quantity": 10}])
        assert r.status_code == 422 and "amount" in r.json()["detail"]


class TestDeclaringHoldings:
    def test_shares_are_declared_by_count_and_price_per_share(self, api, db, priya):
        cid, h = priya
        infy = by_code(db, "INFY")
        r = api.post(f"/v1/clients/{cid}/holdings", json={"instrument_id": infy.id, "quantity": 15, "price": 1500,
                                                          "acquired_on": "2025-01-10"}, headers=h)
        assert r.status_code == 201, r.text
        lot = next(x for x in r.json()["lots"] if x["id"] == r.json()["added"])
        assert (lot["quantity"], lot["unit_cost"], lot["invested"], lot["unit"]) == (15, 1500, 22_500, "shares")

    def test_shares_need_a_whole_count(self, api, db, priya):
        cid, h = priya
        body = {"instrument_id": by_code(db, "INFY").id, "acquired_on": "2025-01-10"}
        assert "how many shares" in api.post(f"/v1/clients/{cid}/holdings", json={**body, "amount": 10_000}, headers=h).json()["detail"]
        assert "whole" in api.post(f"/v1/clients/{cid}/holdings", json={**body, "quantity": 1.5}, headers=h).json()["detail"]

    def test_funds_are_still_declared_by_amount(self, api, db, priya):
        cid, h = priya
        r = api.post(f"/v1/clients/{cid}/holdings", json={"instrument_id": by_code(db, "PP-FX-D").id, "amount": 10_000,
                                                          "acquired_on": "2025-01-10"}, headers=h)
        lot = next(x for x in r.json()["lots"] if x["id"] == r.json()["added"])
        assert lot["unit"] == "units" and lot["invested"] == pytest.approx(10_000, abs=1)


class TestOldPurchases:
    def test_an_old_share_purchase_uses_that_days_nse_close_and_warns_about_bonuses(self, api, db, priya, settings, monkeypatch):
        from app.integrations import nse

        monkeypatch.setattr(settings, "nse_feed_url", "http://market-feed:3010")
        asked = []
        monkeypatch.setattr(nse, "close_on", lambda symbol, day: asked.append((symbol, day)) or (date(2002, 6, 12), 3478.6))
        cid, h = priya
        r = api.post(f"/v1/clients/{cid}/holdings", json={"instrument_id": by_code(db, "INFY").id, "quantity": 10,
                                                          "acquired_on": "2002-06-12"}, headers=h).json()
        lot = next(x for x in r["lots"] if x["id"] == r["added"])
        assert asked == [("INFY", date(2002, 6, 12))] and lot["unit_cost"] == 3478.6
        assert "bonus" in r["note"] and "earliest price" not in r["note"]

    def test_the_contract_note_price_needs_no_lookup_or_warning(self, api, db, priya, settings, monkeypatch):
        from app.integrations import nse

        monkeypatch.setattr(settings, "nse_feed_url", "http://market-feed:3010")
        monkeypatch.setattr(nse, "close_on", lambda symbol, day: (date(2002, 6, 12), 3478.6))
        cid, h = priya
        r = api.post(f"/v1/clients/{cid}/holdings", json={"instrument_id": by_code(db, "INFY").id, "quantity": 80, "price": 43.48,
                                                          "acquired_on": "2002-06-12"}, headers=h).json()
        assert next(x for x in r["lots"] if x["id"] == r["added"])["unit_cost"] == 43.48 and r["note"] == ""

    def test_an_old_fund_purchase_uses_that_days_amfi_nav(self, api, db, priya, settings, monkeypatch):
        from app.integrations import amfi

        monkeypatch.setattr(settings, "mf_history_url", "https://api.mfapi.in/mf/{code}")
        monkeypatch.setattr(amfi, "history", lambda code: [(date(2008, 1, 2), 24.5), (date(2008, 1, 4), 25.1)])
        cid, h = priya
        r = api.post(f"/v1/clients/{cid}/holdings", json={"instrument_id": by_code(db, "UTI-N50-D").id, "amount": 10_000,
                                                          "acquired_on": "2008-01-03"}, headers=h).json()
        lot = next(x for x in r["lots"] if x["id"] == r["added"])
        assert lot["unit_cost"] == 24.5 and r["note"] == ""  # the last NAV on or before the day

    def test_before_a_funds_history_the_note_says_so(self, api, db, priya, settings, monkeypatch):
        from app.integrations import amfi

        monkeypatch.setattr(settings, "mf_history_url", "https://api.mfapi.in/mf/{code}")
        monkeypatch.setattr(amfi, "history", lambda code: [(date(2013, 1, 2), 10.0)])
        cid, h = priya
        r = api.post(f"/v1/clients/{cid}/holdings", json={"instrument_id": by_code(db, "MIR-LC-D").id, "amount": 10_000,
                                                          "acquired_on": "2008-01-03"}, headers=h).json()
        assert "earliest price" in r["note"]
