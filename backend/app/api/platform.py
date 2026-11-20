"""Agents, compliance, audit and developer endpoints."""
import copy
import hashlib
import secrets

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import ledger, webhooks
from ..agents import (
    copilot,
    fee_billing,
    grievance,
    orchestrator,
    rebalancer,
    research,
    sentinel,
    tax_harvester,
)
from ..agents.base import ROSTER_BY_KEY, roster_dicts
from ..compliance.fees import family_annual_cap, rupees, to_paise
from ..compliance.rulepack import get_pack, indian_fy
from ..db import get_db
from ..models import (
    AgentRun,
    Agreement,
    ApiKey,
    AuditEvent,
    CheckpointReceipt,
    ComplianceAlert,
    Family,
    Firm,
    Grievance,
    Invoice,
    Webhook,
    utcnow,
)
from ..portfolio import family_aua
from ..security import (
    ALL_SCOPES,
    Principal,
    get_client_scoped,
    require_roles,
    require_scope,
)
from .core import STAFF, invoice_payload, run_summary

router = APIRouter()
staff = require_roles(*STAFF)
# Firm-wide records. An adviser reads the same things for their own clients under /advisor/*.
compliance_read = require_scope("compliance:read", "admin", "compliance")


# --- Agents ---------------------------------------------------------------------------

@router.get("/agents", tags=["Agents"], summary="Agent roster with run statistics")
def agents(p: Principal = Depends(require_scope("agents:run")), db: Session = Depends(get_db)):
    stats = {r.agent: r for r in db.execute(
        select(AgentRun.agent, func.count().label("runs"), func.max(AgentRun.started_at).label("last"))
        .where(AgentRun.firm_id == p.firm_id).group_by(AgentRun.agent)).all()}
    return [{**a, "runs": stats[a["key"]].runs if a["key"] in stats else 0,
             "last_run": (stats[a["key"]].last.isoformat() + "Z") if a["key"] in stats else None} for a in roster_dicts()]


@router.get("/agents/runs", tags=["Agents"], summary="Recent agent runs")
def runs(agent: str | None = None, limit: int = 50, p: Principal = Depends(require_scope("agents:run")), db: Session = Depends(get_db)):
    q = select(AgentRun).where(AgentRun.firm_id == p.firm_id).order_by(AgentRun.started_at.desc()).limit(min(limit, 200))
    if agent:
        q = q.where(AgentRun.agent == agent)
    return [run_summary(r) for r in db.scalars(q).all()]


@router.get("/agents/runs/{run_id}", tags=["Agents"], summary="Full trace of one run")
def run_detail(run_id: str, p: Principal = Depends(require_scope("agents:run")), db: Session = Depends(get_db)):
    run = db.get(AgentRun, run_id)
    if run is None or run.firm_id != p.firm_id:
        raise HTTPException(404, "Run not found.")
    return {**run_summary(run), "trace": run.steps, "input_tokens": run.input_tokens, "output_tokens": run.output_tokens}


TRIGGERS = {
    "orchestrator": lambda db, firm: orchestrator.run_daily_sweep(db, firm),
    "research": lambda db, firm: research.sweep(db, firm),
    "rebalancer": lambda db, firm: {"proposals": len(rebalancer.sweep(db, firm))},
    "tax_harvester": lambda db, firm: {"proposals": tax_harvester.sweep(db, firm)["proposals_created"]},
    "fee_billing": lambda db, firm: fee_billing.run_billing(db, firm),
    "grievance": lambda db, firm: grievance.sync(db, firm),
    "sentinel": lambda db, firm: sentinel.sweep(db, firm),
}


