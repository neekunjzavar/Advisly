"""Angel One SmartAPI: read a client's own portfolio from their Angel One account.

How a client connects (Publisher login, Angel One's route for third-party apps): the app sends them to Angel One's
own sign-in page; they sign in there with their Client ID, MPIN and OTP; Angel One sends them back to our callback
with a session token. Advisly never sees or stores their password, MPIN or TOTP. The token lasts until midnight,
after which the client connects again.

Read-only by design. Placing orders through the API needs a static IP registered with Angel One (SEBI/NSE rules,
in force from 1 April 2026), which a shared host such as Render does not have, so `place_order` is deliberately
not wired to anything. Execution stays with the platform's router.

Endpoints used (base https://apiconnect.angelone.in):
  GET  /rest/secure/angelbroking/user/v1/getProfile           name, client code, exchanges
  GET  /rest/secure/angelbroking/portfolio/v1/getAllHolding   demat holdings: symbol, ISIN, quantity, average price
  GET  /rest/secure/angelbroking/order/v1/getPosition         today's positions (buys not yet in holdings)
  GET  /rest/secure/angelbroking/user/v1/getRMS               funds: available cash
  POST /rest/auth/angelbroking/user/v1/loginByPassword        owner-only test login (client code, MPIN, TOTP)
"""
import base64
import hashlib
import hmac
import struct
import time
from dataclasses import dataclass
from urllib.parse import urlencode

import httpx

from ..config import get_settings

BASE = "https://apiconnect.angelone.in"
LOGIN_PAGE = "https://smartapi.angelone.in/publisher-login"


class AngelOneError(Exception):
    """Angel One refused or did not answer. The message is safe to show the client."""


def configured() -> bool:
    return bool(get_settings().angelone_api_key)


def publisher_login_url(state: str) -> str:
    """Angel One's own sign-in page. After sign-in it returns to the redirect URL registered for this API key."""
    return f"{LOGIN_PAGE}?{urlencode({'api_key': get_settings().angelone_api_key, 'state': state})}"


@dataclass
class Holding:
    symbol: str  # NSE trading symbol without the series suffix, e.g. INFY
    exchange: str
    isin: str
    quantity: float  # settled plus T1 (bought, not yet settled)
    average_price: float
    last_price: float


class Client:
    """One signed-in session. Every call is a read."""

    def __init__(self, token: str, transport: httpx.BaseTransport | None = None):
        s = get_settings()
        self._http = httpx.Client(base_url=BASE, timeout=20.0, transport=transport, headers={
            "Authorization": f"Bearer {token}", "X-PrivateKey": s.angelone_api_key, "X-UserType": "USER",
            "X-SourceID": "WEB", "X-ClientLocalIP": "127.0.0.1", "X-ClientPublicIP": "127.0.0.1",
            "X-MACAddress": "00:00:00:00:00:00", "Accept": "application/json", "Content-Type": "application/json"})

    def close(self) -> None:
        self._http.close()

    def _get(self, path: str):
        try:
            r = self._http.get(path)
        except httpx.HTTPError as exc:
            raise AngelOneError("Angel One did not answer. Try again in a minute.") from exc
        if r.status_code in (401, 403):
            raise AngelOneError("Your Angel One session has ended. Connect again to refresh it.")
        try:
            body = r.json()
        except ValueError as exc:
            raise AngelOneError("Angel One sent an answer we could not read.") from exc
        if not body.get("status", False):
            message = body.get("message") or "Angel One refused the request."
            if body.get("errorcode") in ("AG8001", "AG8002", "AG8003"):  # invalid or expired token
                message = "Your Angel One session has ended. Connect again to refresh it."
            raise AngelOneError(message)
        return body.get("data")

    def profile(self) -> dict:
        data = self._get("/rest/secure/angelbroking/user/v1/getProfile") or {}
        return {"client_code": data.get("clientcode", ""), "name": data.get("name", "")}

    def holdings(self) -> list[Holding]:
        data = self._get("/rest/secure/angelbroking/portfolio/v1/getAllHolding") or {}
        rows = data.get("holdings", []) if isinstance(data, dict) else data
        out = []
        for h in rows or []:
            qty = float(h.get("quantity") or 0) + float(h.get("t1quantity") or 0)
            if qty <= 0:
                continue
            out.append(Holding(symbol=_plain_symbol(h.get("tradingsymbol", "")), exchange=h.get("exchange", "NSE"),
                               isin=h.get("isin", ""), quantity=qty, average_price=float(h.get("averageprice") or 0),
                               last_price=float(h.get("ltp") or 0)))
        return out

    def todays_buys(self) -> list[Holding]:
        """Delivery buys made today, which reach the holdings list only after settlement."""
        rows = self._get("/rest/secure/angelbroking/order/v1/getPosition") or []
        out = []
        for p in rows:
            net = float(p.get("netqty") or 0)
            if net <= 0 or str(p.get("producttype", "")).upper() not in ("DELIVERY", "CNC"):
                continue
            out.append(Holding(symbol=_plain_symbol(p.get("tradingsymbol", "")), exchange=p.get("exchange", "NSE"),
                               isin="", quantity=net, average_price=float(p.get("buyavgprice") or p.get("netprice") or 0),
                               last_price=float(p.get("ltp") or 0)))
        return out

    def available_cash(self) -> float:
        data = self._get("/rest/secure/angelbroking/user/v1/getRMS") or {}
        return float(data.get("availablecash") or 0)

    def place_order(self, *_args, **_kwargs):
        raise AngelOneError("Orders are not sent to Angel One from Advisly: live API orders need a static IP registered "
                            "with Angel One. Baskets are executed through the platform's router.")


