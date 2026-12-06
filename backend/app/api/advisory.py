"""Adviser and client endpoints for assignment, the adviser workspace, recommendations and saved drafts."""
import json
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import advisory, ledger
from ..db import get_db
from ..models import (
    AdvisoryAssignment,
    Agreement,
    Client,
    Draft,
    Firm,
    Instrument,
    Proposal,
    RecommendationMessage,
    User,
    utcnow,
)
from ..portfolio import drift_report, latest_profile, valuation
from ..security import Principal, get_client_scoped, get_principal, require_roles
from ..workflows import onboarding
from .core import agreement_payload, profile_payload, proposal_summary, workflow_payload
from .holdings import _finances_payload, _lots_payload

router = APIRouter()
adviser_only = require_roles("adviser")
STALE_REQUEST = timedelta(days=3)  # a client waiting longer than this is flagged to the adviser


def _me(p: Principal) -> User:
    if p.user is None:
        raise HTTPException(403, "Sign in as a person to do this.")
    return p.user


# --- Client: choosing an adviser ------------------------------------------------------------------

@router.get("/advisers", tags=["Advisory"], summary="The firm's advisers, with how many clients each serves now")
def advisers(p: Principal = Depends(require_roles("client")), db: Session = Depends(get_db)):
    return advisory.directory(db, _me(p))


class RequestBody(BaseModel):
    message: str = Field(default="", max_length=600, description="A short note the adviser sees with the request")


@router.post("/advisers/{adviser_id}/request", tags=["Advisory"], status_code=201, summary="Ask this adviser to be your adviser")
def request_adviser(adviser_id: str, body: RequestBody, p: Principal = Depends(require_roles("client")),
                    db: Session = Depends(get_db)):
    adviser = db.get(User, adviser_id)
    if adviser is None or adviser.firm_id != p.firm_id or adviser.role != "adviser":
        raise HTTPException(404, "Adviser not found.")
    row = advisory.request_adviser(db, _me(p), adviser, body.message)
    db.commit()
    return advisory.assignment_payload(row, db, for_client=True)


@router.post("/assignments/{assignment_id}/cancel", tags=["Advisory"], summary="Cancel a request the adviser has not answered")
def cancel(assignment_id: str, p: Principal = Depends(require_roles("client")), db: Session = Depends(get_db)):
    row = advisory._get(db, assignment_id, p.firm_id)
    advisory.cancel(db, row, _me(p))
    db.commit()
    return advisory.assignment_payload(row, db, for_client=True)


@router.get("/me/advisor", tags=["Advisory"], summary="Your adviser, the request you are waiting on, and past advisers")
def my_advisor(p: Principal = Depends(require_roles("client")), db: Session = Depends(get_db)):
    rows = advisory.history_for_client(db, p.client_id)
    active = next((r for r in rows if r.status == "active"), None)
    return {"active": advisory.assignment_payload(active, db, for_client=True) if active else None,
            "requests": [advisory.assignment_payload(r, db, for_client=True) for r in rows if r.status == "requested"],
            "declined": [advisory.assignment_payload(r, db, for_client=True) for r in rows if r.status == "declined"][:3],
            "history": [advisory.assignment_payload(r, db, for_client=True) for r in rows if r.status in ("ended",)],
            # False until the client first asks an adviser, so the apps can show the adviser step right after set-up.
            "ever_asked": bool(rows),
            "will_see": advisory.SHARED_WITH_ADVISER}


# --- Adviser: answering clients who asked ---------------------------------------------------------