@router.post("/agents/{agent}/run", tags=["Agents"], summary="Run an agent now")
def trigger(agent: str, p: Principal = Depends(require_scope("agents:run")), db: Session = Depends(get_db)):
    if agent not in ROSTER_BY_KEY:
        raise HTTPException(404, "Unknown agent.")
    if agent not in TRIGGERS:
        raise HTTPException(409, "This agent runs only as part of a workflow.")
    if p.role == "adviser" and p.user:
        # An adviser's run covers only the clients who accepted them; it must never act on a colleague's client.
        from ..advisory import assigned_client_ids
        from ..models import Client

        mine = list(assigned_client_ids(db, p.user.id))
        if agent == "rebalancer":
            result = {"proposals": len(rebalancer.sweep(db, p.firm_id, "adviser", mine))}
        elif agent == "tax_harvester":
            result = {"proposals": tax_harvester.sweep(db, p.firm_id, "adviser", mine)["proposals_created"]}
        elif agent == "fee_billing":
            result = fee_billing.run_billing(db, p.firm_id, trigger="adviser", client_ids=mine)
        elif agent == "grievance":
            result = grievance.sync(db, p.firm_id, "adviser", list(db.scalars(select(Client).where(Client.id.in_(mine)))))
        elif agent == "research":
            result = TRIGGERS[agent](db, p.firm_id)
        else:
            raise HTTPException(403, "This agent runs across the whole firm. Ask an administrator or the compliance officer.")
    else:
        result = TRIGGERS[agent](db, p.firm_id)
    db.commit()
    return result


class Question(BaseModel):
    question: str = Field(min_length=2, max_length=1000)


@router.post("/copilot/ask", tags=["Agents"], summary="Ask the adviser copilot")
def ask(body: Question, p: Principal = Depends(staff), db: Session = Depends(get_db)):
    from ..advisory import assigned_client_ids

    result = copilot.ask(db, p.firm_id, body.question,
                         client_ids=assigned_client_ids(db, p.user.id) if p.role == "adviser" and p.user else None)
    db.commit()
    return result


@router.get("/tax/scan/{client_id}", tags=["Agents"], summary="Tax-loss scan for one client")
def tax_scan(client_id: str, p: Principal = Depends(staff), db: Session = Depends(get_db)):
    client = get_client_scoped(client_id, db, p)
    with tax_harvester.run_agent(db, p.firm_id, "tax_harvester", "adviser", client.id) as ctx:
        scan = tax_harvester.scan_client(ctx, client)
    db.commit()
    return scan


# --- Fees -----------------------------------------------------------------------------

@router.get("/fees/families", tags=["Compliance"], summary="Fee usage against each family's limit")
def fee_monitor(p: Principal = Depends(compliance_read), db: Session = Depends(get_db)):
    from datetime import date

    firm = db.get(Firm, p.firm_id)
    pack = get_pack(firm.rule_pack)
    fy = indian_fy(date.today())
    rows = []
    for family in db.scalars(select(Family).where(Family.firm_id == p.firm_id)).all():
        members = [m for m in family.members if m.status == "active"]
        if not members:
            continue
        billed = fee_billing.family_billed(db, family.id, fy)
        agreement = db.scalar(select(Agreement).where(Agreement.client_id == members[0].id, Agreement.status == "signed"))
        mode = agreement.fee_mode if agreement else "flat"
        applies = all(m.category in pack.fee_cap_categories for m in members)
        cap = family_annual_cap(pack, mode, to_paise(family_aua(db, family.id))) if applies else None
        rows.append({"family": family.name, "members": len(members), "mode": mode, "cap": rupees(cap) if cap is not None else None,
                     "billed": rupees(billed), "used_pct": round(billed / cap * 100, 1) if cap else None, "cap_applies": applies})
    return {"financial_year": fy, "pack": pack.id, "families": rows}


@router.get("/invoices", tags=["Compliance"], summary="Invoices")
def invoices(p: Principal = Depends(compliance_read), db: Session = Depends(get_db)):
    rows = db.scalars(select(Invoice).where(Invoice.firm_id == p.firm_id).order_by(Invoice.created_at.desc()).limit(100)).all()
    return [invoice_payload(i) for i in rows]


# --- Audit ledger ---------------------------------------------------------------------

def event_payload(e: AuditEvent) -> dict:
    return {"seq": e.seq, "ts": e.ts, "actor": e.actor, "agent": e.agent, "action": e.action, "subject": e.subject,
            "payload": e.payload, "prev_hash": e.prev_hash, "hash": e.hash}


