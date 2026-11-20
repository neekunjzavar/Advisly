"""Live quotes, intraday history and a server-sent event stream."""
import re

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import market, prices
from ..integrations import nse
from ..models import Instrument
from ..config import get_settings
from ..db import SessionLocal, get_db
from ..security import Principal, get_principal, require_roles

router = APIRouter()
SYMBOL = re.compile(r"[A-Z0-9&_-]{1,20}")


@router.get("/market/quotes", tags=["Market data"], summary="Latest price of every instrument")
def quotes(_: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    return {"quotes": market.quotes(db), **market.status()}


@router.get("/market/intraday/{instrument_id}", tags=["Market data"], summary="Intraday ticks for one instrument")
def intraday(instrument_id: str, minutes: int = 60, _: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    return market.intraday(db, instrument_id, max(1, min(minutes, 24 * 60)))


@router.get("/market/stream", tags=["Market data"],
            summary="Server-sent events: the quote board after every tick",
            response_class=StreamingResponse)
def stream(_: Principal = Depends(get_principal)):
    return StreamingResponse(market.stream(SessionLocal, get_settings().market_tick_seconds),
                             media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


# --- Finding any NSE stock or ETF, for adding a holding -------------------------------------------------------

def _instrument_row(i: Instrument) -> dict:
    return {"instrument_id": i.id, "symbol": i.exchange_symbol or None, "name": i.name, "kind": i.kind, "asset_class": i.asset_class,
            "plan": i.plan, "price": i.last_price,
            "change_pct": round((i.last_price / i.prev_price - 1) * 100, 2) if i.prev_price else 0.0,
            "source": i.price_source, "price_at": i.price_at.isoformat() + "Z" if i.price_at else None}


_TYPE = {"stock": ("equity", "equity"), "etf": ("equity", "equity"), "gold_etf": ("gold", "alternatives"),
         "silver_etf": ("gold", "alternatives"), "debt_etf": ("bond", "debt")}


@router.get("/market/search", tags=["Market data"],
            summary="Search every NSE stock and ETF, plus the funds on file, with live prices where NSE gives them in bulk")
def search(q: str = "", limit: int = 25, _: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    needle = q.strip().lower()[:60]
    limit = max(1, min(limit, 50))
    on_file = db.scalars(select(Instrument).order_by(Instrument.name)).all()
    by_symbol = {i.exchange_symbol: i for i in on_file if i.exchange_symbol}

    def rank(name: str, symbol: str = "") -> int | None:
        s, n = symbol.lower(), name.lower()
        if not needle:
            return 5
        if s == needle:
            return 0
        if s.startswith(needle):
            return 1
        if n.startswith(needle) or f" {needle}" in f" {n}":
            return 2
        if needle in n or needle in s:
            return 3
        return None

    found: list[tuple[int, str, dict]] = []
    for i in on_file:  # funds, the AIF and anything already added
        r = rank(i.name, i.exchange_symbol)
        if r is not None:
            found.append((r, i.name, _instrument_row(i)))
    listed_error = None
    if nse.configured():
        try:
            listed = prices.listed()
        except Exception:
            listed, listed_error = {}, "NSE's list of securities could not be reached, so only investments already on file are shown."
        snap = prices.live_snapshot() if listed else {}
        for symbol, entry in listed.items():
            if symbol in by_symbol:
                continue
            if not needle and symbol not in snap:
                continue  # with no search yet, show the most traded stocks rather than all 3,000
            r = rank(entry["name"], symbol)
            if r is None:
                continue
            live = snap.get(symbol)
            kind, asset_class = _TYPE[entry["type"]]
            found.append((r, entry["name"], {
                "instrument_id": None, "symbol": symbol, "name": entry["name"], "kind": kind, "asset_class": asset_class,
                "plan": None, "price": live["price"] if live else None, "change_pct": live["change_pct"] if live else None,
                "source": "nse", "price_at": None}))
    found.sort(key=lambda x: (x[0], x[1]))
    return {"results": [row for _, _, row in found[:limit]], "total": len(found), "error": listed_error}


@router.post("/market/listed/{symbol}", tags=["Market data"], status_code=201,
             summary="Start tracking an NSE stock or ETF: its live price and a year of real history")
def add_listed(symbol: str, p: Principal = Depends(require_roles("client", "adviser", "admin")), db: Session = Depends(get_db)):
    if not SYMBOL.fullmatch(symbol.upper()):
        raise HTTPException(400, "That is not an NSE symbol.")
    return _instrument_row(prices.ensure_listed(db, symbol))


@router.get("/market/price/{instrument_id}", tags=["Market data"], summary="Current price of one instrument")
def price(instrument_id: str, _: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    i = db.get(Instrument, instrument_id)
    if i is None:
        raise HTTPException(404, "Instrument not found.")
    return _instrument_row(i)
