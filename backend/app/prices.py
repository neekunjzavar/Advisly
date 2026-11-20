"""Real prices for instruments that have a public source, and the hand-over from simulated ones.

Shares and ETFs with an NSE symbol take NSE's latest traded price (through the market-feed service). Mutual
funds with an AMFI scheme code take AMFI's daily NAV. The two listed NCDs and the AIF in the sandbox are
fictional, so they stay on the labelled simulation.

The first time an instrument gets a real price, its simulated past is replaced with real history, and sandbox
holdings in it are rescaled so each client's rupee value and cost basis are unchanged (shares stay whole).
That hand-over is recorded in each affected firm's ledger. After it, prices only ever come from the real source:
if NSE stops answering, the last real price stays, marked with its time, rather than being made up.
"""
import logging
import threading
from time import monotonic
from collections import defaultdict
from datetime import datetime, time

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from . import ledger
from .integrations import amfi, nse
from .models import Instrument, Lot, MarketTick, PriceTick, ResearchItem, utcnow

log = logging.getLogger(__name__)
WHOLE_UNITS = ("equity", "gold")  # exchange-traded: whole shares only

# The sandbox universe, now named after real instruments. Old fictional code -> (code, name, NSE symbol, AMFI code).
REAL_UNIVERSE = {
    "ARV-BC-D": ("MIR-LC-D", "Mirae Asset Large Cap Fund Direct Growth", "", "118825"),
    "ARV-BC-R": ("MIR-LC-R", "Mirae Asset Large Cap Fund Regular Growth", "", "107578"),
    "SAT-IDX-D": ("UTI-N50-D", "UTI Nifty 50 Index Fund Direct Growth", "", "120716"),
    "NIL-FX-D": ("PP-FX-D", "Parag Parikh Flexi Cap Fund Direct Growth", "", "122639"),
    "KAL-FX-D": ("HDF-FX-D", "HDFC Flexi Cap Fund Direct Growth", "", "118955"),
    "KON-MC-D": ("KOT-MC-D", "Kotak Mid Cap Fund Direct Growth", "", "119775"),
    "BAS-MC-D": ("HDF-MC-D", "HDFC Mid Cap Fund Direct Growth", "", "118989"),
    "DEC-SC-D": ("NIP-SC-D", "Nippon India Small Cap Fund Direct Growth", "", "118778"),
    "NAR-SD-D": ("HDF-ST-D", "HDFC Short Term Fund Direct Growth", "", "119016"),
    "KAV-CB-D": ("ICI-CB-D", "ICICI Prudential Corporate Bond Fund Direct Growth", "", "120692"),
    "TUN-CB-D": ("ABS-CB-D", "Aditya Birla Sun Life Corporate Bond Fund Direct Growth", "", "119533"),
    "TAP-GL-D": ("SBI-GL-D", "SBI Gilt Fund Direct Growth", "", "119707"),
    "VIN-EQ": ("LT", "Larsen & Toubro Ltd", "LT", ""),
    "MAL-EQ": ("HINDUNILVR", "Hindustan Unilever Ltd", "HINDUNILVR", ""),
    "SAH-EQ": ("INFY", "Infosys Ltd", "INFY", ""),
    "THR-GLD": ("GOLDBEES", "Nippon India ETF Gold BeES", "GOLDBEES", ""),
    "RAN-GLD": ("HDFCGOLD", "HDFC Gold ETF", "HDFCGOLD", ""),
    "IND-NCD31": ("EBBETF0431", "Bharat Bond ETF April 2031", "EBBETF0431", ""),
    "GAN-NCD29": ("EBBETF0430", "Bharat Bond ETF April 2030", "EBBETF0430", ""),
}
# Bharat Bond ETFs are debt ETFs: taxed at slab rates (Income Tax Act s.50AA), held to a fixed maturity.
REAL_ATTRS = {code: {"sub_class": "target_maturity", "tax_class": "debt_slab"} for code in ("EBBETF0431", "EBBETF0430")}
# AIFs have no public price: the manager reports a NAV, entered by hand. It is never simulated.
MANUAL_KINDS = ("aif",)

