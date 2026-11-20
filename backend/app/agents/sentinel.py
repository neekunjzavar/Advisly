"""Compliance Sentinel: a recurring sweep for obligations that are due or broken."""
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import (
    Agreement,
    Client,
    ComplianceAlert,
    Family,
    Grievance,
    KycRecord,
    utcnow,
)
from ..portfolio import latest_profile
from .base import RunContext, run_agent

REVIEW_WARNING_DAYS = 30
GRIEVANCE_WARNING_DAYS = 5


def _raise(ctx: RunContext, client_id: str | None, code: str, severity: str, message: str) -> bool:
    db = ctx.db
    exists = db.scalar(select(ComplianceAlert).where(
        ComplianceAlert.firm_id == ctx.firm_id, ComplianceAlert.client_id == client_id,
        ComplianceAlert.code == code, ComplianceAlert.status == "open"))
    if exists is not None:
        return False
    db.add(ComplianceAlert(firm_id=ctx.firm_id, client_id=client_id, code=code, severity=severity, message=message))
    db.flush()
    ctx.audit("alert.raised", client_id or "", code=code, severity=severity, message=message)
    return True


def sweep(db: Session, firm_id: str, trigger: str = "manual") -> dict:
    today = date.today()
    with run_agent(db, firm_id, "sentinel", trigger) as ctx:
        raised = 0
        clients = db.scalars(select(Client).where(Client.firm_id == firm_id, Client.status == "active")).all()
        for client in clients:
            profile = latest_profile(db, client.id)
            if profile is None:
                raised += _raise(ctx, client.id, "RISK_MISSING", "high", f"{client.name} is active without a signed risk profile.")
            elif profile.review_due and profile.review_due < today:
                raised += _raise(ctx, client.id, "RISK_OVERDUE", "high", f"{client.name}'s risk profile review is overdue.")
            elif profile.review_due and profile.review_due <= today + timedelta(days=REVIEW_WARNING_DAYS):
                raised += _raise(ctx, client.id, "RISK_DUE_SOON", "medium",
                                 f"{client.name}'s risk profile review is due on {profile.review_due}.")

            agreement = db.scalar(select(Agreement).where(Agreement.client_id == client.id, Agreement.status == "signed"))
            if agreement is None:
                raised += _raise(ctx, client.id, "AGREEMENT_MISSING", "high", f"{client.name} has no signed agreement.")
            elif not agreement.ai_disclosure:
                raised += _raise(ctx, client.id, "AI_DISCLOSURE_MISSING", "high",
                                 f"{client.name}'s agreement has no AI disclosure.")

            kyc = db.scalar(select(KycRecord).where(KycRecord.client_id == client.id, KycRecord.status == "verified"))
            if kyc is None:
                raised += _raise(ctx, client.id, "KYC_MISSING", "high", f"{client.name} has no verified KYC.")

            family = db.get(Family, client.family_id)
            if family.distribution_relationship:
                raised += _raise(ctx, client.id, "SEGREGATION_BREACH", "high",
                                 f"The {family.name} family has a distribution relationship and an active advisory client.")

        grievances = db.scalars(select(Grievance).where(Grievance.firm_id == firm_id,
                                                        Grievance.status.in_(("open", "atr_drafted")))).all()
        for g in grievances:
            if g.due_on < today:
                raised += _raise(ctx, g.id, "ATR_OVERDUE", "high", f"ATR for {g.scores_ref} was due on {g.due_on}.")
            elif g.due_on <= today + timedelta(days=GRIEVANCE_WARNING_DAYS):
                raised += _raise(ctx, g.id, "ATR_DUE_SOON", "medium", f"ATR for {g.scores_ref} is due on {g.due_on}.")

        ctx.step("swept", f"{len(clients)} clients, {len(grievances)} open grievances, {raised} new alerts")
        ctx.output = {"clients": len(clients), "new_alerts": raised, "at": utcnow().isoformat(timespec="seconds")}
        return ctx.output
