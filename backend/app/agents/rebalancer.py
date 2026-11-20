"""Asset Allocation & Rebalancing Agent. All arithmetic, no model.

Sells take the most tax-efficient lots first: losses, then long-term gains, then
short-term gains. AIF units are treated as illiquid and are never sold or auto-bought.
"""
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..compliance.fees import inr
from ..compliance.tax import effective_rate, rate_for, term_for
from .. import trading
from ..models import Client, Instrument, Lot, Proposal
from ..portfolio import (
    ASSET_CLASSES,
    client_lots,
    drift_report,
    latest_profile,
    valuation,
)
from .base import RunContext, run_agent
from .gatekeeper import post_trade_weights

MIN_TRADE = 5_000.0
DUST = 2_000.0  # a leftover smaller than this is sold too, rather than left as a stub position
LOW_RESEARCH_SCORE = 35.0


def lot_tax_per_rupee(lot: Lot, sold_on: date, slab_pct: float) -> float:
    ins = lot.instrument
    gain_per_unit = ins.last_price - lot.unit_cost
    if gain_per_unit <= 0:
        return gain_per_unit / ins.last_price  # negative: a loss lot is the best one to sell
    term = term_for(ins.tax_class, lot.acquired_on, sold_on)
    return gain_per_unit / ins.last_price * rate_for(ins.tax_class, term, slab_pct) / 100


def sell_order(lots: list[Lot], sold_on: date, slab_pct: float) -> list[Lot]:
    """Cheapest tax first; weak research scores break ties."""
    return sorted(lots, key=lambda lot: (lot_tax_per_rupee(lot, sold_on, slab_pct), lot.instrument.research_score))


def round_amount(amount: float) -> float:
    return float(int(amount / 100) * 100)


def best_buy(db: Session, asset_class: str) -> Instrument | None:
    candidates = db.scalars(select(Instrument).where(
        Instrument.asset_class == asset_class, Instrument.kind != "aif",
        (Instrument.plan.is_(None)) | (Instrument.plan == "direct"),
    )).all()
    return max(candidates, key=lambda i: i.research_score - i.risk_score * 0.1, default=None)


def build_legs(db: Session, client: Client, val: dict, bands: dict, today: date) -> tuple[list[dict], float]:
    total = val["total_value"]
    deltas = {c: bands[c]["target"] / 100 * total - val["by_class"][c] for c in ASSET_CLASSES}
    lots = client_lots(db, client.id)
    legs: list[dict] = []
    est_tax = 0.0
    sold_total = 0.0

    for asset_class in ASSET_CLASSES:
        need_to_sell = -deltas[asset_class]
        if asset_class == "cash" or need_to_sell < MIN_TRADE:
            continue
        sellable = [lot for lot in lots if lot.instrument.asset_class == asset_class and lot.instrument.kind != "aif"]
        per_instrument: dict[str, dict] = {}
        remaining = need_to_sell
        for lot in sell_order(sellable, today, client.tax_slab_pct):
            if remaining <= 0:
                break
            ins = lot.instrument
            amount = min(remaining, lot.quantity * ins.last_price)
            units = amount / ins.last_price
            gain = units * (ins.last_price - lot.unit_cost)
            term = term_for(ins.tax_class, lot.acquired_on, today)
            if gain > 0:
                est_tax += gain * effective_rate(ins.tax_class, term, client.tax_slab_pct, client.annual_income) / 100
            entry = per_instrument.setdefault(ins.id, {"instrument": ins, "amount": 0.0, "gain": 0.0})
            entry["amount"] += amount
            entry["gain"] += gain
            remaining -= amount
        for entry in per_instrument.values():
            ins = entry["instrument"]
            held = sum(lot.quantity for lot in lots if lot.instrument_id == ins.id)
            amount = round_amount(entry["amount"])
            if amount < MIN_TRADE:
                continue
            effect = f"estimated gain {inr(entry['gain'])}" if entry["gain"] >= 0 else f"books a loss of {inr(-entry['gain'])}"
            reason = f"Reduce {asset_class} towards target; {effect}"
            if held * ins.last_price - amount < DUST:  # sell it all rather than leave a stub position
                leg = trading.leg(ins, "sell", reason, quantity=held, held=held)
            else:  # shares: whole shares, rounded down; funds: units for this amount
                leg = trading.leg(ins, "sell", reason, amount=amount, held=held)
            if leg is None or leg["amount"] < MIN_TRADE and leg["quantity"] < held:
                continue
            sold_total += leg["amount"]
            legs.append(leg)

    available = sold_total + max(0.0, val["cash"] - bands["cash"]["target"] / 100 * total)
    wanted = {c: deltas[c] for c in ASSET_CLASSES if c != "cash" and deltas[c] >= MIN_TRADE}
    want_total = sum(wanted.values())
    scale = min(1.0, available / want_total) if want_total else 0.0
    for asset_class, amount in wanted.items():
        ins = best_buy(db, asset_class)
        amount = round_amount(amount * scale)
        if ins is None or amount < MIN_TRADE:
            continue
        # Shares and ETFs: as many whole shares as the amount buys, never more. Funds: the amount itself.
        leg = trading.leg(ins, "buy", f"Add to {asset_class} towards target; research score {ins.research_score:.0f}",
                          amount=amount)
        if leg is not None and leg["amount"] >= MIN_TRADE:
            legs.append(leg)
    return legs, est_tax