def _plain_symbol(tradingsymbol: str) -> str:
    """'INFY-EQ' -> 'INFY'. Angel One appends the series to NSE symbols."""
    return tradingsymbol.rsplit("-", 1)[0] if tradingsymbol.endswith(("-EQ", "-BE", "-BZ", "-SM", "-ST")) else tradingsymbol


# --- Owner-only test login -------------------------------------------------------------------------------------
# For checking the firm's own API key end to end (scripts/angelone_check.py). Clients never use this: it needs
# the account's MPIN and TOTP secret, which nobody should hand to another app.

def totp(secret: str, at: float | None = None) -> str:
    """RFC 6238 six-digit code, as an authenticator app shows it."""
    key = base64.b32decode(secret.replace(" ", "").upper() + "=" * (-len(secret.replace(" ", "")) % 8))
    counter = struct.pack(">Q", int((at if at is not None else time.time()) // 30))
    digest = hmac.new(key, counter, hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    return f"{(struct.unpack('>I', digest[offset:offset + 4])[0] & 0x7FFFFFFF) % 1_000_000:06d}"


def owner_login() -> str:
    """A session token for the account in ANGELONE_CLIENT_CODE / ANGELONE_MPIN / ANGELONE_TOTP_SECRET."""
    s = get_settings()
    if not (s.angelone_api_key and s.angelone_client_code and s.angelone_mpin and s.angelone_totp_secret):
        raise AngelOneError("Set ANGELONE_API_KEY, ANGELONE_CLIENT_CODE, ANGELONE_MPIN and ANGELONE_TOTP_SECRET in .env.")
    with httpx.Client(base_url=BASE, timeout=20.0) as http:
        r = http.post("/rest/auth/angelbroking/user/v1/loginByPassword",
                      json={"clientcode": s.angelone_client_code, "password": s.angelone_mpin, "totp": totp(s.angelone_totp_secret)},
                      headers={"X-PrivateKey": s.angelone_api_key, "X-UserType": "USER", "X-SourceID": "WEB",
                               "X-ClientLocalIP": "127.0.0.1", "X-ClientPublicIP": "127.0.0.1",
                               "X-MACAddress": "00:00:00:00:00:00", "Accept": "application/json",
                               "Content-Type": "application/json"})
    body = r.json() if r.content else {}
    if not body.get("status"):
        raise AngelOneError(body.get("message") or f"Angel One refused the login ({r.status_code}).")
    return body["data"]["jwtToken"]
