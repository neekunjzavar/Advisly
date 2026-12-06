"""The adviser-client relationship: consent-based assignment, and recommendations an adviser publishes.

Assignment. The client chooses: they browse the firm's advisers (with how many clients each serves) and
ask one to take them on; the adviser accepts or declines. A client has one open request at a time, and
one adviser at a time (the database refuses a second active row). Until the adviser accepts, they see
only the client's name, category and onboarding stage. When the assignment ends, the adviser loses access
to the client's private records; the client keeps every recommendation that was published to them.

Recommendations. System-generated proposals, and baskets an adviser builds, start as private drafts.
The adviser adds a rationale, risks and assumptions and publishes. Each publication is stored as an
immutable version, so it is always possible to show exactly what the client was shown. Publishing
never trades: only the client's explicit confirmation, through the existing gate and router, does.
"""
import hashlib
from collections import defaultdict
from datetime import date

from fastapi import HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from . import ledger, push
from .compliance.tax import effective_rate, term_for
from .ledger import canonical
from .models import (
    AdviserApplication,
    AdvisoryAssignment,
    Agreement,
    Client,
    ComplianceAlert,
    Firm,
    Instrument,
    KycRecord,
    Proposal,
    RecommendationMessage,
    RecommendationVersion,
    User,
    utcnow,
)
from .portfolio import client_lots, drift_report, latest_profile, valuation

# What an adviser sees once a client accepts. Shown to the client before they decide.
SHARED_WITH_ADVISER = [
    "Onboarding progress and identity verification status (not your ID documents)",
    "Your signed risk profile and score",
    "Your advisory agreement status",
    "Your holdings, cash and allocation",
    "Your money plan: income, spending, loans, emergency fund and goals",
    "Recommendations you have received and your responses",
]
STAGES = {"segregation": "Starting", "kyc": "Verifying identity", "risk_profile": "Risk questions",
          "risk_signoff": "Signing risk profile", "agreement": "Agreement being drafted", "esign": "Signing agreement",
          "activation": "Activating"}
DRAFT = "proposed"
OPEN_TO_CLIENT = ("adviser_approved",)


# --- Access ---------------------------------------------------------------------------------------

def active_assignment(db: Session, client_id: str) -> AdvisoryAssignment | None:
    return db.scalar(select(AdvisoryAssignment).where(AdvisoryAssignment.client_id == client_id,
                                                      AdvisoryAssignment.status == "active"))


def adviser_serves(db: Session, adviser_id: str, client_id: str) -> bool:
    row = active_assignment(db, client_id)
    return row is not None and row.adviser_id == adviser_id


def assigned_client_ids(db: Session, adviser_id: str) -> list[str]:
    return list(db.scalars(select(AdvisoryAssignment.client_id).where(AdvisoryAssignment.adviser_id == adviser_id,
                                                                      AdvisoryAssignment.status == "active")))


def display_name(name: str) -> str:
    """'Kavya Raman' as 'Kavya R.': enough to recognise a client, not a full identity."""
    parts = name.split()
    return parts[0] if len(parts) == 1 else f"{parts[0]} {parts[-1][0]}."


def stage_of(db: Session, client: Client) -> str:
    from .workflows import onboarding

    if client.status == "active":
        return "Active client"
    run = onboarding.get_run(db, client.id)
    if run is None:
        return "Not started onboarding"
    if run.status == "failed":
        return "Onboarding on hold"
    return STAGES.get(run.current_step, "Onboarding")


# --- Choosing an adviser --------------------------------------------------------------------------

def _get(db: Session, assignment_id: str, firm_id: str) -> AdvisoryAssignment:
    row = db.get(AdvisoryAssignment, assignment_id)
    if row is None or row.firm_id != firm_id:
        raise HTTPException(404, "Request not found.")
    return row


def client_counts(db: Session, firm_id: str) -> dict[str, int]:
    """How many clients each adviser in the firm serves right now."""
    rows = db.execute(select(AdvisoryAssignment.adviser_id, func.count()).where(
        AdvisoryAssignment.firm_id == firm_id, AdvisoryAssignment.status == "active").group_by(AdvisoryAssignment.adviser_id))
    return {adviser_id: n for adviser_id, n in rows}


