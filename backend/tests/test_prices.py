"""Real prices: AMFI parsing, NSE quotes through the market-feed service, and the hand-over from simulated ones."""
from datetime import date, datetime

import pytest
from sqlalchemy import select

from app import market, prices
from app.integrations import amfi, nse
from app.models import AuditEvent, Instrument, Lot, MarketTick, PriceTick, ResearchItem

NAV_FILE = """Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Plan;Option;Net Asset Value;Date

Open Ended Schemes(Equity Scheme - Large Cap Fund)

118825;INF769K01AX2;-;Mirae Asset Large Cap Fund;Direct Plan;Growth;133.215;18-Nov-2026
107578;INF769K01010;-;Mirae Asset Large Cap Fund;Regular Plan;Growth;116.677;18-Nov-2026
999999;-;-;Wound Up Fund;Direct Plan;Growth;N.A.;18-Nov-2026
120716;INF789F01XA0;-;UTI Nifty 50 Index Fund - Direct Plan - Growth;177.7464;19-Nov-2026
"""


def by_code(db, code):
    return db.scalar(select(Instrument).where(Instrument.code == code))


@pytest.fixture()
def real_feeds(settings, monkeypatch):
    monkeypatch.setattr(settings, "nse_feed_url", "http://market-feed:3010")
    monkeypatch.setattr(settings, "amfi_nav_url", "https://amfi.example/NAVAll.txt")
    monkeypatch.setattr(settings, "mf_history_url", "")
    monkeypatch.setattr(nse, "market_status", lambda: {"open": True, "status": "Open", "message": "Normal Market is Open"})
    monkeypatch.setattr(nse, "history", lambda symbol, days=365: [(date(2026, 11, 17), 1120.0), (date(2026, 11, 18), 1108.8)])


class TestAmfi:
    def test_both_layouts_parse_and_bad_rows_are_skipped(self):
        navs = amfi.parse(NAV_FILE)
        assert navs["118825"] == (133.215, date(2026, 11, 18))
        assert navs["120716"] == (177.7464, date(2026, 11, 19))  # the older six-column layout
        assert "999999" not in navs and len(navs) == 3


class TestSeed:
    def test_real_instruments_carry_their_sources_and_fictional_ones_do_not(self, db):
        assert by_code(db, "INFY").exchange_symbol == "INFY" and by_code(db, "INFY").name == "Infosys Ltd"
        assert by_code(db, "MIR-LC-D").amfi_code == "118825"
        assert by_code(db, "EBBETF0431").exchange_symbol == "EBBETF0431" and by_code(db, "EBBETF0431").tax_class == "debt_slab"
        aif = by_code(db, "HIM-AIF")  # no public price: a declared NAV that never moves
        assert not aif.exchange_symbol and not aif.amfi_code and aif.price_source == "manual"
        assert len({t.price for t in db.scalars(select(PriceTick).where(PriceTick.instrument_id == aif.id))}) == 1

    def test_no_invented_news_about_a_real_company_or_fund(self, db):
        for item in db.scalars(select(ResearchItem)).all():
            assert not (item.instrument.exchange_symbol or item.instrument.amfi_code), item.headline

    def test_seeded_shares_are_whole(self, db):
        for lot in db.scalars(select(Lot).join(Instrument).where(Instrument.kind.in_(("equity", "gold")))).all():
            assert lot.quantity == int(lot.quantity)