@router.get("/advisor/requests", tags=["Advisory"], summary="Clients who asked you to be their adviser, newest first")
def my_requests(p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    rows = db.scalars(select(AdvisoryAssignment).where(AdvisoryAssignment.adviser_id == _me(p).id)
                      .order_by(AdvisoryAssignment.requested_at.desc())).all()
    return [advisory.assignment_payload(r, db) for r in rows]


@router.post("/assignments/{assignment_id}/accept", tags=["Advisory"], summary="Take on a client who asked you")
def accept(assignment_id: str, p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    row = advisory._get(db, assignment_id, p.firm_id)
    advisory.accept(db, row, _me(p))
    db.commit()
    return advisory.assignment_payload(row, db)


class DeclineBody(BaseModel):
    reason: str = Field(default="", max_length=500, description="Shown to the client")


@router.post("/assignments/{assignment_id}/decline", tags=["Advisory"], summary="Decline a client's request")
def decline(assignment_id: str, body: DeclineBody | None = None, p: Principal = Depends(adviser_only),
            db: Session = Depends(get_db)):
    row = advisory._get(db, assignment_id, p.firm_id)
    advisory.decline(db, row, _me(p), body.reason if body else "")
    db.commit()
    return advisory.assignment_payload(row, db)


class EndBody(BaseModel):
    reason: str = Field(min_length=3, max_length=500)


@router.post("/assignments/{assignment_id}/end", tags=["Advisory"], summary="End an adviser relationship")
def end(assignment_id: str, body: EndBody, p: Principal = Depends(require_roles("client", "adviser", "admin")),
        db: Session = Depends(get_db)):
    row = advisory._get(db, assignment_id, p.firm_id)
    advisory.end(db, row, _me(p), body.reason)
    db.commit()
    return advisory.assignment_payload(row, db, for_client=p.role == "client")


@router.get("/clients/{client_id}/assignments", tags=["Advisory"], summary="Who has advised this client, and when")
def client_assignments(client_id: str, p: Principal = Depends(require_roles("admin", "compliance", "client")),
                       db: Session = Depends(get_db)):
    client = get_client_scoped(client_id, db, p)
    return [advisory.assignment_payload(r, db, for_client=p.role == "client") for r in advisory.history_for_client(db, client.id)]


# --- Adviser: my clients, the dashboard and one client's workspace --------------------------------

def _attention(db: Session, client: Client) -> list[str]:
    """Why this client needs the adviser now, most pressing first."""
    reasons = []
    val = valuation(db, client.id)
    profile = latest_profile(db, client.id)
    if profile and val["total_value"] and drift_report(val["weights"], profile.bands)["breached"]:
        reasons.append("Allocation is outside the risk bands")
    questions = db.scalar(select(func.count()).select_from(Proposal).where(Proposal.client_id == client.id,
                                                                          Proposal.status == "adviser_approved",
                                                                          Proposal.client_response == "question"))
    if questions:
        reasons.append("Asked a question about a recommendation")
    missing = [x["label"] for x in advisory.prerequisites(db, client) if not x["met"]]
    if missing:
        reasons.append(f"Missing: {missing[0].lower()}" + (f" and {len(missing) - 1} more" if len(missing) > 1 else ""))
    if advisory.client_alerts(db, client):
        reasons.append("Open compliance alert")
    return reasons


def _client_card(db: Session, client: Client) -> dict:
    val = valuation(db, client.id)
    profile = latest_profile(db, client.id)
    return {"id": client.id, "name": client.name, "category": client.category, "status": client.status,
            "stage": advisory.stage_of(db, client), "value": round(val["total_value"], 2),
            "risk_category": profile.category if profile else None, "attention": _attention(db, client)}


@router.get("/advisor/clients", tags=["Advisory"], summary="My clients")
def my_clients(p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    ids = advisory.assigned_client_ids(db, _me(p).id)
    rows = db.scalars(select(Client).where(Client.id.in_(ids)).order_by(Client.name)).all()
    return [_client_card(db, c) for c in rows]


def _proposal_rows(db: Session, adviser_id: str, *where) -> list[Proposal]:
    q = select(Proposal).where(advisory.adviser_proposals_filter(adviser_id), *where).order_by(Proposal.created_at.desc())
    return list(db.scalars(q.limit(100)))


@router.get("/advisor/dashboard", tags=["Advisory"], summary="Your clients, requests and recommendations at a glance")
def adviser_dashboard(p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    me = _me(p)
    ids = advisory.assigned_client_ids(db, me.id)
    clients = [_client_card(db, c) for c in db.scalars(select(Client).where(Client.id.in_(ids)).order_by(Client.name))]
    pending = db.scalars(select(AdvisoryAssignment).where(AdvisoryAssignment.adviser_id == me.id,
                                                          AdvisoryAssignment.status == "requested")
                         .order_by(AdvisoryAssignment.requested_at.desc())).all()
    awaiting = _proposal_rows(db, me.id, Proposal.status == "adviser_approved")
    drafts = _proposal_rows(db, me.id, Proposal.status == "proposed")
    return {
        "adviser": {"id": me.id, "name": me.name, "firm": db.get(Firm, me.firm_id).name},
        "counts": {"clients": len(clients), "pending_requests": len(pending),
                   "needs_attention": sum(1 for c in clients if c["attention"]),
                   "awaiting_response": len(awaiting), "drafts": len(drafts)},
        "clients": clients,
        "needs_attention": [c for c in clients if c["attention"]],
        "pending_requests": [{**advisory.assignment_payload(r, db), "stale": utcnow() - r.requested_at > STALE_REQUEST} for r in pending],
        "awaiting_response": [proposal_summary(x) for x in awaiting],
        "drafts": [proposal_summary(x) for x in drafts],
    }


@router.get("/advisor/badges", tags=["Advisory"],
            summary="What is waiting for you, by page: client requests, clients needing attention, open grievances")
def adviser_badges(p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    from ..models import Grievance

    me = _me(p)
    ids = advisory.assigned_client_ids(db, me.id)
    clients = db.scalars(select(Client).where(Client.id.in_(ids))).all() if ids else []
    requests = db.scalar(select(func.count()).select_from(AdvisoryAssignment).where(
        AdvisoryAssignment.adviser_id == me.id, AdvisoryAssignment.status == "requested")) or 0
    grievances = db.scalar(select(func.count()).select_from(Grievance).where(
        Grievance.client_id.in_(ids), Grievance.status.in_(("open", "atr_drafted")))) or 0 if ids else 0
    return {"requests": requests, "attention": sum(1 for c in clients if _attention(db, c)), "grievances": grievances}


@router.get("/advisor/clients/{client_id}/workspace", tags=["Advisory"], summary="Everything you need to advise one client")
def workspace(client_id: str, p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    from ..models import KycRecord

    c = get_client_scoped(client_id, db, p)
    val = valuation(db, c.id)
    signed = latest_profile(db, c.id)
    latest_any = latest_profile(db, c.id, signed_only=False)
    kyc = db.scalar(select(KycRecord).where(KycRecord.client_id == c.id).order_by(KycRecord.created_at.desc()).limit(1))
    agreement = db.scalar(select(Agreement).where(Agreement.client_id == c.id).order_by(Agreement.created_at.desc()).limit(1))
    proposals = db.scalars(select(Proposal).where(Proposal.client_id == c.id, Proposal.status != "superseded")
                           .order_by(Proposal.created_at.desc())).all()
    agreement_out = agreement_payload(agreement)
    if agreement_out:
        agreement_out.pop("body", None)  # the full text is on the agreement page; the workspace needs the status
    return {
        "client": {"id": c.id, "name": c.name, "category": c.category, "status": c.status, "stage": advisory.stage_of(db, c),
                   "family": c.family.name, "tax_slab_pct": c.tax_slab_pct},
        "assignment": advisory.assignment_payload(advisory.active_assignment(db, c.id), db),
        "onboarding": workflow_payload(onboarding.get_run(db, c.id)),
        "kyc": advisory.kyc_summary(kyc),
        "risk_profile": profile_payload(latest_any),
        "risk_profile_signed": signed is not None,
        "agreement": agreement_out,
        "finances": _finances_payload(db, c),
        "holdings": _lots_payload(db, c),
        "valuation": val,
        "drift": drift_report(val["weights"], signed.bands) if signed else None,
        "prerequisites": advisory.prerequisites(db, c),
        "attention": _attention(db, c),
        "alerts": advisory.client_alerts(db, c),
        "recommendations": [proposal_summary(x) for x in proposals],
    }


# --- Portfolio check: the adviser reviews the analysis before anything is drafted -------------------

def _check_row(client: Client, found: dict) -> dict:
    return {"client": {"id": client.id, "name": client.name}, **found}


@router.post("/advisor/rebalance/scan", tags=["Advisory"],
             summary="Check your clients' portfolios against their bands. Reads only: nothing is drafted or sent")
def rebalance_scan(p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    from ..agents import rebalancer
    from ..agents.base import run_agent

    me = _me(p)
    ids = advisory.assigned_client_ids(db, me.id)
    clients = db.scalars(select(Client).where(Client.id.in_(ids)).order_by(Client.name)).all()
    order = {"suggestion": 0, "no_trades": 1, "open_proposal": 2, "in_band": 3, "no_profile": 4, "no_holdings": 5}
    with run_agent(db, p.firm_id, "rebalancer", "adviser_check") as ctx:
        rows = []
        for c in clients:
            found = rebalancer.assess(db, c)
            ctx.step(found["outcome"], f"{c.name}: {found['note']}")
            rows.append(_check_row(c, found))
        ctx.output = {"clients_checked": len(rows), "suggestions": sum(1 for r in rows if r["outcome"] == "suggestion"),
                      "drafted": 0, "note": "Analysis only; the adviser decides what to draft"}
    ledger.append(db, p.firm_id, p.actor, "rebalance.checked", subject=me.id,
                  payload={"clients": len(rows), "suggestions": ctx.output["suggestions"]})
    db.commit()
    rows.sort(key=lambda r: (order.get(r["outcome"], 9), r["client"]["name"]))
    return {"checked_at": utcnow().isoformat() + "Z", "prices": market_label(), "results": rows}


@router.post("/advisor/clients/{client_id}/rebalance/accept", tags=["Advisory"], status_code=201,
             summary="Accept the analysis: create a private draft you then explain and publish")
def rebalance_accept(client_id: str, p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    from ..agents import rebalancer
    from ..agents.base import run_agent

    c = get_client_scoped(client_id, db, p)
    # Worked out again on the server at this moment, so the draft never uses stale or tampered figures.
    found = rebalancer.assess(db, c)
    if found["outcome"] == "open_proposal":
        raise HTTPException(409, "A rebalance for this client is already open. Open it from Recommendations.")
    if found["outcome"] != "suggestion":
        raise HTTPException(409, f"There is nothing to draft now. {found['note']}")
    with run_agent(db, p.firm_id, "rebalancer", "adviser_accept", c.id) as ctx:
        x = rebalancer.draft_from(ctx, c, found, created_by=_me(p).id)
        ctx.output = {"proposal": x.id}
    ledger.append(db, p.firm_id, p.actor, "rebalance.analysis_accepted", subject=c.id, payload={"proposal": x.id})
    db.commit()
    return _full(db, x, p)


class DismissBody(BaseModel):
    reason: str = Field(default="", max_length=300)


@router.post("/advisor/clients/{client_id}/rebalance/dismiss", tags=["Advisory"],
             summary="Record that you reviewed the analysis and chose not to act on it")
def rebalance_dismiss(client_id: str, body: DismissBody, p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    c = get_client_scoped(client_id, db, p)
    ledger.append(db, p.firm_id, p.actor, "rebalance.analysis_dismissed", subject=c.id, payload={"reason": body.reason.strip()})
    db.commit()
    return {"dismissed": True}


# --- Tax-loss check: same rule, the adviser reviews the scan before anything is drafted -----------

@router.post("/advisor/tax/scan", tags=["Advisory"],
             summary="Scan your clients' holdings for losses worth booking. Reads only: nothing is drafted or sent")
def tax_scan_mine(p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    from ..agents import tax_harvester
    from ..agents.base import run_agent

    me = _me(p)
    ids = advisory.assigned_client_ids(db, me.id)
    clients = db.scalars(select(Client).where(Client.id.in_(ids)).order_by(Client.name)).all()
    order = {"suggestion": 0, "no_saving": 1, "open_proposal": 2, "no_losses": 3, "no_profile": 4, "no_holdings": 5}
    with run_agent(db, p.firm_id, "tax_harvester", "adviser_check") as ctx:
        rows = []
        for c in clients:
            found = tax_harvester.assess(db, c)
            ctx.step(found["outcome"], f"{c.name}: {found['note']}")
            rows.append(_check_row(c, found))
        ctx.output = {"clients_checked": len(rows), "suggestions": sum(1 for r in rows if r["outcome"] == "suggestion"),
                      "drafted": 0, "note": "Analysis only; the adviser decides what to draft"}
    ledger.append(db, p.firm_id, p.actor, "tax_harvest.checked", subject=me.id,
                  payload={"clients": len(rows), "suggestions": ctx.output["suggestions"]})
    db.commit()
    rows.sort(key=lambda r: (order.get(r["outcome"], 9), r["client"]["name"]))
    return {"checked_at": utcnow().isoformat() + "Z", "prices": market_label(),
            "thresholds": {"min_loss": tax_harvester.MIN_LOSS, "min_net_saving": tax_harvester.MIN_NET_SAVING},
            "results": rows}


@router.post("/advisor/clients/{client_id}/tax/accept", tags=["Advisory"], status_code=201,
             summary="Accept the tax-loss scan: create a private draft you then explain and publish")
def tax_accept(client_id: str, p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    from ..agents import tax_harvester
    from ..agents.base import run_agent

    c = get_client_scoped(client_id, db, p)
    # Worked out again on the server at this moment, so the draft never uses stale or tampered figures.
    found = tax_harvester.assess(db, c)
    if found["outcome"] == "open_proposal":
        raise HTTPException(409, "A tax-loss harvest for this client is already open. Open it from Recommendations.")
    if found["outcome"] != "suggestion":
        raise HTTPException(409, f"There is nothing to draft now. {found['note']}")
    with run_agent(db, p.firm_id, "tax_harvester", "adviser_accept", c.id) as ctx:
        x = tax_harvester.propose(ctx, c, found, created_by=_me(p).id)
        ctx.output = {"proposal": x.id}
    ledger.append(db, p.firm_id, p.actor, "tax_harvest.analysis_accepted", subject=c.id, payload={"proposal": x.id})
    db.commit()
    return _full(db, x, p)


@router.post("/advisor/clients/{client_id}/tax/dismiss", tags=["Advisory"],
             summary="Record that you reviewed the tax-loss scan and chose not to act on it")
def tax_dismiss(client_id: str, body: DismissBody, p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    c = get_client_scoped(client_id, db, p)
    ledger.append(db, p.firm_id, p.actor, "tax_harvest.analysis_dismissed", subject=c.id, payload={"reason": body.reason.strip()})
    db.commit()
    return {"dismissed": True}


# --- Fees, audit trail and grievances, for the adviser's own clients ------------------------------

def _mine(db: Session, p: Principal) -> list[Client]:
    ids = advisory.assigned_client_ids(db, _me(p).id)
    return list(db.scalars(select(Client).where(Client.id.in_(ids)).order_by(Client.name))) if ids else []


@router.get("/advisor/fees", tags=["Advisory"], summary="Fee limits and invoices for your clients' families")
def my_fees(p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    from datetime import date

    from ..agents import fee_billing
    from ..compliance.fees import family_annual_cap, rupees, to_paise
    from ..compliance.rulepack import get_pack, indian_fy
    from ..models import Family, Firm, Invoice
    from ..portfolio import family_aua
    from .core import invoice_payload

    clients = _mine(db, p)
    pack = get_pack(db.get(Firm, p.firm_id).rule_pack)
    fy = indian_fy(date.today())
    families = []
    for family_id in dict.fromkeys(c.family_id for c in clients):
        family = db.get(Family, family_id)
        members = [m for m in family.members if m.status == "active"]
        mine = [c for c in clients if c.family_id == family_id]
        agreement = db.scalar(select(Agreement).where(Agreement.client_id.in_([c.id for c in mine]), Agreement.status == "signed"))
        mode = agreement.fee_mode if agreement else "flat"
        applies = all(m.category in pack.fee_cap_categories for m in members or mine)
        cap = family_annual_cap(pack, mode, to_paise(family_aua(db, family_id))) if applies else None
        billed = fee_billing.family_billed(db, family_id, fy)
        families.append({
            "family": family.name, "clients": [c.name for c in mine], "members": len(members), "mode": mode,
            "fee_value": agreement.fee_value if agreement else None, "agreement_signed": agreement is not None,
            "cap": rupees(cap) if cap is not None else None, "billed": rupees(billed),
            # A percentage limit on a family with no assets is zero: nothing can be billed, and nothing has been.
            "used_pct": (round(billed / cap * 100, 1) if cap else (100.0 if billed else 0.0)) if cap is not None else None,
            "cap_applies": applies,
        })
    invoices = db.scalars(select(Invoice).where(Invoice.client_id.in_([c.id for c in clients]))
                          .order_by(Invoice.created_at.desc()).limit(100)).all() if clients else []
    return {"financial_year": fy, "period": fee_billing.quarter_label(date.today()), "pack": pack.id,
            "limits": {"flat_cap_rupees": pack.fee_flat_cap_rupees, "aua_cap_pct": float(pack.fee_aua_cap_pct),
                       "gst_pct": float(pack.gst_pct), "applies_to": list(pack.fee_cap_categories),
                       "source": pack.citations.get("fee_caps", "")},
            "collections": "Sandbox payment reference only. No money is collected and no invoice is marked paid.",
            "families": families, "invoices": [invoice_payload(i) for i in invoices]}


@router.post("/advisor/fees/run", tags=["Advisory"],
             summary="Raise this quarter's invoices for your clients. Each is checked against the family limit")
def my_fees_run(p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    from ..agents import fee_billing

    ids = [c.id for c in _mine(db, p)]
    result = fee_billing.run_billing(db, p.firm_id, trigger="adviser", client_ids=ids)
    ledger.append(db, p.firm_id, p.actor, "fees.billing_run", subject=_me(p).id, payload=result)
    db.commit()
    return result


def _audit_scope(db: Session, client_ids: list[str]):
    """Ledger entries about these clients: the client, their proposals and complaints, and agent runs on any of them."""
    from sqlalchemy import or_

    from ..models import AgentRun, AuditEvent, Grievance

    proposals = select(Proposal.id).where(Proposal.client_id.in_(client_ids))
    complaints = select(Grievance.id).where(Grievance.client_id.in_(client_ids))
    runs = select(AgentRun.id).where(or_(AgentRun.subject_id.in_(client_ids), AgentRun.subject_id.in_(proposals),
                                         AgentRun.subject_id.in_(complaints)))
    return or_(AuditEvent.subject.in_(client_ids), AuditEvent.subject.in_(proposals), AuditEvent.subject.in_(complaints),
               AuditEvent.subject.in_(runs))


def _audit_where(db: Session, p: Principal, client_id: str | None):
    from sqlalchemy import or_

    from ..models import AuditEvent

    if client_id:
        ids = [get_client_scoped(client_id, db, p).id]
        scope = _audit_scope(db, ids)
    else:
        ids = [c.id for c in _mine(db, p)]
        # Without a client chosen, the adviser's own actions are included too (checks run, dismissals, sign-ins).
        scope = or_(_audit_scope(db, ids), AuditEvent.actor == p.actor) if ids else AuditEvent.actor == p.actor
    return [AuditEvent.firm_id == p.firm_id, scope]


@router.get("/advisor/audit/events", tags=["Advisory"], summary="The audit ledger for your clients, newest first")
def my_audit_events(client_id: str | None = None, action: str | None = None, before_seq: int | None = None, limit: int = 60,
                    p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    from ..models import AuditEvent
    from .platform import event_payload

    where = _audit_where(db, p, client_id)
    if action:
        where.append(AuditEvent.action.like(f"{action}%"))
    total = db.scalar(select(func.count()).select_from(AuditEvent).where(*where))
    q = select(AuditEvent).where(*where)
    if before_seq:
        q = q.where(AuditEvent.seq < before_seq)
    rows = db.scalars(q.order_by(AuditEvent.seq.desc()).limit(max(1, min(limit, 200)))).all()
    return {"total": total, "events": [event_payload(e) for e in rows]}


@router.post("/advisor/audit/verify", tags=["Advisory"],
             summary="Recompute the firm's whole hash chain and confirm your clients' entries sit inside it")
def my_audit_verify(client_id: str | None = None, p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    from ..models import AuditEvent

    where = _audit_where(db, p, client_id)
    result = ledger.verify_chain(db, p.firm_id)
    in_scope = db.scalar(select(func.count()).select_from(AuditEvent).where(*where)) or 0
    ledger.append(db, p.firm_id, p.actor, "audit.verified", agent="audit", subject=client_id or _me(p).id,
                  payload={"valid": result["valid"], "checked": result["checked"], "entries_in_scope": in_scope})
    db.commit()
    return {"valid": result["valid"], "checked": result["checked"], "head": result["head"],
            "broken_at_seq": result["broken_at_seq"], "reason": result["reason"],
            "checkpoints": result.get("checkpoints"), "entries_in_scope": in_scope}


@router.get("/advisor/clients/{client_id}/audit/export", tags=["Advisory"],
            summary="One client's full audit trail with the chain verification, for an inspection")
def my_audit_export(client_id: str, p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    from ..models import AuditEvent, Firm
    from .platform import event_payload

    c = get_client_scoped(client_id, db, p)
    firm = db.get(Firm, p.firm_id)
    rows = db.scalars(select(AuditEvent).where(AuditEvent.firm_id == p.firm_id, _audit_scope(db, [c.id]))
                      .order_by(AuditEvent.seq).limit(5000)).all()
    result = ledger.verify_chain(db, p.firm_id)
    return {"generated_at": utcnow().isoformat() + "Z", "generated_by": _me(p).name, "firm": firm.name,
            "registration": firm.sebi_reg_no, "client": {"id": c.id, "name": c.name},
            "chain": {"valid": result["valid"], "events_recomputed": result["checked"], "head_hash": result["head"]},
            "how_to_check": "Each entry's hash is SHA-256 over the previous entry's hash and its own fields. An entry "
                            "here is genuine if its hash and prev_hash match the firm's full chain, which was recomputed "
                            "when this file was generated.",
            "entries": len(rows), "events": [event_payload(e) for e in rows],
            "disclaimer": "Generated from a sandbox with synthetic data."}


@router.get("/advisor/grievances", tags=["Advisory"], summary="Complaints from your clients, with the alerts open on them")
def my_grievances(p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    from ..compliance.rulepack import get_pack
    from ..models import ComplianceAlert, Firm, Grievance
    from .platform import grievance_payload

    clients = _mine(db, p)
    ids = [c.id for c in clients]
    names = {c.id: c.name for c in clients}
    rows = db.scalars(select(Grievance).where(Grievance.client_id.in_(ids)).order_by(Grievance.due_on)).all() if ids else []
    alerts = db.scalars(select(ComplianceAlert).where(ComplianceAlert.client_id.in_(ids), ComplianceAlert.status == "open")
                        .order_by(ComplianceAlert.created_at.desc())).all() if ids else []
    return {"atr_days": get_pack(db.get(Firm, p.firm_id).rule_pack).grievance_atr_days,
            "feed": "Sandbox SCORES feed. Complaints are simulated and name one of your clients in turn.",
            "grievances": [{**grievance_payload(g), "client_name": names.get(g.client_id, g.complainant)} for g in rows],
            "alerts": [{"id": a.id, "code": a.code, "severity": a.severity, "message": a.message, "client_id": a.client_id,
                        "client_name": names.get(a.client_id, ""), "created_at": a.created_at.isoformat() + "Z"} for a in alerts]}


@router.post("/advisor/grievances/sync", tags=["Advisory"],
             summary="Pull new SCORES complaints about your clients, classify and route them, and draft the report")
def my_grievances_sync(p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    from ..agents import grievance

    clients = [c for c in _mine(db, p) if c.status == "active"]
    result = grievance.sync(db, p.firm_id, "adviser", clients)
    db.commit()
    return {"new": result["new"], "clients": len(clients)}


# --- Recommendations ------------------------------------------------------------------------------

def _recommendation(db: Session, proposal_id: str, p: Principal) -> Proposal:
    from .workflows import scoped_proposal

    return scoped_proposal(proposal_id, db, p)


def _full(db: Session, x: Proposal, p: Principal) -> dict:
    out = proposal_summary(x, for_client=p.role == "client")
    versions = advisory.versions(db, x)
    if p.role == "client" and x.status == "proposed" and versions:
        # The client sees the last version they were sent while the adviser revises it.
        v = versions[0]
        out.update(legs=v.legs, summary=v.summary, rationale=v.rationale, risks=v.risks, assumptions=v.assumptions,
                   client_note=v.client_note)
    out["impact"] = (versions[0].impact if versions and (p.role == "client" or x.status != "proposed")
                     else (x.analysis or {}).get("impact"))
    out["versions"] = [{"version": v.version, "published_by": v.published_by_name, "published_at": v.published_at.isoformat() + "Z",
                        "sha256": v.content_sha256} for v in versions]
    msgs = db.scalars(select(RecommendationMessage).where(RecommendationMessage.proposal_id == x.id)
                      .order_by(RecommendationMessage.created_at)).all()
    out["messages"] = [{"id": m.id, "author": m.author_name, "role": m.author_role, "body": m.body,
                        "created_at": m.created_at.isoformat() + "Z"} for m in msgs]
    adviser = db.get(User, x.adviser_approved_by) if x.adviser_approved_by else None
    out["published_by"] = adviser.name if adviser else None
    out["can_respond"] = p.role == "client" and x.status == "adviser_approved"
    return out


class LegIn(BaseModel):
    instrument_id: str = Field(max_length=32)
    side: str = Field(pattern="^(buy|sell)$")
    quantity: float | None = Field(default=None, gt=0, le=100_000_000,
                                   description="Shares and ETFs: how many shares (whole). Funds: units to redeem")
    amount: float | None = Field(default=None, gt=0, le=1_000_000_000,
                                 description="Funds: rupees to invest or redeem. Shares: used only if quantity is left out")
    reason: str = Field(default="", max_length=300)


class RecommendationIn(BaseModel):
    summary: str = Field(default="", max_length=300)
    legs: list[LegIn] | None = Field(default=None, max_length=30)
    rationale: str = Field(default="", max_length=4000)
    risks: str = Field(default="", max_length=4000)
    assumptions: str = Field(default="", max_length=4000)
    client_note: str | None = Field(default=None, max_length=4000)


@router.post("/advisor/clients/{client_id}/recommendations", tags=["Advisory"], status_code=201,
             summary="Start a recommendation of your own. It stays a private draft until you publish it")
def create_recommendation(client_id: str, body: RecommendationIn, p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    c = get_client_scoped(client_id, db, p)
    held = advisory.held_units(db, c.id)
    legs = [advisory.make_leg(db, x.instrument_id, x.side, x.amount, x.reason, x.quantity, held) for x in body.legs or []]
    x = Proposal(firm_id=c.firm_id, client_id=c.id, kind="adviser", status=advisory.DRAFT, origin="adviser",
                 created_by=_me(p).id, legs=legs, summary=body.summary.strip() or "Recommendation from your adviser",
                 rationale=body.rationale.strip(), risks=body.risks.strip(), assumptions=body.assumptions.strip(),
                 client_note=(body.client_note or "").strip(), analysis={})
    db.add(x)
    db.flush()
    ledger.append(db, c.firm_id, p.actor, "recommendation.drafted", subject=x.id, payload={"client": c.id, "legs": len(legs)})
    db.commit()
    return _full(db, x, p)


@router.patch("/recommendations/{proposal_id}", tags=["Advisory"], summary="Edit a draft recommendation")
def edit_recommendation(proposal_id: str, body: RecommendationIn, p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    x = _recommendation(db, proposal_id, p)
    if x.status != advisory.DRAFT:
        raise HTTPException(409, "Only a draft can be edited. Revise a published recommendation first.")
    if body.legs is not None:
        held = advisory.held_units(db, x.client_id)
        x.legs = [advisory.make_leg(db, leg.instrument_id, leg.side, leg.amount, leg.reason, leg.quantity, held) for leg in body.legs]
    for field in ("summary", "rationale", "risks", "assumptions"):
        setattr(x, field, getattr(body, field).strip() or (x.summary if field == "summary" else ""))
    if body.client_note is not None:
        x.client_note = body.client_note.strip()
    db.commit()
    return _full(db, x, p)


@router.get("/recommendations/{proposal_id}", tags=["Advisory"], summary="A recommendation with its versions and messages")
def get_recommendation(proposal_id: str, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    if p.api_key is not None:
        raise HTTPException(403, "Use /proposals with an API key.")
    return _full(db, _recommendation(db, proposal_id, p), p)


@router.get("/recommendations/{proposal_id}/impact", tags=["Advisory"], summary="Estimated effect of the current draft")
def impact(proposal_id: str, p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    x = _recommendation(db, proposal_id, p)
    return advisory.estimate_impact(db, x.client, x.legs)


@router.post("/recommendations/{proposal_id}/note", tags=["Advisory"],
             summary="Draft the note in plain words for the adviser to read and edit. Publishes nothing")
def draft_note(proposal_id: str, p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    from ..agents import client_comms

    x = _recommendation(db, proposal_id, p)
    if x.status != advisory.DRAFT:
        raise HTTPException(409, "Only a draft can be edited. Revise a published recommendation first.")
    if not x.legs:
        raise HTTPException(422, "Add at least one trade first: the note explains the trades.")
    client_comms.explain(db, x)
    db.commit()
    return _full(db, x, p)


@router.post("/recommendations/{proposal_id}/publish", tags=["Advisory"], summary="Send the recommendation to the client. Never trades")
def publish(proposal_id: str, p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    x = _recommendation(db, proposal_id, p)
    advisory.publish(db, x, _me(p), note_required=True)
    db.query(Draft).filter_by(user_id=_me(p).id, kind="recommendation", ref_id=x.id).delete()
    db.commit()
    return _full(db, x, p)


@router.post("/recommendations/{proposal_id}/revise", tags=["Advisory"], summary="Take a published recommendation back to draft")
def revise(proposal_id: str, p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    x = _recommendation(db, proposal_id, p)
    advisory.revise(db, x, _me(p))
    db.commit()
    return _full(db, x, p)


class MessageIn(BaseModel):
    body: str = Field(min_length=2, max_length=2000)


@router.post("/recommendations/{proposal_id}/messages", tags=["Advisory"], status_code=201, summary="Ask or answer a question")
def message(proposal_id: str, body: MessageIn, p: Principal = Depends(require_roles("client", "adviser")), db: Session = Depends(get_db)):
    x = _recommendation(db, proposal_id, p)
    if x.version == 0:
        raise HTTPException(409, "Publish the recommendation before discussing it with the client.")
    advisory.add_message(db, x, _me(p), body.body)
    db.commit()
    return _full(db, x, p)


@router.get("/advisor/recommendations", tags=["Advisory"], summary="Your recommendations: drafts, waiting, and answered")
def adviser_recommendations(state: str = "all", p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    where = {"drafts": (Proposal.status == "proposed",), "awaiting": (Proposal.status == "adviser_approved",),
             "answered": (Proposal.status.in_(("rejected", "client_confirmed", "executed", "blocked", "failed")),)}.get(state, ())
    rows = _proposal_rows(db, _me(p).id, Proposal.status != "superseded", *where)
    return [proposal_summary(x) for x in rows]


@router.get("/me/advice", tags=["Advisory"], summary="Recommendations your advisers have published to you")
def advice_inbox(p: Principal = Depends(require_roles("client")), db: Session = Depends(get_db)):
    q = advisory.visible_to_client(select(Proposal).where(Proposal.client_id == p.client_id)).order_by(Proposal.created_at.desc())
    return [_full(db, x, p) for x in db.scalars(q)]


@router.get("/instruments/search", tags=["Advisory"], summary="Find an investment to add to a recommendation")
def instrument_search(q: str = "", p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    needle = f"%{q.strip()[:60]}%"
    rows = db.scalars(select(Instrument).where((Instrument.name.ilike(needle)) | (Instrument.code.ilike(needle)))
                      .order_by(Instrument.name).limit(20)).all()
    return [{"id": i.id, "code": i.code, "name": i.name, "kind": i.kind, "asset_class": i.asset_class, "price": i.last_price}
            for i in rows]


# --- Saved drafts: resume where you left off -------------------------------------------------------

DRAFT_KINDS = ("recommendation", "client_note")
MAX_DRAFT_BYTES = 64 * 1024


class DraftIn(BaseModel):
    kind: str = Field(pattern="^(recommendation|client_note)$")
    ref_id: str = Field(min_length=1, max_length=32, description="The recommendation's id, or 'new'")
    client_id: str = Field(max_length=32)
    section: str = Field(default="", max_length=40, description="The part of the form being edited")
    payload: dict


def _draft_payload(d: Draft) -> dict:
    return {"id": d.id, "kind": d.kind, "ref_id": d.ref_id, "client_id": d.client_id, "section": d.section,
            "payload": d.payload, "updated_at": d.updated_at.isoformat() + "Z"}


@router.put("/drafts", tags=["Advisory"], summary="Save unfinished work. Private to you, for one client record")
def save_draft(body: DraftIn, p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    me = _me(p)
    client = get_client_scoped(body.client_id, db, p)
    if len(json.dumps(body.payload, default=str)) > MAX_DRAFT_BYTES:
        raise HTTPException(413, "This draft is too long to save. Shorten it, then try again.")
    if body.ref_id != "new":
        x = _recommendation(db, body.ref_id, p)
        if x.client_id != client.id:
            raise HTTPException(404, "Recommendation not found.")
    d = db.scalar(select(Draft).where(Draft.user_id == me.id, Draft.kind == body.kind, Draft.ref_id == body.ref_id))
    if d is None:
        d = Draft(user_id=me.id, kind=body.kind, ref_id=body.ref_id, client_id=client.id)
        db.add(d)
    elif d.client_id != client.id:
        raise HTTPException(409, "This draft belongs to another client record.")
    d.section, d.payload, d.updated_at = body.section, body.payload, utcnow()
    db.commit()
    return _draft_payload(d)


@router.get("/drafts", tags=["Advisory"], summary="Your saved draft for one item, if any")
def get_draft(kind: str, ref_id: str, client_id: str, p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    me = _me(p)
    client = get_client_scoped(client_id, db, p)  # access may have ended since the draft was saved
    d = db.scalar(select(Draft).where(Draft.user_id == me.id, Draft.kind == kind, Draft.ref_id == ref_id, Draft.client_id == client.id))
    return _draft_payload(d) if d else None


@router.delete("/drafts", tags=["Advisory"], summary="Discard a saved draft")
def delete_draft(kind: str, ref_id: str, p: Principal = Depends(adviser_only), db: Session = Depends(get_db)):
    db.query(Draft).filter_by(user_id=_me(p).id, kind=kind, ref_id=ref_id).delete()
    db.commit()
    return {"deleted": True}


def market_label() -> str:
    """Where the prices behind an analysis came from, in a few words."""
    from .. import prices

    return "Live NSE prices and AMFI NAVs" if prices.real_sources_configured() else "Simulated market feed"
