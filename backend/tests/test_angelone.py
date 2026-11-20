"""Connecting a client's Angel One account. Angel One itself is replaced by a stand-in with its response shapes."""
from datetime import date, timedelta

import httpx
import pytest
from sqlalchemy import select

from app import prices
from app.brokers import angelone, link
from app.models import AuditEvent, BrokerLink, CashBalance, Instrument, Lot, User, utcnow
from app.security import decrypt_field

HOLDINGS = {"holdings": [
    {"tradingsymbol": "GOLDBEES-EQ", "exchange": "NSE", "isin": "INF204KB17I5", "quantity": 45, "t1quantity": 0,
     "averageprice": 104.1, "ltp": 106.3},
    {"tradingsymbol": "INFY-EQ", "exchange": "NSE", "isin": "INE009A01021", "quantity": 8, "t1quantity": 2,
     "averageprice": 1450.0, "ltp": 1084.5},
    {"tradingsymbol": "SOLD-EQ", "exchange": "NSE", "isin": "", "quantity": 0, "t1quantity": 0, "averageprice": 10, "ltp": 9},
], "totalholding": {}}
POSITIONS = [{"tradingsymbol": "LT-EQ", "exchange": "NSE", "producttype": "DELIVERY", "netqty": "3", "buyavgprice": "4180", "ltp": "4190"},
             {"tradingsymbol": "TCS-EQ", "exchange": "NSE", "producttype": "INTRADAY", "netqty": "5", "buyavgprice": "3000"}]


def stand_in(responses: dict, seen: list | None = None) -> httpx.MockTransport:
    def handle(request: httpx.Request) -> httpx.Response:
        if seen is not None:
            seen.append(request)
        for path, data in responses.items():
            if request.url.path.endswith(path):
                if isinstance(data, httpx.Response):
                    return data
                return httpx.Response(200, json={"status": True, "message": "SUCCESS", "data": data})
        return httpx.Response(404, json={"status": False, "message": "not found"})
    return httpx.MockTransport(handle)


DEFAULT = {"getProfile": {"clientcode": "A1234567", "name": "Isha Verma"}, "getAllHolding": HOLDINGS,
           "getPosition": POSITIONS, "getRMS": {"availablecash": "25000.50"}}


REAL_CLIENT = angelone.Client


def factory(responses=None, seen=None):
    return lambda token: REAL_CLIENT(token, transport=stand_in(responses or DEFAULT, seen))


@pytest.fixture()
def priya(db, login):
    user = db.query(User).filter_by(email="priya@northstar.test").one()
    return db.get(__import__("app.models", fromlist=["Client"]).Client, user.client_id), login("client")


@pytest.fixture()
def configured(settings, monkeypatch):
    monkeypatch.setattr(settings, "angelone_api_key", "test-publisher-key")
    # Listed shares resolve without the market-feed service in tests.
    monkeypatch.setattr(prices, "ensure_listed",
                        lambda db, symbol: db.scalar(select(Instrument).where(Instrument.code == symbol)) or _raise())


def _raise():
    from fastapi import HTTPException
    raise HTTPException(404, "not listed")


class TestClient:
    def test_reads_holdings_positions_and_cash_with_the_session_token(self, configured):
        seen = []
        api = factory(seen=seen)("jwt-token")
        assert [(h.symbol, h.quantity, h.average_price) for h in api.holdings()] == [("GOLDBEES", 45, 104.1), ("INFY", 10, 1450.0)]
        assert [(h.symbol, h.quantity) for h in api.todays_buys()] == [("LT", 3)]  # intraday trades are not holdings
        assert api.available_cash() == 25000.50
        assert seen[0].headers["Authorization"] == "Bearer jwt-token" and seen[0].headers["X-PrivateKey"] == "test-publisher-key"
        assert all(r.method == "GET" for r in seen)  # read-only

    def test_expired_session_reads_as_a_plain_message(self, configured):
        api = factory({"getAllHolding": httpx.Response(200, json={"status": False, "errorcode": "AG8001", "message": "Invalid Token"})})("t")
        with pytest.raises(angelone.AngelOneError, match="session has ended"):
            api.holdings()

    def test_orders_are_never_sent(self, configured):
        with pytest.raises(angelone.AngelOneError, match="static IP"):
            factory()("t").place_order(symbol="INFY", quantity=1)

    def test_totp_matches_the_rfc_6238_reference(self):
        # RFC 6238 test secret "12345678901234567890" (base32 GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ) at T=59 -> 287082.
        assert angelone.totp("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", at=59) == "287082"


