"""Side effects the onboarding workflow asks for. They run in the worker, outside the sandbox."""
from temporalio import activity

from .. import ledger, notify
from ..db import SessionLocal
from ..models import Client, ComplianceAlert, User
from .onboarding import STEPS

LABELS = dict(STEPS)


@activity.defn(name="send_onboarding_reminder")
def send_onboarding_reminder(params: dict) -> str:
    with SessionLocal() as db:
        client = db.get(Client, params["client_id"])
        if client is None or client.status != "onboarding":
            return "skipped"
        step = LABELS.get(params["step"], params["step"])
        user = next(iter(db.query(User).filter(User.client_id == client.id).all()), None)
        notify.send_email(db, user.email if user else client.email, "Finish setting up your advisory account",
                          f"Hello {client.name},\n\nYour onboarding is waiting at: {step}. "
                          "Sign in to continue where you left off; your progress is saved.")
        ledger.append(db, client.firm_id, "agent:orchestrator", "onboarding.reminder_sent", agent="orchestrator",
                      subject=client.id, payload={"step": params["step"], "reminder": params["count"],
                                                  "engine": "temporal"})
        db.commit()
    return "sent"


@activity.defn(name="flag_onboarding_stalled")
def flag_onboarding_stalled(params: dict) -> str:
    with SessionLocal() as db:
        client = db.get(Client, params["client_id"])
        if client is None:
            return "skipped"
        exists = db.query(ComplianceAlert).filter_by(firm_id=client.firm_id, client_id=client.id,
                                                     code="ONBOARDING_STALLED", status="open").first()
        if exists is None:
            db.add(ComplianceAlert(firm_id=client.firm_id, client_id=client.id, code="ONBOARDING_STALLED",
                                   severity="medium",
                                   message=f"{client.name} has not moved past '{LABELS.get(params['step'], params['step'])}' "
                                           "after several reminders. Call the client."))
        ledger.append(db, client.firm_id, "agent:orchestrator", "onboarding.stalled", agent="orchestrator",
                      subject=client.id, payload={"step": params["step"], "engine": "temporal"})
        db.commit()
    return "flagged"


ACTIVITIES = [send_onboarding_reminder, flag_onboarding_stalled]