_state_lock = threading.Lock()
_state: dict = {"nse": {"ok_at": None, "error": None, "open": None, "status": None},
                "amfi": {"ok_at": None, "error": None, "nav_date": None}}


def status() -> dict:
    with _state_lock:
        return {k: {kk: (vv.isoformat() + "Z" if isinstance(vv, datetime) else vv.isoformat() if hasattr(vv, "isoformat") else vv)
                    for kk, vv in v.items()} for k, v in _state.items()}


def _note(feed: str, **values) -> None:
    with _state_lock:
        _state[feed].update(values)


def adopt_real_names(db: Session) -> int:
    """Databases seeded before real prices: rename the fictional instruments to the real ones they stand for."""
    renamed = 0
    for old, (code, name, symbol, scheme) in REAL_UNIVERSE.items():
        ins = db.scalar(select(Instrument).where(Instrument.code == old))
        if ins is None or db.scalar(select(Instrument.id).where(Instrument.code == code)):
            continue
        ins.code, ins.name, ins.exchange_symbol, ins.amfi_code = code, name, symbol, scheme
        for attr, value in REAL_ATTRS.get(code, {}).items():
            setattr(ins, attr, value)
        # Every news item on it so far was invented for the fictional name; none of it is about the real one.
        db.execute(delete(ResearchItem).where(ResearchItem.instrument_id == ins.id))
        renamed += 1
    for ins in db.scalars(select(Instrument).where(Instrument.kind.in_(MANUAL_KINDS), Instrument.price_source == "simulated")):
        ins.price_source = "manual"
        renamed += 1
    if renamed:
        db.commit()
        log.info("Moved %d sandbox instruments onto real or declared prices", renamed)
    return renamed


def _rescale_holdings(db: Session, ins: Instrument, new_price: float, source: str) -> None:
    """Keep every sandbox holding's rupee value and cost basis when the price jumps to the real one."""
    old_price = ins.last_price
    if not old_price or not new_price:
        return
    by_firm = defaultdict(int)
    for lot in db.scalars(select(Lot).where(Lot.instrument_id == ins.id)).all():
        cost = lot.quantity * lot.unit_cost
        qty = lot.quantity * old_price / new_price
        qty = max(1.0, float(round(qty))) if ins.kind in WHOLE_UNITS else round(qty, 4)
        lot.quantity, lot.unit_cost = qty, round(cost / qty, 4)
        by_firm[lot.firm_id] += 1
    for firm_id, lots in by_firm.items():
        ledger.append(db, firm_id, "system", "instrument.real_price_adopted", subject=ins.id,
                      payload={"code": ins.code, "source": source, "simulated_price": old_price, "real_price": new_price,
                               "lots_rescaled": lots, "note": "Sandbox holdings rescaled to keep their rupee value"})


def _backfill(db: Session, ins: Instrument, source: str) -> list:
    """Replace the simulated past with real daily closes, so charts and research metrics use real history."""
    try:
        closes = nse.history(ins.exchange_symbol) if source == "nse" else amfi.history(ins.amfi_code)
    except Exception as exc:  # history is a nice-to-have; the live price still switches over
        log.warning("No history for %s: %s", ins.code, exc)
        closes = []
    db.execute(delete(PriceTick).where(PriceTick.instrument_id == ins.id))
    db.execute(delete(MarketTick).where(MarketTick.instrument_id == ins.id))
    closes = closes[-400:]
    db.add_all(PriceTick(instrument_id=ins.id, ts=datetime.combine(d, time(10, 0)), price=p) for d, p in closes)
    db.flush()
    return closes


