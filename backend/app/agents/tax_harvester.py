"""Tax-Loss Harvesting Agent.

India has no statutory wash-sale rule, but a sale with no commercial purpose can invite
anti-avoidance scrutiny. The agent therefore swaps into a different fund of the same
sub-class instead of rebuying the same security, and flags this for the adviser.
"""
from collections import defaultdict
from datetime import date
from types import SimpleNamespace

from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import trading
from ..compliance import tax
from ..compliance.fees import inr
from ..compliance.rulepack import TAX_RULES, indian_fy
from ..models import Client, Instrument, Proposal, RealisedGain
from ..portfolio import client_lots, latest_profile
from .base import RunContext, run_agent

MIN_LOSS = 5_000.0
MIN_NET_SAVING = 1_000.0


def year_gains(db: Session, client_id: str, tax_year: str) -> tax.YearGains:
    rows = db.execute(select(RealisedGain.tax_class, RealisedGain.term, RealisedGain.amount).where(
        RealisedGain.client_id == client_id, RealisedGain.tax_year == tax_year)).all()
    return tax.summarise_gains([tuple(r) for r in rows])


def replacement_for(db: Session, ins: Instrument) -> Instrument | None:
    """Where the sale proceeds go, so the client's asset allocation does not move.

    First choice is the best-researched different instrument of the same sub-class. Some sub-classes hold
    only one instrument (a single stock in a sector), so the fallback is the same asset class: the same
    kind of instrument first, then any. The strategic bands are set per asset class, so they still hold;
    the sector or style does change, and the note says so for the adviser.
    """
    candidates = db.scalars(select(Instrument).where(
        Instrument.asset_class == ins.asset_class, Instrument.id != ins.id, Instrument.kind != "aif",
        (Instrument.plan.is_(None)) | (Instrument.plan == "direct"),
    )).all()
    for group in ([i for i in candidates if i.sub_class == ins.sub_class],
                  [i for i in candidates if i.kind == ins.kind],
                  candidates):
        if group:
            return max(group, key=lambda i: i.research_score)
    return None


def scan_client(ctx: RunContext, client: Client, today: date | None = None) -> dict:
    db = ctx.db
    today = today or date.today()
    tax_year = indian_fy(today)
    gains = year_gains(db, client.id, tax_year)

    by_instrument: dict[str, list] = defaultdict(list)
    for lot in client_lots(db, client.id):
        if lot.instrument.last_price < lot.unit_cost and lot.instrument.kind != "aif":
            by_instrument[lot.instrument_id].append(lot)

    opportunities = []
    small_losses = []
    running = tax.YearGains(**gains.__dict__)
    for lots in by_instrument.values():
        ins = lots[0].instrument
        for term in ("short", "long"):
            term_lots = [lot for lot in lots if tax.term_for(ins.tax_class, lot.acquired_on, today) == term]
            if not term_lots:
                continue
            loss = sum(lot.quantity * (lot.unit_cost - ins.last_price) for lot in term_lots)
            proceeds = sum(lot.quantity * ins.last_price for lot in term_lots)
            if loss < MIN_LOSS:
                small_losses.append({"code": ins.code, "name": ins.name, "term": term, "unrealised_loss": round(loss, 2)})
                continue
            saving = tax.harvest_saving(running, loss, term, client.tax_slab_pct, client.annual_income)
            exit_cost = proceeds * ins.exit_load_pct / 100
            net = saving - exit_cost
            swap = replacement_for(db, ins)
            opportunities.append({
                "instrument_id": ins.id, "code": ins.code, "name": ins.name, "term": term,
                "unrealised_loss": round(loss, 2), "proceeds": round(proceeds, 2), "tax_saving": round(saving, 2),
                "exit_cost": round(exit_cost, 2), "net_saving": round(net, 2),
                "replacement": {"id": swap.id, "code": swap.code, "name": swap.name,
                                "same_sub_class": swap.sub_class == ins.sub_class} if swap else None,
                "actionable": bool(net >= MIN_NET_SAVING and swap),
                "note": _note(net, swap, loss, ins),
            })
            if net >= MIN_NET_SAVING and swap:
                running = _with_loss(running, loss, term)
    opportunities.sort(key=lambda o: -o["net_saving"])
    return {
        "client_id": client.id, "client_name": client.name, "tax_year": tax_year, "rules": TAX_RULES.id,
        "realised": gains.__dict__, "opportunities": opportunities, "small_losses": small_losses,
        "thresholds": {"min_loss": MIN_LOSS, "min_net_saving": MIN_NET_SAVING},
        "tax_before": round(tax.tax_due(gains, client.tax_slab_pct, income=client.annual_income), 2),
        "tax_after": round(tax.tax_due(running, client.tax_slab_pct, income=client.annual_income), 2),
        "includes": f"surcharge ({tax.surcharge_pct(client.annual_income):g}% band before capital-gains caps) and {TAX_RULES.cess_pct:g}% cess",
    }


def _with_loss(y: tax.YearGains, loss: float, term: str) -> tax.YearGains:
    after = tax.YearGains(**y.__dict__)
    if term == "short":
        after.st_loss += loss
    else:
        after.lt_loss += loss
    return after


