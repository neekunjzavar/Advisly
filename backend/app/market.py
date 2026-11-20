"""Live market data.

A simulated exchange feed moves exchange-traded instruments (shares, listed bonds and gold
ETFs) every few seconds, as a real market-data vendor would. Mutual funds and AIFs publish
one NAV a day, so they move only in the daily research sweep. Every tick updates the
instrument's last price, which valuations, drift analysis, the gatekeeper and order fills
all read, and is stored in a TimescaleDB hypertable for intraday charts.

Instruments with a real source (an NSE symbol or an AMFI scheme code) take real prices from app.prices once
configured, and are then never simulated. A licensed exchange feed would replace that source without touching callers.
"""
import asyncio
import json
import logging
import math
import random
import threading
from collections.abc import AsyncIterator
from datetime import timedelta

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from .models import Instrument, MarketTick, utcnow

log = logging.getLogger(__name__)

INTRADAY_KINDS = ("equity", "bond", "gold")
# Volatility per tick, roughly a normal trading day spread over five-second ticks.
TICK_VOLATILITY = {"equity": 0.0009, "bond": 0.00008, "gold": 0.0004}
SOURCE = "Simulated exchange feed"

_state = {"seq": 0, "at": None}
_lock = threading.Lock()
_rng = random.Random()


def _simulate(ins: Instrument) -> float:
    vol = TICK_VOLATILITY[ins.kind]
    # A slight pull towards the previous close keeps a long demo from drifting far.
    pull = -0.02 * math.log(ins.last_price / ins.prev_price) if ins.prev_price else 0.0
    return round(ins.last_price * math.exp(_rng.gauss(pull, vol)), 4)


def tick(db: Session) -> int:
    """Move every exchange-traded instrument once. Returns how many moved."""
    now = utcnow().replace(microsecond=0)
    moved = 0
    # Instruments on a real price (NSE) are never simulated; prices.refresh_nse moves them. The write is conditional
    # because the real-price thread may switch an instrument over between this read and this write.
    for ins in db.scalars(select(Instrument).where(Instrument.kind.in_(INTRADAY_KINDS), Instrument.price_source == "simulated")).all():
        price = _simulate(ins)
        done = db.execute(update(Instrument).where(Instrument.id == ins.id, Instrument.price_source == "simulated")
                          .values(last_price=price).execution_options(synchronize_session=False))
        if not done.rowcount:
            continue
        row = db.get(MarketTick, (ins.id, now))
        if row is None:
            db.add(MarketTick(instrument_id=ins.id, ts=now, price=price))
        else:  # two ticks in one second: keep the latest price
            row.price = price
        moved += 1
    db.commit()
    with _lock:
        _state["seq"] += 1
        _state["at"] = now
    return moved


def quotes(db: Session) -> list[dict]:
    rows = db.scalars(select(Instrument).order_by(Instrument.kind, Instrument.name)).all()
    return [{"id": i.id, "code": i.code, "name": i.name, "kind": i.kind, "asset_class": i.asset_class,
             "price": i.last_price, "prev_close": i.prev_price,
             "change_pct": round((i.last_price / i.prev_price - 1) * 100, 3) if i.prev_price else 0.0,
             "live": i.kind in INTRADAY_KINDS, "source": i.price_source, "symbol": i.exchange_symbol or None,
             "price_at": i.price_at.isoformat() + "Z" if i.price_at else None} for i in rows]


def intraday(db: Session, instrument_id: str, minutes: int = 60) -> list[dict]:
    since = utcnow() - timedelta(minutes=minutes)
    rows = db.execute(select(MarketTick.ts, MarketTick.price)
                      .where(MarketTick.instrument_id == instrument_id, MarketTick.ts >= since)
                      .order_by(MarketTick.ts)).all()
    return [{"ts": r.ts.isoformat() + "Z", "price": r.price} for r in rows]


REAL_SOURCE = "NSE prices (unofficial, via stock-nse-india) and AMFI daily NAVs. The fictional bonds are simulated."


def status() -> dict:
    from . import prices

    at = _state["at"]
    source = REAL_SOURCE if prices.real_sources_configured() else SOURCE
    return {"source": source, "ticks": _state["seq"], "last_tick": at.isoformat() + "Z" if at else None,
            "real": prices.status()}


def run_feed(session_factory, interval: float, stop: threading.Event) -> None:
    """Background loop. One failed tick is logged and the feed carries on."""
    while not stop.wait(interval):
        try:
            with session_factory() as db:
                tick(db)
        except Exception:
            log.exception("market tick failed")


def _board(session_factory) -> dict:
    with session_factory() as db:
        return {"quotes": quotes(db), **status()}


async def stream(session_factory, interval: float) -> AsyncIterator[str]:
    """Server-sent events: the full quote board after every tick."""
    seen = -1
    while True:
        if _state["seq"] != seen:
            seen = _state["seq"]
            payload = await asyncio.to_thread(_board, session_factory)
            yield f"event: quotes\ndata: {json.dumps(payload)}\n\n"
        else:
            yield ": keep-alive\n\n"
        await asyncio.sleep(min(interval, 5.0))

