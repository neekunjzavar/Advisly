"""Onboarding and the proposal lifecycle."""
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import ledger, push, webhooks
from ..agents import agreement as agreement_agent
from ..agents import ekyc, gatekeeper, memory, order_router, risk_profiler
from ..agents.agreement import FeeTermsRejected
from ..db import get_db
from ..models import Agreement, Client, Firm, Proposal, RiskProfile, RiskSession, utcnow
from ..security import (
    Principal,
    get_client_scoped,
    get_principal,
    require_roles,
    require_scope,
)
from ..workflows import auto_agreement, onboarding
from .core import (
    STAFF,
    agreement_payload,
    kyc_payload,
    profile_payload,
    proposal_summary,
    workflow_payload,
)

router = APIRouter()
MAX_UPLOAD_BYTES = 8 * 1024 * 1024
ALLOWED_IMAGES = {"image/jpeg", "image/png", "image/webp"}


def scoped_proposal(proposal_id: str, db: Session, p: Principal) -> Proposal:
    """A proposal this caller may see. Clients never see an unpublished draft; advisers see only their clients'."""
    from ..advisory import adviser_serves

    proposal = db.get(Proposal, proposal_id)
    if proposal is None or proposal.firm_id != p.firm_id or (p.role == "client" and proposal.client_id != p.client_id):
        raise HTTPException(404, "Proposal not found.")
    if p.role == "client" and proposal.version == 0 and proposal.status in ("proposed", "superseded"):
        raise HTTPException(404, "Proposal not found.")
    if p.role == "adviser" and not adviser_serves(db, p.user.id, proposal.client_id):
        raise HTTPException(403, "You are not this client's adviser.")
    return proposal


# --- Onboarding -----------------------------------------------------------------------

@router.post("/clients/{client_id}/onboarding", tags=["Onboarding"], status_code=201,
             summary="Start the durable onboarding workflow")