class TestNse:
    def test_real_price_replaces_simulation_and_keeps_holding_values(self, db, real_feeds, monkeypatch):
        infy = by_code(db, "INFY")
        lots = db.scalars(select(Lot).where(Lot.instrument_id == infy.id)).all()
        assert lots
        before = {lot.id: (lot.quantity * infy.last_price, lot.quantity * lot.unit_cost) for lot in lots}
        at = datetime(2026, 11, 19, 10, 0)
        monkeypatch.setattr(nse, "quotes", lambda symbols: ({"INFY": {"price": 541.35, "prev_close": 554.4, "at": at}}, {}))

        assert prices.refresh_nse(db)["updated"] == 1
        db.expire_all()
        infy = by_code(db, "INFY")
        assert (infy.price_source, infy.last_price, infy.prev_price, infy.price_at) == ("nse", 541.35, 554.4, at)
        for lot in db.scalars(select(Lot).where(Lot.instrument_id == infy.id)).all():
            value, cost = before[lot.id]
            assert lot.quantity == int(lot.quantity)
            assert lot.quantity * 541.35 == pytest.approx(value, abs=541.35)  # within one share
            assert lot.quantity * lot.unit_cost == pytest.approx(cost, abs=0.01)
        # The simulated past is gone; the real history and today's tick are there.
        assert [t.price for t in db.scalars(select(PriceTick).where(PriceTick.instrument_id == infy.id).order_by(PriceTick.ts))] == [1120.0, 1108.8]
        assert [t.price for t in db.scalars(select(MarketTick).where(MarketTick.instrument_id == infy.id))] == [541.35]
        assert db.scalar(select(AuditEvent).where(AuditEvent.action == "instrument.real_price_adopted"))

    def test_simulator_never_moves_a_real_priced_share(self, db, real_feeds, monkeypatch):
        at = datetime(2026, 11, 19, 10, 0)
        monkeypatch.setattr(nse, "quotes", lambda symbols: ({"INFY": {"price": 1082.7, "prev_close": 1108.8, "at": at}}, {}))
        prices.refresh_nse(db)
        for _ in range(5):
            market.tick(db)
        assert by_code(db, "INFY").last_price == 1082.7
        assert by_code(db, "EBBETF0431").price_source == "simulated"  # no quote for it in this round

    def test_nse_down_keeps_the_last_real_price(self, db, real_feeds, monkeypatch):
        at = datetime(2026, 11, 19, 10, 0)
        monkeypatch.setattr(nse, "quotes", lambda symbols: ({"INFY": {"price": 1082.7, "prev_close": 1108.8, "at": at}}, {}))
        prices.refresh_nse(db)

        def blocked(symbols):
            raise RuntimeError("403 from NSE")

        monkeypatch.setattr(nse, "quotes", blocked)
        assert prices.refresh_nse(db)["updated"] == 0
        assert by_code(db, "INFY").last_price == 1082.7
        assert "NSE did not answer" in prices.status()["nse"]["error"]

    def test_quotes_show_where_each_price_comes_from(self, db, real_feeds, monkeypatch):
        at = datetime(2026, 11, 19, 10, 0)
        monkeypatch.setattr(nse, "quotes", lambda symbols: ({"INFY": {"price": 1082.7, "prev_close": 1108.8, "at": at}}, {}))
        prices.refresh_nse(db)
        board = {q["code"]: q for q in market.quotes(db)}
        assert board["INFY"]["source"] == "nse" and board["INFY"]["symbol"] == "INFY" and board["INFY"]["price_at"]
        assert board["HIM-AIF"]["source"] == "manual"
        assert "unofficial" in market.status()["source"]


class TestAmfiRefresh:
    def test_fund_takes_amfi_nav_and_holdings_keep_their_value(self, db, real_feeds, monkeypatch):
        fund = by_code(db, "MIR-LC-D")
        lots = db.scalars(select(Lot).where(Lot.instrument_id == fund.id)).all()
        values = {lot.id: lot.quantity * fund.last_price for lot in lots}
        monkeypatch.setattr(amfi, "latest", lambda codes: {"118825": (66.6, date(2026, 11, 18))})

        assert prices.refresh_amfi(db)["updated"] == 1
        db.expire_all()
        fund = by_code(db, "MIR-LC-D")
        assert (fund.price_source, fund.last_price) == ("amfi", 66.6)
        for lot in db.scalars(select(Lot).where(Lot.instrument_id == fund.id)).all():
            assert lot.quantity * 66.6 == pytest.approx(values[lot.id], rel=1e-4)
        assert by_code(db, "UTI-N50-D").price_source == "simulated"  # no NAV in this file: unchanged

    def test_next_day_nav_moves_previous_close(self, db, real_feeds, monkeypatch):
        monkeypatch.setattr(amfi, "latest", lambda codes: {"118825": (133.2, date(2026, 11, 18))})
        prices.refresh_amfi(db)
        monkeypatch.setattr(amfi, "latest", lambda codes: {"118825": (134.0, date(2026, 11, 19))})
        prices.refresh_amfi(db)
        fund = by_code(db, "MIR-LC-D")
        assert (fund.prev_price, fund.last_price) == (133.2, 134.0)


class TestAdoptingOldDatabases:
    def test_fictional_names_become_the_real_ones_and_their_invented_news_goes(self, db):
        infy = by_code(db, "INFY")
        infy.code, infy.name, infy.exchange_symbol = "SAH-EQ", "Sahyadri Tech Ltd", ""
        db.add(ResearchItem(instrument_id=infy.id, source="Exchange filing", headline="Sahyadri Tech reports strong earnings"))
        db.commit()

        assert prices.adopt_real_names(db) >= 1
        infy = by_code(db, "INFY")
        assert (infy.name, infy.exchange_symbol) == ("Infosys Ltd", "INFY")
        assert not db.scalars(select(ResearchItem).where(ResearchItem.instrument_id == infy.id)).all()
        assert prices.adopt_real_names(db) == 0  # once only