def _leg(ins: Instrument, side: str, amount: float, reason: str) -> dict | None:
    """Kept for callers that size by rupees; shares are rounded down to whole units."""
    return trading.leg(ins, side, reason, amount=amount)


def assess(db: Session, client: Client, today: date | None = None) -> dict:
    """Measure one client's drift and work out a suggested basket. Reads only: nothing is created or changed.

    outcome: no_profile | no_holdings | in_band | open_proposal | no_trades | suggestion
    """
    today = today or date.today()
    profile = latest_profile(db, client.id)
    if profile is None:
        return {"outcome": "no_profile", "note": "No signed risk profile, so there are no bands to compare with."}
    val = valuation(db, client.id)
    if val["total_value"] <= 0:
        return {"outcome": "no_holdings", "note": "No holdings or cash on file."}
    drift = drift_report(val["weights"], profile.bands)
    base = {"drift": drift, "category": profile.category, "total_value": round(val["total_value"], 2)}
    if not drift["breached"]:
        return {**base, "outcome": "in_band", "note": "Every asset class is inside its band. No action suggested."}
    pending = db.scalar(select(Proposal).where(
        Proposal.client_id == client.id, Proposal.kind == "rebalance",
        Proposal.status.in_(("proposed", "adviser_approved")),
    ))
    if pending is not None:
        return {**base, "outcome": "open_proposal", "proposal_id": pending.id, "proposal_status": pending.status,
                "note": "A rebalance for this client is already open."}
    legs, est_tax = build_legs(db, client, val, profile.bands, today)
    if not legs:
        return {**base, "outcome": "no_trades",
                "note": "Outside the bands, but it cannot be cured with liquid holdings. This needs your judgement."}
    flagged = [
        {"code": p["code"], "name": p["name"], "research_score": round(p["research_score"], 1)}
        for p in val["positions"] if p["research_score"] < LOW_RESEARCH_SCORE
    ]
    breached = [r["asset_class"] for r in drift["rows"] if r["breach"]]
    after = post_trade_weights(val, legs)
    uncurable = [c for c in breached if not profile.bands[c]["low"] <= after[c] <= profile.bands[c]["high"]]
    summary = f"Bring {', '.join(breached)} back inside the {profile.category} bands."
    if uncurable:
        summary = (f"Move {', '.join(breached)} towards the {profile.category} bands. {', '.join(uncurable).capitalize()} will stay "
                   "outside because illiquid holdings such as AIF units cannot be sold, so this needs adviser review.")
    return {**base, "outcome": "suggestion", "legs": legs, "summary": summary, "estimated_tax": round(est_tax, 2),
            "after": {k: round(v, 2) for k, v in after.items()}, "uncurable": uncurable, "low_research_holdings": flagged,
            "note": "Suggested by fixed rules from today's prices. Nothing happens unless you turn it into a recommendation."}


def draft_from(ctx: RunContext, client: Client, found: dict, created_by: str | None = None) -> Proposal:
    """Turn an assessed suggestion into a private draft for the adviser to review, explain and publish."""
    proposal = Proposal(
        firm_id=client.firm_id, client_id=client.id, kind="rebalance", legs=found["legs"], summary=found["summary"],
        created_by=created_by,
        analysis={"drift": found["drift"], "estimated_tax": found["estimated_tax"], "category": found["category"],
                  "uncurable": found["uncurable"], "total_value": found["total_value"],
                  "low_research_holdings": found["low_research_holdings"]},
    )
    ctx.db.add(proposal)
    ctx.db.flush()
    ctx.audit("proposal.created", client.id, proposal=proposal.id, kind="rebalance", legs=found["legs"],
              estimated_tax=found["estimated_tax"], logic="drift outside band; tax-aware lot selection")
    return proposal


def analyse_client(ctx: RunContext, client: Client, today: date | None = None) -> Proposal | None:
    found = assess(ctx.db, client, today)
    if found["outcome"] == "no_profile":
        ctx.step("skipped", f"{client.name}: no signed risk profile")
    elif found["outcome"] == "open_proposal":
        ctx.step("skipped", f"{client.name}: a rebalance proposal is already open")
    elif found["outcome"] == "no_trades":
        ctx.step("no_trades", f"{client.name}: breach cannot be cured with liquid holdings")
    if "drift" in found:
        ctx.step("drift", f"{client.name}: max drift {found['drift']['max_abs_drift']:.1f}%, breached={found['drift']['breached']}")
    return draft_from(ctx, client, found) if found["outcome"] == "suggestion" else None


def sweep(db: Session, firm_id: str, trigger: str = "manual", client_ids: list[str] | None = None) -> list[Proposal]:
    """client_ids limits the sweep to one adviser's clients; None means the whole firm."""
    with run_agent(db, firm_id, "rebalancer", trigger) as ctx:
        q = select(Client).where(Client.firm_id == firm_id, Client.status == "active")
        if client_ids is not None:
            q = q.where(Client.id.in_(client_ids))
        clients = db.scalars(q).all()
        proposals = [p for c in clients if (p := analyse_client(ctx, c))]
        ctx.output = {"clients_scanned": len(clients), "proposals": len(proposals)}
        return proposals