def _adviser_card(db: Session, adviser: User, firm: Firm, counts: dict[str, int]) -> dict:
    application = db.scalar(select(AdviserApplication).where(AdviserApplication.user_id == adviser.id,
                                                             AdviserApplication.status == "approved").limit(1))
    return {"id": adviser.id, "name": adviser.name, "firm": firm.name, "sebi_reg_no": firm.sebi_reg_no,
            "clients": counts.get(adviser.id, 0), "experience_years": application.experience_years if application else None,
            "on_advisly_since": adviser.created_at.date().isoformat()}


def assignment_payload(row: AdvisoryAssignment, db: Session, for_client: bool = False) -> dict:
    firm = db.get(Firm, row.firm_id)
    out = {"id": row.id, "status": row.status, "message": row.message,
           "requested_at": row.requested_at.isoformat() + "Z",
           "responded_at": row.responded_at.isoformat() + "Z" if row.responded_at else None,
           "ended_at": row.ended_at.isoformat() + "Z" if row.ended_at else None, "end_reason": row.end_reason,
           "adviser": _adviser_card(db, row.adviser, firm, client_counts(db, row.firm_id))}
    if for_client:
        out["will_see"] = SHARED_WITH_ADVISER
    else:
        # The client chose to approach this adviser, so their name goes with the request. Their records do not.
        client = row.client
        out["client"] = {"id": client.id, "display_name": client.name, "category": client.category,
                         "stage": stage_of(db, client)}
    return out


def directory(db: Session, client_user: User) -> list[dict]:
    """Every adviser at the client's firm and how many clients each serves now. Alphabetical: the client decides."""
    firm = db.get(Firm, client_user.firm_id)
    counts = client_counts(db, firm.id)
    advisers = db.scalars(select(User).where(User.firm_id == firm.id, User.role == "adviser").order_by(User.name)).all()
    mine = {r.adviser_id: r for r in db.scalars(select(AdvisoryAssignment).where(
        AdvisoryAssignment.client_id == client_user.client_id, AdvisoryAssignment.status.in_(("requested", "active"))))}
    out = []
    for a in advisers:
        row = mine.get(a.id)
        out.append({**_adviser_card(db, a, firm, counts),
                    "my_request": {"id": row.id, "status": row.status} if row else None})
    return out


def request_adviser(db: Session, client_user: User, adviser: User, message: str) -> AdvisoryAssignment:
    """The client asks one adviser to take them on. One open request at a time, and not while they have an adviser."""
    client = db.get(Client, client_user.client_id)
    if client.status in ("blocked", "exited"):
        raise HTTPException(409, "Your account cannot take on an adviser right now.")
    if adviser.role != "adviser" or adviser.firm_id != client.firm_id:
        raise HTTPException(404, "Adviser not found.")
    current = active_assignment(db, client.id)
    if current is not None:
        raise HTTPException(409, f"{current.adviser.name} is already your adviser." if current.adviser_id == adviser.id
                            else "You already have an adviser. End that relationship before asking someone else.")
    waiting = db.scalar(select(AdvisoryAssignment).where(AdvisoryAssignment.client_id == client.id,
                                                         AdvisoryAssignment.status == "requested"))
    if waiting is not None:
        if waiting.adviser_id == adviser.id:
            return waiting
        raise HTTPException(409, f"You are waiting for {waiting.adviser.name} to reply. Cancel that request to ask someone else.")
    row = AdvisoryAssignment(firm_id=client.firm_id, client_id=client.id, adviser_id=adviser.id, message=message.strip())
    db.add(row)
    db.flush()
    ledger.append(db, client.firm_id, f"user:{client_user.id}", "assignment.requested", subject=client.id,
                  payload={"assignment": row.id, "adviser": adviser.id})
    push.notify_users(db, [adviser.id], "A client asked you to be their adviser", "Open Advisly to reply.", {"screen": "requests"})
    return row