@router.get("/audit/events", tags=["Audit"], summary="Read the ledger, newest first")
def audit_events(action: str | None = None, subject: str | None = None, before_seq: int | None = None, limit: int = 50,
                 p: Principal = Depends(compliance_read), db: Session = Depends(get_db)):
    q = select(AuditEvent).where(AuditEvent.firm_id == p.firm_id)
    if action:
        q = q.where(AuditEvent.action.like(f"{action}%"))
    if subject:
        q = q.where(AuditEvent.subject == subject)
    if before_seq:
        q = q.where(AuditEvent.seq < before_seq)
    total = db.scalar(select(func.count()).select_from(AuditEvent).where(AuditEvent.firm_id == p.firm_id))
    return {"total": total, "events": [event_payload(e) for e in db.scalars(q.order_by(AuditEvent.seq.desc()).limit(min(limit, 200))).all()]}


@router.get("/audit/verify", tags=["Audit"], summary="Recompute the whole chain")
def audit_verify(p: Principal = Depends(compliance_read), db: Session = Depends(get_db)):
    return ledger.verify_chain(db, p.firm_id)


@router.post("/audit/checkpoints", tags=["Audit"], summary="Seal a Merkle checkpoint")
def audit_checkpoint(p: Principal = Depends(require_roles("admin", "compliance")), db: Session = Depends(get_db)):
    cp = ledger.checkpoint(db, p.firm_id)
    if cp is None:
        return {"created": False}
    ledger.append(db, p.firm_id, p.actor, "audit.checkpoint", agent="audit", payload={"root": cp.merkle_root, "to_seq": cp.to_seq})
    db.commit()
    return {"created": True, "from_seq": cp.from_seq, "to_seq": cp.to_seq, "merkle_root": cp.merkle_root}


@router.get("/audit/anchors", tags=["Audit"], summary="Check every checkpoint against the record held outside the database")
def audit_anchors(p: Principal = Depends(compliance_read), db: Session = Depends(get_db)):
    from .. import anchor
    from ..db import SessionLocal

    if anchor.backend() is None:
        return anchor.verify(db, p.firm_id)
    try:
        anchor.publish_pending(SessionLocal, p.firm_id)
        result = anchor.verify(db, p.firm_id)
    except Exception as exc:  # the witness or bucket is unreachable
        raise HTTPException(503, f"The outside record cannot be reached: {type(exc).__name__}.") from exc
    receipts = db.scalars(select(CheckpointReceipt).where(CheckpointReceipt.firm_id == p.firm_id)
                          .order_by(CheckpointReceipt.created_at.desc()).limit(5)).all()
    result["recent"] = [{"checkpoint_id": r.checkpoint_id, "reference": r.reference, "at": r.created_at.isoformat() + "Z",
                         "signature": r.receipt.get("signature", "")[:24]} for r in receipts]
    return result


