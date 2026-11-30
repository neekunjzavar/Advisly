"""How a trade is sized, the way the market sizes it.

Shares and ETFs trade on the exchange in whole units: an order says how many shares, and its value is shares x the
price at that moment. Rs 12,000 of a Rs 1,084.50 share buys 11 shares (Rs 11,929.50); the Rs 70.50 left stays as cash.
Mutual funds are bought for a rupee amount, and the fund allots units (to three decimals) at that day's NAV; they
are redeemed by units. AIF units are not traded here.

Every basket leg says which kind it is in "unit": "shares" (quantity is the order) or "rupees" (amount is the order).
"""
import math

from .models import Instrument, new_id

EXCHANGE_KINDS = ("equity", "gold", "bond")  # shares, gold and silver ETFs, Bharat Bond ETFs: all exchange-traded
FUND_UNIT_DECIMALS = 3


def by_shares(kind: str) -> bool:
    return kind in EXCHANGE_KINDS


def unit_of(leg: dict) -> str:
    """Legs drafted before "unit" existed: decided by the instrument kind."""
    return leg.get("unit") or ("shares" if by_shares(leg.get("kind", "")) else "rupees")


def whole(quantity: float) -> int:
    return int(math.floor(quantity + 1e-9))


def size(ins: Instrument, side: str, *, amount: float | None = None, quantity: float | None = None,
         held: float | None = None) -> tuple[float, float]:
    """(quantity, rupee value at the current price). Shares round down to whole units and never exceed what is held."""
    price = ins.last_price
    if by_shares(ins.kind):
        qty = whole(quantity if quantity is not None else (amount or 0.0) / price)
        if side == "sell" and held is not None:
            qty = min(qty, whole(held))
        return float(qty), round(qty * price, 2)
    if quantity is not None:  # redeeming a number of fund units (for example the whole holding)
        qty = quantity if held is None else min(quantity, held)
        return round(qty, 6), round(qty * price, 2)
    qty = (amount or 0.0) / price
    step = 10 ** -FUND_UNIT_DECIMALS
    # A redemption that comes to the whole holding (give or take rounding) redeems exactly what is held.
    if side == "sell" and held is not None and qty > held - step:
        return round(held, 6), round(held * price, 2)
    if side == "sell":  # never round a redemption up past the units the amount covers
        return round(math.floor(qty / step + 1e-6) * step, FUND_UNIT_DECIMALS), round(amount or 0.0, 2)
    return round(qty, FUND_UNIT_DECIMALS), round(amount or 0.0, 2)


def leg(ins: Instrument, side: str, reason: str, *, amount: float | None = None, quantity: float | None = None,
        held: float | None = None) -> dict | None:
    """One basket line, or None when it rounds to nothing (for example less than one share)."""
    qty, value = size(ins, side, amount=amount, quantity=quantity, held=held)
    if qty <= 0 or value <= 0:
        return None
    return {"leg_id": new_id("leg"), "instrument_id": ins.id, "code": ins.code, "symbol": ins.exchange_symbol or None,
            "name": ins.name, "kind": ins.kind, "asset_class": ins.asset_class, "plan": ins.plan, "side": side,
            "unit": "shares" if by_shares(ins.kind) else "rupees", "quantity": qty, "price": round(ins.last_price, 4),
            "amount": value, "reason": reason.strip()}


def value_now(leg_: dict, price: float) -> float:
    """What a leg is worth at today's price: shares x price for share orders and fund redemptions, else the amount."""
    if unit_of(leg_) == "shares" or leg_["side"] == "sell":
        return round(leg_["quantity"] * price, 2)
    return leg_["amount"]


def describe(leg_: dict) -> str:
    """"Buy 46 shares of Infosys Ltd (about Rs 49,887)" or "Invest Rs 50,000 in Mirae Asset Large Cap Fund"."""
    from .compliance.fees import inr

    if unit_of(leg_) == "shares":
        n = int(leg_["quantity"])
        return f"{leg_['side'].capitalize()} {n} share{'s' if n != 1 else ''} of {leg_['name']} (about {inr(leg_['amount'])})"
    if leg_["side"] == "buy":
        return f"Invest {inr(leg_['amount'])} in {leg_['name']}"
    return f"Redeem {leg_['quantity']:,.3f} units of {leg_['name']} (about {inr(leg_['amount'])})"