def _apply(db: Session, ins: Instrument, price: float, prev: float | None, at: datetime, source: str) -> None:
    if ins.price_source != source:
        _rescale_holdings(db, ins, price, source)
        closes = _backfill(db, ins, source)
        earlier = [p for d, p in closes if d < at.date()]
        if prev is None and earlier:
            prev = earlier[-1]
        ins.price_source = source
    if prev:
        ins.prev_price = float(prev)
    ins.last_price, ins.price_at = round(price, 4), at


def refresh_nse(db: Session) -> dict:
    """One round of NSE prices for every instrument with an NSE symbol."""
    rows = db.scalars(select(Instrument).where(Instrument.exchange_symbol != "")).all()
    if not rows or not nse.configured():
        return {"updated": 0}
    try:
        market = nse.market_status()
        _note("nse", open=bool(market.get("open")), status=market.get("message") or market.get("status"))
        got, errors = nse.quotes([i.exchange_symbol for i in rows])
    except Exception as exc:
        _note("nse", error=f"NSE did not answer: {type(exc).__name__}")
        log.warning("NSE refresh failed: %s", exc)
        return {"updated": 0, "error": str(exc)}
    updated = 0
    for ins in rows:
        q = got.get(ins.exchange_symbol)
        if not q:
            continue
        _apply(db, ins, q["price"], q["prev_close"], q["at"], "nse")
        minute = q["at"].replace(second=0, microsecond=0)
        tick = db.get(MarketTick, (ins.id, minute))
        if tick is None:
            db.add(MarketTick(instrument_id=ins.id, ts=minute, price=ins.last_price))
        else:
            tick.price = ins.last_price
        updated += 1
    db.commit()
    _note("nse", ok_at=utcnow() if updated else _state["nse"]["ok_at"],
          error=(f"No price for {', '.join(sorted(errors))}" if errors else None))
    return {"updated": updated, "errors": errors}


def refresh_amfi(db: Session) -> dict:
    """Today's NAV for every fund with an AMFI scheme code. AMFI publishes once a day, late evening."""
    rows = db.scalars(select(Instrument).where(Instrument.amfi_code != "")).all()
    if not rows or not amfi.configured():
        return {"updated": 0}
    try:
        navs = amfi.latest({i.amfi_code for i in rows})
    except Exception as exc:
        _note("amfi", error=f"AMFI did not answer: {type(exc).__name__}")
        log.warning("AMFI refresh failed: %s", exc)
        return {"updated": 0, "error": str(exc)}
    updated, newest = 0, None
    for ins in rows:
        if ins.amfi_code not in navs:
            continue
        nav, day = navs[ins.amfi_code]
        at = datetime.combine(day, time(10, 0))
        moved = ins.price_at is None or ins.price_at.date() != day
        prev = ins.last_price if moved and ins.price_source == "amfi" else None
        _apply(db, ins, nav, prev, at, "amfi")
        if db.get(PriceTick, (ins.id, at)) is None:
            db.add(PriceTick(instrument_id=ins.id, ts=at, price=nav))
        newest = max(newest or day, day)
        updated += 1
    db.commit()
    _note("amfi", ok_at=utcnow(), error=None, nav_date=newest)
    return {"updated": updated}


def real_sources_configured() -> bool:
    return nse.configured() or amfi.configured()


def run(session_factory, stop: threading.Event) -> None:
    """Background loop: NSE every NSE_POLL_SECONDS while the market is open (every 10 minutes when it is not),
    and AMFI every AMFI_POLL_SECONDS. A failed round is logged and the last real prices stay."""
    from .config import get_settings

    s = get_settings()
    next_nse = next_amfi = monotonic()
    while not stop.is_set():
        try:
            if amfi.configured() and monotonic() >= next_amfi:
                with session_factory() as db:
                    refresh_amfi(db)
                next_amfi = monotonic() + s.amfi_poll_seconds
            if nse.configured() and monotonic() >= next_nse:
                with session_factory() as db:
                    refresh_nse(db)
                next_nse = monotonic() + (s.nse_poll_seconds if _state["nse"]["open"] else 600)
        except Exception:
            log.exception("real price refresh failed")
        stop.wait(5)