def cancel(db: Session, row: AdvisoryAssignment, client_user: User) -> None:
    """The client takes back a request the adviser has not answered."""
    if row.client_id != client_user.client_id:
        raise HTTPException(404, "Request not found.")
    if row.status != "requested":
        raise HTTPException(409, f"This request is already {row.status}.")
    row.status, row.responded_at = "withdrawn", utcnow()
    ledger.append(db, row.firm_id, f"user:{client_user.id}", "assignment.withdrawn", subject=row.client_id, payload={"assignment": row.id})


def accept(db: Session, row: AdvisoryAssignment, adviser: User) -> AdvisoryAssignment:
    """The adviser takes the client on. Locks the client so two acceptances cannot both win."""
    if row.adviser_id != adviser.id:
        raise HTTPException(404, "Request not found.")
    if db.bind.dialect.name == "postgresql":
        db.execute(select(Client.id).where(Client.id == row.client_id).with_for_update())
    db.refresh(row)
    if row.status != "requested":
        raise HTTPException(409, f"This request is {row.status}, so it can no longer be accepted.")
    if active_assignment(db, row.client_id) is not None:
        raise HTTPException(409, "This client already has an adviser.")
    row.status, row.responded_at = "active", utcnow()
    try:
        db.flush()
    except IntegrityError as exc:  # another acceptance committed first
        db.rollback()
        raise HTTPException(409, "This client already has an adviser. Refresh to see the latest.") from exc
    client = db.get(Client, row.client_id)
    client.adviser_id = row.adviser_id
    ledger.append(db, row.firm_id, f"user:{adviser.id}", "assignment.accepted", subject=row.client_id,
                  payload={"assignment": row.id, "adviser": row.adviser_id})
    push.notify_client(db, row.client_id, "Your adviser accepted", "Open Advisly to see your adviser.", {"screen": "advisor"})
    return row


def decline(db: Session, row: AdvisoryAssignment, adviser: User, reason: str = "") -> None:
    if row.adviser_id != adviser.id:
        raise HTTPException(404, "Request not found.")
    if row.status != "requested":
        raise HTTPException(409, f"This request is already {row.status}.")
    row.status, row.responded_at, row.end_reason = "declined", utcnow(), reason.strip()
    ledger.append(db, row.firm_id, f"user:{adviser.id}", "assignment.declined", subject=row.client_id,
                  payload={"assignment": row.id, "reason": reason.strip()})
    push.notify_client(db, row.client_id, "An adviser could not take you on", "Open Advisly to choose another adviser.",
                       {"screen": "advisor"})


def end(db: Session, row: AdvisoryAssignment, by: User, reason: str) -> None:
    """End an active relationship. The adviser loses access; published advice stays with the client."""
    allowed = (by.role == "client" and by.client_id == row.client_id) or (by.role == "adviser" and by.id == row.adviser_id) \
        or (by.role == "admin" and by.firm_id == row.firm_id)
    if not allowed:
        raise HTTPException(404, "Assignment not found.")
    if row.status != "active":
        raise HTTPException(409, "This relationship is not active.")
    row.status, row.ended_at, row.ended_by, row.end_reason = "ended", utcnow(), f"user:{by.id}", reason.strip()
    client = db.get(Client, row.client_id)
    client.adviser_id = None
    # Unpublished drafts were the former adviser's working notes; they are withdrawn, not handed on.
    for draft in db.scalars(select(Proposal).where(Proposal.client_id == row.client_id, Proposal.status == DRAFT)).all():
        draft.status = "superseded"
    ledger.append(db, row.firm_id, f"user:{by.id}", "assignment.ended", subject=row.client_id,
                  payload={"assignment": row.id, "adviser": row.adviser_id, "reason": reason.strip()})
    other = row.adviser_id if by.role != "adviser" else None
    if other:
        push.notify_users(db, [other], "A client relationship ended", "Open Advisly for details.", {"screen": "my_clients"})
    else:
        push.notify_client(db, row.client_id, "Your adviser relationship ended", "Open Advisly for details.", {"screen": "advisor"})


# --- Workspace ------------------------------------------------------------------------------------