@router.post("/audit/tamper-demo", tags=["Audit"], summary="Prove detection on an in-memory copy of the ledger")
def tamper_demo(p: Principal = Depends(compliance_read), db: Session = Depends(get_db)):
    """Alters one event in a throwaway copy. The real ledger is never touched."""
    rows = [copy.copy(ledger_row) for ledger_row in _detached_rows(db, p.firm_id)]
    if len(rows) < 3:
        return {"detected": False, "reason": "Not enough events yet."}
    target = rows[len(rows) // 2]
    original = target.payload
    target.payload = original.replace("}", ',"edited":true}', 1) if original != "{}" else '{"edited":true}'
    result = ledger.verify_rows(rows)
    return {"detected": not result["valid"], "altered_seq": target.seq, "altered_action": target.action, "verification": result,
            "note": "This ran on an in-memory copy. The ledger itself cannot be changed."}


class _Row:
    __slots__ = ("firm_id", "seq", "ts", "actor", "agent", "action", "subject", "payload", "prev_hash", "hash")

    def __init__(self, e: AuditEvent):
        for name in self.__slots__:
            setattr(self, name, getattr(e, name))


def _detached_rows(db: Session, firm_id: str) -> list[_Row]:
    return [_Row(e) for e in ledger.load_chain(db, firm_id)]


@router.get("/compliance/inspection-pack", tags=["Audit"], summary="Summary bundle for a SEBI inspection")
def inspection_pack(p: Principal = Depends(compliance_read), db: Session = Depends(get_db)):
    firm = db.get(Firm, p.firm_id)
    pack = get_pack(firm.rule_pack)

    def by_action(prefix: str) -> int:
        return db.scalar(select(func.count()).select_from(AuditEvent).where(
            AuditEvent.firm_id == p.firm_id, AuditEvent.action.like(f"{prefix}%"))) or 0

    head = db.scalar(select(AuditEvent).where(AuditEvent.firm_id == p.firm_id).order_by(AuditEvent.seq.desc()).limit(1))
    return {
        "generated_at": utcnow().isoformat() + "Z", "firm": firm.name, "registration": firm.sebi_reg_no, "rule_pack": pack.id,
        "ledger": {**ledger.verify_chain(db, p.firm_id), "head_hash": head.hash if head else None},
        "activity": {"risk_signoffs": by_action("risk.signed"), "agreements_signed": by_action("agreement.signed"),
                     "gate_passed": by_action("gate.passed"), "gate_blocked": by_action("gate.blocked"),
                     "orders_executed": by_action("orders.executed"), "invoices_issued": by_action("invoice.issued"),
                     "llm_calls_logged": by_action("llm.call"), "atr_filed": by_action("grievance.atr_filed")},
        "disclaimer": "Generated from a sandbox with synthetic data.",
    }


# --- Grievances and alerts ------------------------------------------------------------

def grievance_payload(g: Grievance) -> dict:
    return {"id": g.id, "scores_ref": g.scores_ref, "complainant": g.complainant, "client_id": g.client_id, "source": g.source,
            "text": g.text, "category": g.category,
            "severity": g.severity, "route_to": g.route_to, "status": g.status, "draft_atr": g.draft_atr,
            "received_on": str(g.received_on), "due_on": str(g.due_on), "filed_on": str(g.filed_on) if g.filed_on else None}


@router.get("/grievances", tags=["Compliance"], summary="SCORES complaints")
def grievances(p: Principal = Depends(compliance_read), db: Session = Depends(get_db)):
    rows = db.scalars(select(Grievance).where(Grievance.firm_id == p.firm_id).order_by(Grievance.due_on)).all()
    return [grievance_payload(g) for g in rows]


class Atr(BaseModel):
    text: str = Field(min_length=20, max_length=5000)


@router.post("/grievances/{grievance_id}/file-atr", tags=["Compliance"], summary="File the Action Taken Report (human only)")
def file_atr(grievance_id: str, body: Atr, p: Principal = Depends(require_roles("admin", "adviser", "compliance")), db: Session = Depends(get_db)):
    g = db.get(Grievance, grievance_id)
    if g is None or g.firm_id != p.firm_id:
        raise HTTPException(404, "Grievance not found.")
    if p.role == "adviser":
        from ..advisory import assigned_client_ids

        if g.client_id is None or g.client_id not in assigned_client_ids(db, p.user.id):
            raise HTTPException(404, "Grievance not found.")
    if g.status == "atr_filed":
        raise HTTPException(409, "An ATR has already been filed.")
    if "[" in body.text:
        raise HTTPException(422, "Complete the bracketed placeholders before filing.")
    grievance.file_atr(db, g, body.text, p.actor)
    db.commit()
    return grievance_payload(g)


@router.get("/alerts", tags=["Compliance"], summary="Open compliance alerts")
def alerts(p: Principal = Depends(compliance_read), db: Session = Depends(get_db)):
    rows = db.scalars(select(ComplianceAlert).where(ComplianceAlert.firm_id == p.firm_id, ComplianceAlert.status == "open")
                      .order_by(ComplianceAlert.created_at.desc())).all()
    return [{"id": a.id, "code": a.code, "severity": a.severity, "message": a.message, "client_id": a.client_id,
             "created_at": a.created_at.isoformat() + "Z"} for a in rows]


# --- Developer ------------------------------------------------------------------------

class NewKey(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    scopes: list[str]


@router.get("/developer/keys", tags=["Developer"], summary="List API keys")
def list_keys(p: Principal = Depends(require_roles("admin")), db: Session = Depends(get_db)):
    rows = db.scalars(select(ApiKey).where(ApiKey.firm_id == p.firm_id).order_by(ApiKey.created_at.desc())).all()
    return {"available_scopes": ALL_SCOPES, "keys": [
        {"id": k.id, "name": k.name, "prefix": k.prefix, "scopes": k.scopes, "revoked": k.revoked_at is not None,
         "last_used_at": k.last_used_at.isoformat() + "Z" if k.last_used_at else None} for k in rows]}


@router.post("/developer/keys", tags=["Developer"], status_code=201, summary="Create an API key. The secret is shown once.")
def create_key(body: NewKey, p: Principal = Depends(require_roles("admin")), db: Session = Depends(get_db)):
    unknown = set(body.scopes) - set(ALL_SCOPES)
    if unknown:
        raise HTTPException(422, f"Unknown scopes: {', '.join(sorted(unknown))}")
    raw = "mgl_" + secrets.token_urlsafe(32)
    key = ApiKey(firm_id=p.firm_id, name=body.name, prefix=raw[:12], key_hash=hashlib.sha256(raw.encode()).hexdigest(), scopes=body.scopes)
    db.add(key)
    db.flush()
    ledger.append(db, p.firm_id, p.actor, "apikey.created", subject=key.id, payload={"name": body.name, "scopes": body.scopes})
    db.commit()
    return {"id": key.id, "name": key.name, "secret": raw, "scopes": key.scopes}


@router.delete("/developer/keys/{key_id}", tags=["Developer"], summary="Revoke an API key")
def revoke_key(key_id: str, p: Principal = Depends(require_roles("admin")), db: Session = Depends(get_db)):
    key = db.get(ApiKey, key_id)
    if key is None or key.firm_id != p.firm_id:
        raise HTTPException(404, "Key not found.")
    key.revoked_at = utcnow()
    ledger.append(db, p.firm_id, p.actor, "apikey.revoked", subject=key.id)
    db.commit()
    return {"revoked": True}


class NewWebhook(BaseModel):
    url: str = Field(max_length=500)
    events: list[str]


@router.get("/developer/webhooks", tags=["Developer"], summary="List webhooks")
def list_hooks(p: Principal = Depends(require_roles("admin")), db: Session = Depends(get_db)):
    rows = db.scalars(select(Webhook).where(Webhook.firm_id == p.firm_id)).all()
    return {"available_events": webhooks.EVENTS, "webhooks": [{"id": h.id, "url": h.url, "events": h.events, "active": h.active} for h in rows]}


@router.post("/developer/webhooks", tags=["Developer"], status_code=201, summary="Subscribe a URL. The secret is shown once.")
def create_hook(body: NewWebhook, p: Principal = Depends(require_roles("admin")), db: Session = Depends(get_db)):
    unknown = set(body.events) - set(webhooks.EVENTS)
    if unknown:
        raise HTTPException(422, f"Unknown events: {', '.join(sorted(unknown))}")
    if not webhooks.is_safe_target(body.url):
        raise HTTPException(422, "Webhook URLs must be public HTTPS addresses.")
    hook = Webhook(firm_id=p.firm_id, url=body.url, events=body.events, secret=secrets.token_hex(24))
    db.add(hook)
    db.flush()
    ledger.append(db, p.firm_id, p.actor, "webhook.created", subject=hook.id, payload={"events": body.events})
    db.commit()
    return {"id": hook.id, "url": hook.url, "events": hook.events, "secret": hook.secret}