# --- Any listed stock or ETF, on demand -------------------------------------------------------------------------

_cache_lock = threading.Lock()
_cache: dict = {"universe": None, "universe_at": 0.0, "snapshot": {}, "snapshot_at": 0.0}


def listed() -> dict[str, dict]:
    """Every NSE stock and ETF by symbol, from NSE's published lists. Cached for six hours."""
    with _cache_lock:
        if _cache["universe"] is not None and monotonic() - _cache["universe_at"] < 6 * 3600:
            return _cache["universe"]
    body = nse.universe()
    rows = {}
    for s in body.get("stocks", []):
        rows[s["symbol"]] = {"symbol": s["symbol"], "name": s["name"], "isin": s.get("isin", ""), "type": "stock"}
    for e in body.get("etfs", []):
        under = e.get("underlying", "")
        kind = "gold_etf" if "GOLD" in under else "debt_etf" if "DEBT" in under or "BOND" in under else "silver_etf" \
            if "SILVER" in under else "etf"
        rows[e["symbol"]] = {"symbol": e["symbol"], "name": e["name"], "isin": e.get("isin", ""), "type": kind}
    with _cache_lock:
        _cache["universe"], _cache["universe_at"] = rows, monotonic()
    return rows


def live_snapshot() -> dict[str, dict]:
    """Live prices for the most traded stocks, at most 30 seconds old. Empty when NSE does not answer."""
    with _cache_lock:
        if monotonic() - _cache["snapshot_at"] < 30:
            return _cache["snapshot"]
    try:
        prices = nse.snapshot()
    except Exception as exc:
        log.warning("NSE snapshot failed: %s", exc)
        prices = {}
    with _cache_lock:
        _cache["snapshot"], _cache["snapshot_at"] = prices, monotonic()
    return prices


# How a listed security maps onto the portfolio model: (kind, asset class, sub-class, tax class).
LISTED_MODEL = {
    "stock": ("equity", "equity", "stock_listed", "equity"),
    "etf": ("equity", "equity", "etf_equity", "equity"),
    "gold_etf": ("gold", "alternatives", "gold", "gold_listed"),
    "silver_etf": ("gold", "alternatives", "silver", "gold_listed"),
    "debt_etf": ("bond", "debt", "target_maturity", "debt_slab"),
}


def ensure_listed(db: Session, symbol: str) -> Instrument:
    """The instrument for an NSE symbol, created on first use with its live price and a year of real history."""
    from fastapi import HTTPException

    symbol = symbol.strip().upper()
    existing = db.scalar(select(Instrument).where(Instrument.exchange_symbol == symbol))
    if existing is not None:
        return existing
    if not nse.configured():
        raise HTTPException(503, "Live NSE prices are not switched on for this installation.")
    try:
        entry = listed().get(symbol)
    except Exception as exc:
        raise HTTPException(503, "NSE's list of securities could not be reached. Try again in a minute.") from exc
    if entry is None:
        raise HTTPException(404, f"{symbol} is not a stock or ETF listed on NSE.")
    try:
        got, errors = nse.quotes([symbol])
    except Exception as exc:
        raise HTTPException(503, "NSE did not answer. Try again in a minute.") from exc
    q = got.get(symbol)
    if q is None:
        raise HTTPException(503, f"NSE has no price for {symbol} right now{': ' + errors[symbol] if symbol in errors else ''}.")
    kind, asset_class, sub_class, tax_class = LISTED_MODEL[entry["type"]]
    ins = Instrument(code=symbol, name=entry["name"], kind=kind, asset_class=asset_class, sub_class=sub_class,
                     tax_class=tax_class, exchange_symbol=symbol, last_price=q["price"], prev_price=q["prev_close"] or q["price"],
                     price_source="nse", price_at=q["at"], risk_score=50.0, research_score=50.0)
    db.add(ins)
    db.flush()
    _backfill(db, ins, "nse")
    db.commit()
    return ins