def prerequisites(db: Session, client: Client) -> list[dict]:
    """What must be in place before advice can be acted on, and how to fix what is missing."""
    from .agents.gatekeeper import segregation_issue

    firm = db.get(Firm, client.firm_id)
    kyc = db.scalar(select(KycRecord).where(KycRecord.client_id == client.id).order_by(KycRecord.created_at.desc()).limit(1))
    profile = latest_profile(db, client.id)
    agreement = db.scalar(select(Agreement).where(Agreement.client_id == client.id, Agreement.status == "signed"))
    issue = segregation_issue(firm, client.family)
    val = valuation(db, client.id)
    items = [
        ("kyc", "Identity verified", kyc is not None and kyc.status == "verified",
         "The client finishes e-KYC; compliance decides any file that needs a person." if not kyc or kyc.status != "review"
         else "Waiting for compliance to review the identity file."),
        ("risk_profile", "Signed, current risk profile", profile is not None and (profile.review_due is None or profile.review_due >= date.today()),
         "The client answers the risk questions and signs the result." if profile is None else "The profile is due for review: ask the client to answer again."),
        ("agreement", "Signed advisory agreement", agreement is not None, "Draft the agreement from the client file; the client signs with eSign."),
        ("segregation", "No distribution relationship with the family", issue is None, issue or ""),
        ("holdings", "Holdings or cash on file", val["total_value"] > 0, "Ask the client to add investments or import a statement."),
    ]
    return [{"key": k, "label": label, "met": bool(ok), "how": "" if ok else how} for k, label, ok, how in items]


def kyc_summary(record: KycRecord | None) -> dict | None:
    """Status and the checks still open. No names, numbers, addresses or document details."""
    if record is None:
        return None
    open_checks = [c["detail"] for c in record.checks.values() if c.get("pass") is not True]
    return {"status": record.status, "verified_at": record.verified_at.isoformat() if record.verified_at else None,
            "checks_passed": sum(1 for c in record.checks.values() if c.get("pass") is True),
            "checks_total": len(record.checks), "open": open_checks}


def client_alerts(db: Session, client: Client) -> list[dict]:
    rows = db.scalars(select(ComplianceAlert).where(ComplianceAlert.client_id == client.id, ComplianceAlert.status == "open")).all()
    return [{"id": a.id, "severity": a.severity, "message": a.message} for a in rows]


# --- Recommendations ------------------------------------------------------------------------------

def make_leg(db: Session, instrument_id: str, side: str, amount: float | None, reason: str,
             quantity: float | None = None, held: dict[str, float] | None = None) -> dict:
    """An adviser's basket line. Shares and ETFs are ordered in whole shares; funds by rupee amount (or units to redeem)."""
    from . import trading

    ins = db.get(Instrument, instrument_id)
    if ins is None:
        raise HTTPException(422, "One of the investments is not in the list.")
    if side not in ("buy", "sell"):
        raise HTTPException(422, "Each trade is a buy or a sell.")
    if trading.by_shares(ins.kind):
        if quantity is not None and abs(quantity - round(quantity)) > 1e-9:
            raise HTTPException(422, f"{ins.name} trades in whole shares. Enter a whole number of shares.")
        if quantity is None and not amount:
            raise HTTPException(422, f"Enter how many shares of {ins.name} to {side}.")
        leg = trading.leg(ins, side, reason, quantity=quantity, amount=amount, held=_held(held, ins.id, side))
        if leg is None:
            raise HTTPException(422, f"That is less than one share of {ins.name} at today's price.")
        return leg
    if ins.kind == "aif":
        raise HTTPException(422, f"{ins.name} is an AIF: its units are not bought or sold through a basket.")
    if quantity is None and not amount:
        raise HTTPException(422, f"Enter the amount in rupees for {ins.name}.")
    if quantity is not None and side == "buy":
        raise HTTPException(422, f"Mutual funds are bought for an amount, not a number of units. Enter rupees for {ins.name}.")
    leg = trading.leg(ins, side, reason, quantity=quantity, amount=amount, held=_held(held, ins.id, side))
    if leg is None:
        raise HTTPException(422, "Each trade needs an amount above zero.")
    return leg


def held_units(db: Session, client_id: str) -> dict[str, float]:
    """Units the client holds of each instrument, so a sell is sized against what is really there."""
    from .portfolio import client_lots

    held: dict[str, float] = {}
    for lot in client_lots(db, client_id):
        held[lot.instrument_id] = held.get(lot.instrument_id, 0.0) + lot.quantity
    return held