def start_onboarding(client_id: str, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    client = get_client_scoped(client_id, db, p)
    run = onboarding.get_run(db, client.id) or onboarding.start(db, client)
    if run.current_step == "segregation" and run.status == "running":
        issue = gatekeeper.segregation_issue(db.get(Firm, client.firm_id), client.family)
        if issue:
            onboarding.block(db, run, issue)
        else:
            onboarding.complete_step(db, run, "segregation", "No distribution relationship on record")
    db.commit()
    return workflow_payload(run)


@router.get("/clients/{client_id}/onboarding/durable", tags=["Onboarding"],
            summary="The Temporal workflow behind this client's onboarding")
def durable_state(client_id: str, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    from ..config import get_settings
    from ..workflows import durable

    client = get_client_scoped(client_id, db, p)
    s = get_settings()
    wid = durable.workflow_id(client.id)
    state = durable.bridge.describe(client.id)
    ui = f"{s.temporal_ui_url.rstrip('/')}/namespaces/{s.temporal_namespace}/workflows/{wid}" if s.temporal_ui_url else None
    return {"engine": "temporal" if state else "database", "workflow_id": wid, "state": state,
            "reminder_after_minutes": s.onboarding_reminder_minutes, "ui_url": ui if state and p.role != "client" else None}


class SampleKyc(BaseModel):
    sample: str = Field(pattern="^(clean|mismatch)$", description="Which synthetic document to use")


def _finish_kyc(db: Session, client: Client, run, record) -> dict:
    if record.status == "verified":
        onboarding.complete_step(db, run, "kyc", "All checks passed")
    db.commit()
    return kyc_payload(record)


@router.post("/clients/{client_id}/kyc/sample", tags=["Onboarding"], summary="Sandbox shortcut: run every e-KYC check on a sample document in one call")
def kyc_sample(client_id: str, body: SampleKyc, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    client = get_client_scoped(client_id, db, p)
    run = onboarding.require_step(db, client.id, "kyc")
    return _finish_kyc(db, client, run, ekyc.verify(db, client, sample=body.sample))


@router.post("/clients/{client_id}/kyc/document", tags=["Onboarding"], summary="One-shot e-KYC on an uploaded ID image, read by a vision model")
async def kyc_upload(client_id: str, file: UploadFile = File(...), p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    client = get_client_scoped(client_id, db, p)
    run = onboarding.require_step(db, client.id, "kyc")
    if file.content_type not in ALLOWED_IMAGES:
        raise HTTPException(415, "Upload a JPEG, PNG or WebP image.")
    image = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(image) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "Image is larger than 8 MB.")
    return _finish_kyc(db, client, run, ekyc.verify(db, client, image=image, media_type=file.content_type))


@router.post("/clients/{client_id}/risk/sessions", tags=["Onboarding"], status_code=201, summary="Start the risk conversation")
def risk_start(client_id: str, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    client = get_client_scoped(client_id, db, p)
    onboarding.require_step(db, client.id, "risk_profile")
    payload = risk_profiler.start_session(db, client)
    db.commit()
    return payload


class RiskReply(BaseModel):
    text: str = Field(min_length=1, max_length=1000)


@router.post("/clients/{client_id}/risk/sessions/{session_id}/reply", tags=["Onboarding"], summary="Send one turn of the conversation")
def risk_reply(client_id: str, session_id: str, body: RiskReply, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    client = get_client_scoped(client_id, db, p)
    session = db.get(RiskSession, session_id)
    if session is None or session.client_id != client.id:
        raise HTTPException(404, "Session not found.")
    payload = risk_profiler.reply(db, client, session, body.text)
    if payload["profile_id"]:
        onboarding.complete_step(db, onboarding.require_step(db, client.id, "risk_profile"), "risk_profile", "Conversation complete")
    db.commit()
    return {**payload, "profile": profile_payload(db.get(RiskProfile, payload["profile_id"])) if payload["profile_id"] else None}


@router.post("/clients/{client_id}/risk/profiles/{profile_id}/sign", tags=["Onboarding"], summary="Client signs the risk profile")
def risk_sign(client_id: str, profile_id: str, p: Principal = Depends(require_roles("client")), db: Session = Depends(get_db)):
    client = get_client_scoped(client_id, db, p)
    run = onboarding.require_step(db, client.id, "risk_signoff")
    profile = db.get(RiskProfile, profile_id)
    if profile is None or profile.client_id != client.id:
        raise HTTPException(404, "Profile not found.")
    risk_profiler.sign(db, client, profile, p.actor)
    onboarding.complete_step(db, run, "risk_signoff", profile.category)
    db.commit()
    # With a standard fee template, the agreement is drafted now instead of waiting for an adviser.
    if auto_agreement.draft_standard(db, client):
        db.commit()
    return profile_payload(profile)


@router.post("/clients/{client_id}/risk/profiles/{profile_id}/redo", tags=["Onboarding"],
             summary="Client rejects what was understood and answers again")
def risk_redo(client_id: str, profile_id: str, p: Principal = Depends(require_roles("client")), db: Session = Depends(get_db)):
    client = get_client_scoped(client_id, db, p)
    run = onboarding.require_step(db, client.id, "risk_signoff")
    profile = db.get(RiskProfile, profile_id)
    if profile is None or profile.client_id != client.id:
        raise HTTPException(404, "Profile not found.")
    ledger.append(db, p.firm_id, p.actor, "risk.redo_requested", subject=client.id, payload={"profile": profile.id})
    onboarding.reopen(db, run, "risk_profile", "Client asked to correct their answers")
    db.commit()
    return workflow_payload(run)


class AgreementTerms(BaseModel):
    fee_mode: str = Field(pattern="^(aua|flat)$")
    fee_value: float = Field(ge=0)
    advance_months: int = Field(default=3, ge=0, le=24)


@router.post("/clients/{client_id}/agreement", tags=["Onboarding"], status_code=201, summary="Draft the agreement and fee terms")
def agreement_draft(client_id: str, body: AgreementTerms, p: Principal = Depends(require_roles("admin", "adviser")), db: Session = Depends(get_db)):
    client = get_client_scoped(client_id, db, p)
    run = onboarding.require_step(db, client.id, "agreement")
    from ..portfolio import latest_profile
    profile = latest_profile(db, client.id)
    try:
        record = agreement_agent.draft(db, client, profile, mode=body.fee_mode, value=body.fee_value, advance_months=body.advance_months)
    except FeeTermsRejected as exc:
        raise HTTPException(422, {"message": "Fee terms break the regulatory limits.", "problems": exc.problems}) from exc
    summary = agreement_agent.summarise(db, client, record)
    link = agreement_agent.send_for_esign(db, client, record)
    onboarding.complete_step(db, run, "agreement", record.esign_ref)
    push.notify_client(db, client.id, "Your agreement is ready to sign",
                       "Read your advisory agreement and sign it with Aadhaar eSign.", {"screen": "onboarding"})
    db.commit()
    return {**agreement_payload(record), "summary": summary, "esign": link}


@router.post("/clients/{client_id}/agreement/esign", tags=["Onboarding"], summary="Client completes Aadhaar eSign (sandbox)")
def agreement_esign(client_id: str, p: Principal = Depends(require_roles("client")), db: Session = Depends(get_db)):
    client = get_client_scoped(client_id, db, p)
    run = onboarding.require_step(db, client.id, "esign")
    record = db.scalar(select(Agreement).where(Agreement.client_id == client.id, Agreement.status == "sent")
                       .order_by(Agreement.created_at.desc()).limit(1))
    if record is None:
        raise HTTPException(409, "No agreement is waiting for signature.")
    agreement_agent.complete_esign(db, client, record, p.actor)
    onboarding.complete_step(db, run, "esign", record.esign_ref)
    onboarding.complete_step(db, run, "activation", "Advisory services active")
    client.status = "active"
    db.commit()
    webhooks.emit(db, client.firm_id, "client.activated", {"client_id": client.id})
    return {"agreement": agreement_payload(record), "onboarding": workflow_payload(run), "client_status": client.status}


# --- Proposals ------------------------------------------------------------------------

@router.get("/proposals", tags=["Proposals"], summary="List proposals")
def list_proposals(status: str | None = None, p: Principal = Depends(require_scope("proposals:read")), db: Session = Depends(get_db)):
    from ..advisory import adviser_proposals_filter

    q = select(Proposal).where(Proposal.firm_id == p.firm_id).order_by(Proposal.created_at.desc()).limit(100)
    if p.role == "adviser":
        q = q.where(adviser_proposals_filter(p.user.id))
    if status:
        q = q.where(Proposal.status == status)
    return [proposal_summary(x) for x in db.scalars(q).all()]


@router.get("/proposals/{proposal_id}", tags=["Proposals"], summary="Proposal with its gate result and orders")
def get_proposal(proposal_id: str, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    proposal = scoped_proposal(proposal_id, db, p)
    orders = order_router.orders_for(db, proposal.id)
    return {**proposal_summary(proposal, for_client=p.role == "client"), "orders": [
        {"id": o.id, "side": o.side, "instrument": o.instrument.name, "amount": o.amount, "venue": o.venue,
         "venue_ref": o.venue_ref, "status": o.status, "latency_ms": o.latency_ms} for o in orders]}


@router.post("/proposals/{proposal_id}/preview-gate", tags=["Proposals"], summary="Run gate checks without executing")
def preview_gate(proposal_id: str, p: Principal = Depends(require_roles(*STAFF)), db: Session = Depends(get_db)):
    proposal = scoped_proposal(proposal_id, db, p)
    checks = gatekeeper.evaluate(db, proposal)
    return {"passed": all(c.passed for c in checks), "checks": [c.__dict__ for c in checks]}


@router.post("/proposals/{proposal_id}/approve", tags=["Proposals"], summary="Adviser approves a proposal")
def approve(proposal_id: str, p: Principal = Depends(require_roles("admin", "adviser")), db: Session = Depends(get_db)):
    from .. import advisory

    proposal = scoped_proposal(proposal_id, db, p)
    if proposal.status != "proposed":
        raise HTTPException(409, f"Cannot approve a proposal in status '{proposal.status}'.")
    if not proposal.rationale.strip():
        # Older callers approve without writing a rationale; the system's own analysis stands in, marked as such.
        proposal.rationale = f"System proposal reviewed and approved by {p.user.name}. {proposal.summary}"
    advisory.publish(db, proposal, p.user)
    ledger.append(db, p.firm_id, p.actor, "proposal.approved", subject=proposal.id,
                  payload={"client": proposal.client_id, "legs": proposal.legs})
    db.commit()
    webhooks.emit(db, p.firm_id, "proposal.approved", {"proposal_id": proposal.id})
    return proposal_summary(proposal)


class Reject(BaseModel):
    reason: str = Field(min_length=3, max_length=500)


@router.post("/proposals/{proposal_id}/reject", tags=["Proposals"], summary="Adviser or client declines a proposal")
def reject(proposal_id: str, body: Reject, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    if p.api_key is not None:
        raise HTTPException(403, "API keys cannot decide proposals.")
    proposal = scoped_proposal(proposal_id, db, p)
    if proposal.status not in ("proposed", "adviser_approved"):
        raise HTTPException(409, f"Cannot decline a proposal in status '{proposal.status}'.")
    if p.role == "client" and proposal.status != "adviser_approved":
        raise HTTPException(409, "This recommendation is being revised by your adviser.")
    proposal.status = "rejected"
    if p.role == "client":
        proposal.client_response = "declined"
    ledger.append(db, p.firm_id, p.actor, "proposal.rejected", subject=proposal.id, payload={"reason": body.reason})
    if p.role == "client":
        push.notify_adviser(db, proposal.client_id, "A client declined a recommendation",
                            "Open Advisly to see their reason.", {"screen": "recommendation", "proposal_id": proposal.id})
    db.commit()
    return proposal_summary(proposal)


@router.post("/proposals/{proposal_id}/confirm", tags=["Proposals"], summary="Client's single-tap confirmation, then gate and execution")
def confirm(proposal_id: str, p: Principal = Depends(require_roles("client")), db: Session = Depends(get_db)):
    from ..advisory import adviser_serves

    proposal = scoped_proposal(proposal_id, db, p)
    if proposal.status != "adviser_approved":
        raise HTTPException(409, "This proposal is not waiting for your confirmation.")
    publisher = proposal.adviser_approved_by
    if proposal.origin == "adviser" or proposal.version > 0:
        # Advice can be acted on only while the adviser who published it still serves the client.
        if not publisher or not adviser_serves(db, publisher, proposal.client_id):
            raise HTTPException(409, "The adviser who published this is no longer your adviser, so it cannot be acted on. "
                                     "You can keep it for your records.")
    proposal.client_confirmed_at = utcnow()
    proposal.client_response = "approved"
    proposal.status = "client_confirmed"
    ledger.append(db, p.firm_id, p.actor, "proposal.client_confirmed", subject=proposal.id, payload={"legs": proposal.legs})
    db.flush()
    result = order_router.execute(db, proposal)
    memory.remember(db, proposal.client_id, f"{proposal.kind.replace('_', ' ').title()} proposal {result['status']}",
                    f"{proposal.summary} Note to client: {proposal.client_note}",
                    f"Proposal confirmed by the client on {utcnow().date()}")
    push.notify_adviser(db, proposal.client_id, "A client responded to a recommendation",
                        "Open Advisly to see the result.", {"screen": "recommendation", "proposal_id": proposal.id})
    db.commit()
    event = {"executed": "proposal.executed", "blocked": "proposal.blocked"}.get(result["status"])
    if event:
        webhooks.emit(db, p.firm_id, event, {"proposal_id": proposal.id})
    return {**result, "proposal": proposal_summary(proposal)}