UNIVERSE = {"stocks": [{"symbol": "20MICRONS", "name": "20 Microns Limited", "series": "EQ", "isin": "INE144J01027"},
                       {"symbol": "RELIANCE", "name": "Reliance Industries Limited", "series": "EQ", "isin": "INE002A01018"},
                       {"symbol": "INFY", "name": "Infosys Limited", "series": "EQ", "isin": "INE009A01021"}],
            "etfs": [{"symbol": "SILVERBEES", "name": "Nippon India Silver ETF", "isin": "INF204KC1402", "underlying": "SILVER"}]}


@pytest.fixture()
def nse_list(real_feeds, monkeypatch):
    prices._cache.update({"universe": None, "universe_at": 0.0, "snapshot": {}, "snapshot_at": 0.0})
    monkeypatch.setattr(nse, "universe", lambda: UNIVERSE)
    monkeypatch.setattr(nse, "snapshot", lambda: {"RELIANCE": {"price": 1375.6, "prev_close": 1363.0, "change_pct": 0.92}})
    at = datetime(2026, 11, 19, 10, 0)
    monkeypatch.setattr(nse, "quotes", lambda symbols: ({s: {"price": 180.0, "prev_close": 177.98, "at": at} for s in symbols}, {}))
    yield
    prices._cache.update({"universe": None, "universe_at": 0.0, "snapshot": {}, "snapshot_at": 0.0})


class TestAnyNseStock:
    def test_search_finds_listed_stocks_with_live_prices_where_known(self, api, login, nse_list):
        h = login("client")
        rows = api.get("/v1/market/search?q=reli", headers=h).json()["results"]
        assert rows[0]["symbol"] == "RELIANCE" and rows[0]["price"] == 1375.6 and rows[0]["instrument_id"] is None
        rows = api.get("/v1/market/search?q=20mic", headers=h).json()["results"]
        assert rows[0]["name"] == "20 Microns Limited" and rows[0]["price"] is None  # priced when picked
        infy = api.get("/v1/market/search?q=INFY", headers=h).json()["results"]
        assert len([r for r in infy if r["symbol"] == "INFY"]) == 1 and infy[0]["instrument_id"]  # the one on file
        assert any(r["name"].startswith("Mirae") for r in api.get("/v1/market/search?q=mirae", headers=h).json()["results"])

    def test_adding_a_stock_tracks_it_and_it_can_be_held(self, api, db, login, nse_list):
        h = login("client")
        r = api.post("/v1/market/listed/20MICRONS", headers=h)
        assert r.status_code == 201, r.text
        ins = r.json()
        assert (ins["price"], ins["source"], ins["kind"]) == (180.0, "nse", "equity")
        assert api.post("/v1/market/listed/20MICRONS", headers=h).json()["instrument_id"] == ins["instrument_id"]
        silver = api.post("/v1/market/listed/SILVERBEES", headers=h).json()
        assert (silver["kind"], silver["asset_class"]) == ("gold", "alternatives")
        history = db.scalars(select(PriceTick).where(PriceTick.instrument_id == ins["instrument_id"])).all()
        assert [t.price for t in sorted(history, key=lambda t: t.ts)] == [1120.0, 1108.8]  # the real history stub
        assert api.get(f"/v1/market/price/{ins['instrument_id']}", headers=h).json()["price"] == 180.0

    def test_unknown_or_malformed_symbols_are_refused(self, api, login, nse_list):
        h = login("client")
        assert api.post("/v1/market/listed/NOTREAL", headers=h).status_code == 404
        assert api.post("/v1/market/listed/bad%20sym", headers=h).status_code == 400
        assert api.post("/v1/market/listed/RELIANCE", headers=login("compliance")).status_code == 403


class TestRealFilings:
    def test_research_reads_nse_filings_once_each(self, db, real_feeds, monkeypatch):
        from app.agents.research import _real_filings

        filings = [{"source": "NSE corporate action", "headline": "Interim Dividend - Rs 26 Per Share", "date": "03-Nov-2026"},
                   {"source": "NSE board meeting", "headline": "To consider and approve the financial results", "date": "23-Oct-2026"}]
        monkeypatch.setattr(nse, "news", lambda symbol: filings if symbol == "INFY" else [])
        listed = [by_code(db, "INFY"), by_code(db, "LT")]
        assert _real_filings(db, listed) == 2
        assert _real_filings(db, listed) == 0  # the same filings are not stored twice
        rows = db.scalars(select(ResearchItem).where(ResearchItem.instrument_id == listed[0].id)).all()
        assert {r.source for r in rows} == {"NSE corporate action", "NSE board meeting"}
        assert min(r.published_at for r in rows) == datetime(2026, 10, 23)