def _note(net: float, swap: Instrument | None, loss: float, ins: Instrument) -> str:
    if swap is None:
        return "Nothing else in this asset class to move into, so harvesting would change the allocation."
    if net < MIN_NET_SAVING:
        return (f"Net saving is under the {inr(MIN_NET_SAVING)} minimum: there are not enough taxable gains this year to set "
                f"it against, or the exit load cancels it. The loss of {inr(loss)} could still be carried forward for up to "
                f"{TAX_RULES.loss_carry_forward_years} years if the client files on time.")
    if swap.sub_class != ins.sub_class:
        return (f"Nothing else of exactly this type is available, so the swap stays in {ins.asset_class} but changes the "
                "sector or style. Adviser to confirm that suits the client and that there is a commercial reason beyond tax.")
    return "Swap into a different fund. Adviser to confirm there is a commercial reason beyond tax."


def open_harvest(db: Session, client_id: str) -> Proposal | None:
    return db.scalar(select(Proposal).where(
        Proposal.client_id == client_id, Proposal.kind == "tax_harvest",
        Proposal.status.in_(("proposed", "adviser_approved")),
    ))


def assess(db: Session, client: Client, today: date | None = None) -> dict:
    """Scan one client's lots for losses worth booking. Reads only: nothing is created or changed.

    outcome: no_profile | no_holdings | open_proposal | suggestion | no_saving | no_losses
    """
    if latest_profile(db, client.id) is None:
        return {"outcome": "no_profile", "note": "No signed risk profile, so no advice can be drafted yet."}
    if not client_lots(db, client.id):
        return {"outcome": "no_holdings", "note": "No holdings on file."}
    scan = scan_client(SimpleNamespace(db=db), client, today)
    actionable = [o for o in scan["opportunities"] if o["actionable"]]
    saving = round(sum(o["net_saving"] for o in actionable), 2)
    out = {**scan, "estimated_saving": saving}
    existing = open_harvest(db, client.id)
    if existing is not None:
        return {**out, "outcome": "open_proposal", "proposal_id": existing.id,
                "note": "A tax-loss harvest for this client is already open."}
    if actionable:
        return {**out, "outcome": "suggestion",
                "note": f"Booking {len(actionable)} loss{'es' if len(actionable) > 1 else ''} would save an estimated {inr(saving)} "
                        f"in tax for {scan['tax_year']}, with the money moved into a similar fund."}
    if scan["opportunities"]:
        return {**out, "outcome": "no_saving",
                "note": "There are losses, but booking them would not save enough tax this year. The reason is shown against each one."}
    if scan["small_losses"]:
        return {**out, "outcome": "no_losses",
                "note": f"Only small losses, each under the {inr(MIN_LOSS)} minimum worth trading for."}
    return {**out, "outcome": "no_losses", "note": "No holding is below its purchase price."}


def propose(ctx: RunContext, client: Client, scan: dict, created_by: str | None = None) -> Proposal | None:
    db = ctx.db
    actionable = [o for o in scan["opportunities"] if o["actionable"]]
    if not actionable or latest_profile(db, client.id) is None:
        return None
    if open_harvest(db, client.id) is not None:
        return None
    legs: list[dict] = []
    for o in actionable:
        sold = db.get(Instrument, o["instrument_id"])
        bought = db.get(Instrument, o["replacement"]["id"])
        amount = float(int(o["proceeds"] / 100) * 100)
        sell = trading.leg(sold, "sell", f"Book {o['term']}-term loss of {inr(o['unrealised_loss'])}", amount=amount)
        if sell is None:
            continue
        # The replacement is bought with what the sale raises: whole shares if it is exchange-traded.
        buy = trading.leg(bought, "buy", f"Keep the allocation; replaces {sold.name}", amount=sell["amount"])
        legs.extend(x for x in (sell, buy) if x is not None)
    if not legs:
        return None
    total_saving = sum(o["net_saving"] for o in actionable)
    proposal = Proposal(
        firm_id=client.firm_id, client_id=client.id, kind="tax_harvest", legs=legs, created_by=created_by,
        summary=f"Harvest losses to save an estimated {inr(total_saving)} in tax for {scan['tax_year']}.",
        analysis={"tax_year": scan["tax_year"], "opportunities": actionable, "rules": scan["rules"],
                  "tax_before": scan["tax_before"], "tax_after": scan["tax_after"],
                  "estimated_saving": round(total_saving, 2)},
    )
    db.add(proposal)
    db.flush()
    ctx.audit("proposal.created", client.id, proposal=proposal.id, kind="tax_harvest", legs=legs,
              estimated_saving=round(total_saving, 2), rules=scan["rules"])
    return proposal


def sweep(db: Session, firm_id: str, trigger: str = "manual", client_ids: list[str] | None = None) -> dict:
    """client_ids limits the sweep to one adviser's clients; None means the whole firm."""
    with run_agent(db, firm_id, "tax_harvester", trigger) as ctx:
        q = select(Client).where(Client.firm_id == firm_id, Client.status == "active")
        if client_ids is not None:
            q = q.where(Client.id.in_(client_ids))
        clients = db.scalars(q).all()
        scans, proposals = [], 0
        for client in clients:
            scan = scan_client(ctx, client)
            scans.append(scan)
            if propose(ctx, client, scan):
                proposals += 1
            ctx.step("scanned", f"{client.name}: {len(scan['opportunities'])} opportunities")
        ctx.output = {"clients_scanned": len(clients), "proposals": proposals}
        return {"scans": scans, "proposals_created": proposals}