def _held(held: dict[str, float] | None, instrument_id: str, side: str) -> float | None:
    # Only sells are capped, and only for an instrument the client holds: selling something not held is left for
    # the compliance check to name, rather than silently becoming a zero-unit order.
    if side != "sell" or held is None or instrument_id not in held:
        return None
    return held[instrument_id]


def estimate_impact(db: Session, client: Client, legs: list[dict]) -> dict:
    """Portfolio before and after, band checks, and estimated tax and exit costs. Every figure is an estimate."""
    from .agents.gatekeeper import (
        holdings_problems,
        post_trade_weights,
        suitability_problems,
    )

    val = valuation(db, client.id)
    profile = latest_profile(db, client.id)
    after = post_trade_weights(val, legs) if val["total_value"] else val["weights"]
    out: dict = {"before": val["weights"], "after": after, "total_value": val["total_value"], "cash": val["cash"],
                 "bands": profile.bands if profile else None, "holdings_problems": holdings_problems(db, client.id, legs)}
    if profile:
        out["drift_before"] = drift_report(val["weights"], profile.bands)["breached"]
        out["drift_after"] = drift_report(after, profile.bands)["breached"]
        out["suitability_problems"] = suitability_problems(val, legs, profile.bands)
    # Tax: sells use the oldest lots first, as the Income Tax Department's FIFO rule requires for demat holdings.
    lots = defaultdict(list)
    for lot in sorted(client_lots(db, client.id), key=lambda x: x.acquired_on):
        lots[lot.instrument_id].append(lot)
    today, tax, exit_cost = date.today(), 0.0, 0.0
    for leg in legs:
        if leg["side"] != "sell":
            continue
        remaining = leg["quantity"]
        for lot in lots.get(leg["instrument_id"], []):
            if remaining <= 0:
                break
            units = min(remaining, lot.quantity)
            ins = lot.instrument
            gain = units * (ins.last_price - lot.unit_cost)
            term = term_for(ins.tax_class, lot.acquired_on, today)
            if gain > 0:
                tax += gain * effective_rate(ins.tax_class, term, client.tax_slab_pct, client.annual_income) / 100
            if (today - lot.acquired_on).days < 365:
                exit_cost += units * ins.last_price * ins.exit_load_pct / 100
            remaining -= units
    out["estimated_tax"] = round(tax, 0)
    out["estimated_exit_loads"] = round(exit_cost, 0)
    out["estimates_note"] = ("Estimates at today's prices. Tax uses the oldest units first and includes surcharge and cess; "
                             "it does not include other income or gains elsewhere. Exit loads assume a one-year load period.")
    return out


def content_hash(p: Proposal) -> str:
    return hashlib.sha256(canonical([p.legs, p.summary, p.rationale, p.risks, p.assumptions, p.client_note]).encode()).hexdigest()