class TestConnecting:
    def test_not_offered_without_a_key(self, api, priya):
        _, h = priya
        assert api.get("/v1/me/broker", headers=h).json()["available"] is False
        assert api.post("/v1/me/broker/angelone/start", json={}, headers=h).status_code == 503

    def test_start_sends_the_client_to_angel_ones_own_page(self, api, db, priya, configured):
        client, h = priya
        url = api.post("/v1/me/broker/angelone/start", json={"app": "web"}, headers=h).json()["url"]
        assert url.startswith("https://smartapi.angelone.in/publisher-login?api_key=test-publisher-key&state=")
        assert link.link_for(db, client.id).status == "pending"

    def test_connecting_replaces_holdings_and_cash_and_sets_manual_ones_aside(self, db, priya, configured):
        client, _ = priya
        manual_before = {lot.id for lot in db.scalars(select(Lot).where(Lot.client_id == client.id))}
        state = (link.start(db, client, "web").split("state=")[1])
        done = link.complete(db, state, "jwt-token", client_factory=factory())
        assert done.status == "connected" and done.account_ref == "A1••••67" and decrypt_field(done.token) == "jwt-token"
        lots = db.scalars(select(Lot).where(Lot.client_id == client.id, Lot.active.is_(True))).all()
        assert {(lot.instrument.code, lot.quantity, lot.source) for lot in lots} == {
            ("GOLDBEES", 45, "angelone"), ("INFY", 10, "angelone"), ("LT", 3, "angelone")}
        assert {lot.id for lot in db.scalars(select(Lot).where(Lot.client_id == client.id, Lot.active.is_(False)))} == manual_before
        assert db.get(CashBalance, client.id).amount == 25000.50
        assert {e.action for e in db.scalars(select(AuditEvent).where(AuditEvent.subject == client.id))} >= {"broker.connected", "broker.synced"}

    def test_a_state_value_works_once(self, db, priya, configured):
        client, _ = priya
        state = link.start(db, client, "web").split("state=")[1]
        link.complete(db, state, "jwt", client_factory=factory())
        from fastapi import HTTPException
        with pytest.raises(HTTPException):
            link.complete(db, state, "jwt", client_factory=factory())

    def test_while_connected_holdings_are_changed_in_angel_one_not_here(self, api, db, priya, configured):
        client, h = priya
        link.complete(db, link.start(db, client, "web").split("state=")[1], "jwt", client_factory=factory())
        fund = db.scalar(select(Instrument).where(Instrument.code == "PP-FX-D"))
        r = api.post(f"/v1/clients/{client.id}/holdings", json={"instrument_id": fund.id, "amount": 1000,
                                                               "acquired_on": date.today().isoformat()}, headers=h)
        assert r.status_code == 409 and "Angel One" in r.json()["detail"]
        assert api.put(f"/v1/clients/{client.id}/cash", json={"amount": 1}, headers=h).status_code == 409

    def test_session_ends_at_midnight_and_sync_says_so(self, db, priya, configured):
        client, _ = priya
        done = link.complete(db, link.start(db, client, "web").split("state=")[1], "jwt", client_factory=factory())
        assert done.expires_at > utcnow()
        done.expires_at = utcnow() - timedelta(minutes=1)
        db.commit()
        from fastapi import HTTPException
        with pytest.raises(HTTPException) as err:
            link.sync(db, client, client_factory=factory())
        assert err.value.status_code == 409 and "midnight" in err.value.detail

    def test_disconnecting_brings_back_what_was_entered_here(self, api, db, priya, configured):
        client, h = priya
        cash_before = db.get(CashBalance, client.id).amount
        manual = {lot.id for lot in db.scalars(select(Lot).where(Lot.client_id == client.id))}
        link.complete(db, link.start(db, client, "web").split("state=")[1], "jwt", client_factory=factory())
        assert api.delete("/v1/me/broker", headers=h).json()["status"] == "not_connected"
        db.expire_all()
        assert {lot.id for lot in db.scalars(select(Lot).where(Lot.client_id == client.id, Lot.active.is_(True)))} == manual
        assert not db.scalars(select(Lot).where(Lot.client_id == client.id, Lot.source == "angelone")).all()
        assert db.get(CashBalance, client.id).amount == cash_before
        assert db.scalar(select(BrokerLink).where(BrokerLink.client_id == client.id)).token == ""

    def test_callback_goes_back_to_a_fixed_page_only(self, api, db, priya, configured, monkeypatch):
        client, _ = priya
        monkeypatch.setattr(angelone, "Client", factory())
        state = link.start(db, client, "web").split("state=")[1]
        r = api.get(f"/v1/broker/angelone/callback?state={state}&auth_token=jwt", follow_redirects=False)
        assert r.status_code == 302 and r.headers["location"].endswith("/portal/investments/?broker=connected")
        r = api.get("/v1/broker/angelone/callback?state=forged&auth_token=jwt", follow_redirects=False)
        assert "broker=failed" in r.headers["location"] and r.headers["location"].split("?")[0].endswith("/portal/investments/")

    def test_other_clients_are_untouched(self, db, priya, configured):
        client, _ = priya
        others = {(lot.id, lot.quantity) for lot in db.scalars(select(Lot).where(Lot.client_id != client.id))}
        link.complete(db, link.start(db, client, "web").split("state=")[1], "jwt", client_factory=factory())
        assert {(lot.id, lot.quantity) for lot in db.scalars(select(Lot).where(Lot.client_id != client.id))} == others


