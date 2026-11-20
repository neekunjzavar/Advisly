"""Multi-Broker Order Routing Agent.

Sends cleared baskets to the Go router, or to an in-process equivalent when ROUTER_URL is
unset. Both verify the signed clearance independently of the gatekeeper's Python code path.
"""
import hashlib
import random
from datetime import date

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import trading
from ..compliance.rulepack import indian_fy
from ..compliance.tax import term_for
from ..config import get_settings
from ..models import Client, Instrument, Lot, Order, Proposal, RealisedGain
from ..portfolio import adjust_cash, client_lots
from ..security import verify_clearance
from . import gatekeeper
from .base import RunContext, run_agent
from .rebalancer import sell_order

VENUES: dict[str, list[tuple[str, float]]] = {
    "mutual_fund": [("BSE_STAR_MF", 42.0), ("NSE_NMF_II", 55.0), ("MFU", 70.0)],
    "equity": [("BROKER_ALPHA", 18.0), ("BROKER_BETA", 26.0)],
    "gold": [("BROKER_ALPHA", 18.0), ("BROKER_BETA", 26.0)],
    "bond": [("BROKER_BETA", 26.0), ("BROKER_ALPHA", 31.0)],
    "aif": [("AIF_DESK", 400.0)],
}


class RouterRejected(Exception):
    pass


class RouterUnavailable(Exception):
    pass


def route_locally(basket_id: str, clearance: str, legs: list[dict]) -> list[dict]:
    ok, reason = verify_clearance(clearance, basket_id, legs)
    if not ok:
        raise RouterRejected(reason)
    results = []
    for leg in legs:
        rng = random.Random(int(hashlib.sha256(leg["leg_id"].encode()).hexdigest()[:8], 16))
        venue, base = min(((v, b * rng.uniform(0.7, 1.4)) for v, b in VENUES[leg["kind"]]), key=lambda x: x[1])
        ref = f"{venue[:3]}-{hashlib.sha256((basket_id + leg['leg_id']).encode()).hexdigest()[:10].upper()}"
        results.append({"leg_id": leg["leg_id"], "venue": venue, "venue_ref": ref, "status": "filled",
                        "latency_ms": round(base, 1)})
    return results


def route(basket_id: str, clearance: str, legs: list[dict]) -> list[dict]:
    url = get_settings().router_url
    if not url:
        return route_locally(basket_id, clearance, legs)
    try:
        response = httpx.post(f"{url.rstrip('/')}/v1/baskets",
                              json={"basket_id": basket_id, "clearance": clearance, "legs": legs}, timeout=20)
    except httpx.HTTPError as exc:
        raise RouterUnavailable(str(exc)) from exc
    if response.status_code == 403:
        raise RouterRejected(response.json().get("error", "rejected"))
    if response.status_code >= 400:
        raise RouterUnavailable(f"router returned {response.status_code}")
    return response.json()["results"]


def apply_sell(ctx: RunContext, client: Client, leg: dict, proposal: Proposal, today: date) -> float:
    """Consume lots in tax-efficient order and record each realised gain."""
    db = ctx.db
    lots = [lot for lot in client_lots(db, client.id) if lot.instrument_id == leg["instrument_id"]]
    remaining = leg["quantity"]
    proceeds = 0.0
    for lot in sell_order(lots, today, client.tax_slab_pct):
        if remaining <= 1e-9:
            break
        ins = lot.instrument
        units = min(remaining, lot.quantity)
        db.add(RealisedGain(
            firm_id=client.firm_id, client_id=client.id, instrument_id=ins.id, tax_year=indian_fy(today),
            term=term_for(ins.tax_class, lot.acquired_on, today), tax_class=ins.tax_class,
            amount=round(units * (ins.last_price - lot.unit_cost), 2), realised_on=today,
        ))
        proceeds += units * ins.last_price
        lot.quantity -= units
        remaining -= units
        if lot.quantity <= 1e-9:
            db.delete(lot)
    adjust_cash(db, client.id, proceeds)  # what was actually sold, at the fill price
    return round(proceeds, 2)


def apply_buy(ctx: RunContext, client: Client, leg: dict, today: date) -> float:
    """Shares and ETFs fill the whole number of shares ordered, at the fill price; funds allot units for the amount.
    Returns what was paid."""
    price = ctx.db.get(Instrument, leg["instrument_id"]).last_price
    if trading.unit_of(leg) == "shares":
        quantity = float(trading.whole(leg["quantity"]))
        paid = round(quantity * price, 2)
    else:
        paid = leg["amount"]
        quantity = round(paid / price, trading.FUND_UNIT_DECIMALS)
    ctx.db.add(Lot(firm_id=client.firm_id, client_id=client.id, instrument_id=leg["instrument_id"],
                   quantity=quantity, unit_cost=price, acquired_on=today))
    adjust_cash(ctx.db, client.id, -paid)
    return paid


def supersede_open(ctx: RunContext, executed: Proposal) -> None:
    """Other open proposals were built on holdings that have now changed, so they must not run."""
    stale = ctx.db.scalars(select(Proposal).where(
        Proposal.client_id == executed.client_id, Proposal.id != executed.id,
        Proposal.status.in_(("proposed", "adviser_approved")))).all()
    for other in stale:
        other.status = "superseded"
        ctx.audit("proposal.superseded", other.id, by=executed.id)


def execute(db: Session, proposal: Proposal, trigger: str = "client") -> dict:
    """Gate, then route, then apply fills. A failed gate leaves the portfolio untouched."""
    client = db.get(Client, proposal.client_id)
    passed, clearance, checks = gatekeeper.clear(db, proposal, trigger)
    if not passed:
        proposal.status = "blocked"
        db.flush()
        return {"status": "blocked", "failed": [c.code for c in checks if not c.passed]}

    with run_agent(db, client.firm_id, "order_router", trigger, proposal.id) as ctx:
        try:
            results = route(proposal.id, clearance, proposal.legs)
        except (RouterRejected, RouterUnavailable) as exc:
            ctx.status = "blocked"
            ctx.audit("routing.failed", proposal.id, reason=str(exc))
            ctx.output = {"error": str(exc)}
            return {"status": "routing_failed", "error": str(exc)}

        today = date.today()
        by_leg = {r["leg_id"]: r for r in results}
        ordered = sorted(proposal.legs, key=lambda leg: leg["side"] != "sell")  # sells fund the buys
        for leg in ordered:
            fill = by_leg[leg["leg_id"]]
            if leg["side"] == "sell":
                value = apply_sell(ctx, client, leg, proposal, today)
            else:
                value = apply_buy(ctx, client, leg, today)
            db.add(Order(firm_id=client.firm_id, client_id=client.id, proposal_id=proposal.id,
                         instrument_id=leg["instrument_id"], side=leg["side"], amount=value,
                         quantity=leg["quantity"], venue=fill["venue"], venue_ref=fill["venue_ref"],
                         status=fill["status"], latency_ms=fill["latency_ms"]))
            ctx.step("routed", f"{leg['side']} {leg['code']} via {fill['venue']}", ref=fill["venue_ref"])
            db.flush()
        proposal.status = "executed"
        ctx.audit("orders.executed", proposal.id, client=client.id, results=results)
        supersede_open(ctx, proposal)
        ctx.output = {"orders": len(results)}
        return {"status": "executed", "orders": results}


def orders_for(db: Session, proposal_id: str) -> list[Order]:
    return list(db.scalars(select(Order).where(Order.proposal_id == proposal_id)))