def publish(db: Session, proposal: Proposal, adviser: User, note_required: bool = False) -> RecommendationVersion:
    """Send the reviewed draft to the client. Never trades.

    note_required: the adviser must have the note in plain words in front of them before it goes out, written by them or
    drafted by the agent and read, so no model-written text reaches a client unseen. Older API callers that approve a
    system proposal still get the filtered draft written for them."""
    from .agents import client_comms

    if proposal.status != DRAFT:
        raise HTTPException(409, f"Only a draft can be published; this one is {proposal.status}.")
    if not proposal.legs:
        raise HTTPException(422, "Add at least one trade before publishing.")
    if len(proposal.rationale.strip()) < 20:
        raise HTTPException(422, "Write a rationale of at least 20 characters: why this is right for the client.")
    if note_required and not proposal.client_note.strip():
        raise HTTPException(422, "Add the note in plain words before publishing. Write it yourself, or have it drafted and read it.")
    client = db.get(Client, proposal.client_id)
    # Giving the advice is itself what the segregation rule forbids, so it is stopped here and not only at execution.
    from .agents.gatekeeper import segregation_issue

    if issue := segregation_issue(db.get(Firm, client.firm_id), client.family):
        raise HTTPException(422, f"This advice cannot be published. {issue}")
    if not proposal.client_note:
        client_comms.explain(db, proposal)
    impact = estimate_impact(db, client, proposal.legs)
    proposal.analysis = {**(proposal.analysis or {}), "impact": impact}
    proposal.version += 1
    proposal.status, proposal.adviser_approved_by, proposal.published_at = "adviser_approved", adviser.id, utcnow()
    proposal.client_response = ""
    version = RecommendationVersion(firm_id=proposal.firm_id, proposal_id=proposal.id, version=proposal.version, legs=proposal.legs,
                                    summary=proposal.summary, rationale=proposal.rationale, risks=proposal.risks,
                                    assumptions=proposal.assumptions, client_note=proposal.client_note, impact=impact,
                                    content_sha256=content_hash(proposal), published_by=adviser.id, published_by_name=adviser.name)
    db.add(version)
    db.flush()
    ledger.append(db, proposal.firm_id, f"user:{adviser.id}", "recommendation.published", subject=proposal.id,
                  payload={"client": proposal.client_id, "version": proposal.version, "sha256": version.content_sha256})
    push.notify_client(db, proposal.client_id, "New advice from your adviser", "Open Advisly to read it and respond.",
                       {"screen": "advice", "proposal_id": proposal.id})
    return version


def revise(db: Session, proposal: Proposal, adviser: User) -> None:
    """Take a published recommendation back to draft before the client has answered it."""
    if proposal.status != "adviser_approved":
        raise HTTPException(409, "Only a recommendation waiting for the client can be revised.")
    proposal.status, proposal.adviser_approved_by = DRAFT, None
    ledger.append(db, proposal.firm_id, f"user:{adviser.id}", "recommendation.withdrawn_for_revision", subject=proposal.id,
                  payload={"version": proposal.version})
    push.notify_client(db, proposal.client_id, "Your adviser is updating a recommendation", "Open Advisly for details.", {"screen": "advice"})


def versions(db: Session, proposal: Proposal) -> list[RecommendationVersion]:
    return list(db.scalars(select(RecommendationVersion).where(RecommendationVersion.proposal_id == proposal.id)
                           .order_by(RecommendationVersion.version.desc())))


def add_message(db: Session, proposal: Proposal, author: User, body: str) -> RecommendationMessage:
    body = body.strip()
    if not 2 <= len(body) <= 2000:
        raise HTTPException(422, "Write a message between 2 and 2,000 characters.")
    msg = RecommendationMessage(firm_id=proposal.firm_id, proposal_id=proposal.id, author_id=author.id,
                                author_role=author.role, author_name=author.name, body=body)
    db.add(msg)
    if author.role == "client":
        proposal.client_response = "question"
        push.notify_adviser(db, proposal.client_id, "A client asked a question", "Open Advisly to reply.",
                            {"screen": "recommendation", "proposal_id": proposal.id})
    else:
        push.notify_client(db, proposal.client_id, "Your adviser replied", "Open Advisly to read it.",
                           {"screen": "advice", "proposal_id": proposal.id})
    db.flush()
    ledger.append(db, proposal.firm_id, f"user:{author.id}", "recommendation.message", subject=proposal.id,
                  payload={"message": msg.id, "role": author.role, "sha256": hashlib.sha256(body.encode()).hexdigest()})
    return msg


def adviser_proposals_filter(adviser_id: str):
    """Proposals for clients this adviser currently serves."""
    return Proposal.client_id.in_(select(AdvisoryAssignment.client_id).where(AdvisoryAssignment.adviser_id == adviser_id,
                                                                            AdvisoryAssignment.status == "active"))


def history_for_client(db: Session, client_id: str) -> list[AdvisoryAssignment]:
    return list(db.scalars(select(AdvisoryAssignment).where(AdvisoryAssignment.client_id == client_id)
                           .order_by(AdvisoryAssignment.requested_at.desc())))


def visible_to_client(stmt):
    """Everything published to the client, including advice later superseded or from a former adviser. Never drafts."""
    return stmt.where(or_(Proposal.status.not_in((DRAFT, "superseded")), Proposal.version > 0))
