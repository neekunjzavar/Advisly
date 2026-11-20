"""NSE prices, through the internal market-feed service (the open-source stock-nse-india package).

Unofficial: NSE publishes no market-data API, so the service reads what nseindia.com's own pages use. NSE can
change or block that at any time, so every call here is best effort and callers keep the last good price.
"""
from datetime import UTC, date, datetime

import httpx

from ..config import get_settings


def configured() -> bool:
    return bool(get_settings().nse_feed_url)


def _get(path: str, params: dict | None = None, timeout: float = 30.0) -> dict:
    with httpx.Client(base_url=get_settings().nse_feed_url.rstrip("/"), timeout=timeout) as http:
        r = http.get(path, params=params)
        r.raise_for_status()
        return r.json()


def market_status() -> dict:
    """{"open": bool, "status": "Open" | "Closed" | ..., "message": str}"""
    return _get("/status")


def quotes(symbols: list[str]) -> tuple[dict[str, dict], dict[str, str]]:
    """Latest traded price for each symbol: ({symbol: {price, prev_close, at}}, {symbol: error})."""
    if not symbols:
        return {}, {}
    body = _get("/quotes", {"symbols": ",".join(symbols)}, timeout=20.0 + 6.0 * len(symbols))
    out = {}
    for q in body.get("quotes", []):
        at = datetime.fromisoformat(q["at"].replace("Z", "+00:00")).astimezone(UTC).replace(tzinfo=None)
        out[q["symbol"]] = {"price": float(q["price"]), "prev_close": q.get("prev_close"), "at": at}
    return out, body.get("errors", {})


def history(symbol: str, days: int = 365) -> list[tuple[date, float]]:
    body = _get("/history", {"symbol": symbol, "days": days}, timeout=90.0)
    return [(date.fromisoformat(r["date"]), float(r["close"])) for r in body.get("closes", [])]


def universe() -> dict:
    """{"stocks": [{symbol, name, series, isin}], "etfs": [{symbol, name, isin, underlying}]}: NSE's published lists."""
    return _get("/universe", timeout=60.0)


def snapshot() -> dict[str, dict]:
    """{symbol: {price, prev_close, change_pct}} for the most traded stocks, in one call."""
    return _get("/snapshot").get("prices", {})


def news(symbol: str) -> list[dict]:
    """Recent exchange filings for a symbol: [{source, headline, date}], newest first."""
    return _get("/news", {"symbol": symbol}).get("items", [])


def close_on(symbol: str, day: date) -> tuple[date, float] | None:
    """NSE's closing price on a past day, or the last trading day before it. As traded then: not adjusted for
    bonuses or splits since. None when NSE has no price that close to the day."""
    try:
        body = _get("/close", {"symbol": symbol, "date": day.isoformat()}, timeout=60.0)
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code == 404:
            return None
        raise
    return date.fromisoformat(body["date"]), float(body["close"])
