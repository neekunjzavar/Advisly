"""Durable onboarding workflow.

Onboarding runs over days and survives restarts, because all state is in the database.
Steps complete strictly in order, which is how the platform enforces 'no advice before
KYC, risk sign-off and a signed agreement'.
"""
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import ledger
from ..models import Client, WorkflowRun, utcnow
from . import durable

STEPS: list[tuple[str, str]] = [
    ("segregation", "Advisory and distribution check"),
    ("kyc", "Identity verification"),
    ("risk_profile", "Risk conversation"),
    ("risk_signoff", "Client signs risk profile"),
    ("agreement", "Advisory agreement drafted"),
    ("esign", "Client eSigns agreement"),
    ("activation", "Advisory activated"),
]
STEP_KEYS = [k for k, _ in STEPS]


def start(db: Session, client: Client) -> WorkflowRun:
    run = WorkflowRun(
        firm_id=client.firm_id, kind="onboarding", subject_id=client.id, current_step=STEP_KEYS[0],
        steps=[{"key": k, "label": label, "status": "pending", "completed_at": None, "note": ""} for k, label in STEPS],
    )
    db.add(run)
    db.flush()
    ledger.append(db, client.firm_id, "system", "workflow.started", subject=client.id, payload={"workflow": run.id})
    durable.queue(db, "start", client.id, client.firm_id)
    return run


def get_run(db: Session, client_id: str) -> WorkflowRun | None:
    return db.scalar(
        select(WorkflowRun).where(WorkflowRun.subject_id == client_id, WorkflowRun.kind == "onboarding")
        .order_by(WorkflowRun.started_at.desc()).limit(1)
    )


def require_step(db: Session, client_id: str, step: str) -> WorkflowRun:
    """Refuse an action unless the workflow has actually reached that step."""
    run = get_run(db, client_id)
    if run is None:
        raise HTTPException(409, "Onboarding has not been started for this client.")
    if run.status == "failed":
        raise HTTPException(409, f"Onboarding is blocked: {run.context.get('blocked_reason', 'see compliance')}")
    if run.status == "completed" or STEP_KEYS.index(run.current_step) != STEP_KEYS.index(step):
        label = dict(STEPS)[run.current_step]
        raise HTTPException(409, f"This step is not available yet. Current step: {label}.")
    return run


def complete_step(db: Session, run: WorkflowRun, step: str, note: str = "") -> WorkflowRun:
    if run.current_step != step:
        raise HTTPException(409, f"Cannot complete '{step}' while on '{run.current_step}'.")
    run.steps = [
        {**s, "status": "completed", "completed_at": utcnow().isoformat(timespec="seconds"), "note": note}
        if s["key"] == step else s
        for s in run.steps
    ]
    index = STEP_KEYS.index(step)
    if index + 1 == len(STEP_KEYS):
        run.status = "completed"
    else:
        run.current_step = STEP_KEYS[index + 1]
    db.flush()
    ledger.append(db, run.firm_id, "system", "workflow.step_completed", subject=run.subject_id,
                  payload={"workflow": run.id, "step": step, "note": note})
    if run.status == "completed":
        durable.queue(db, "step", run.subject_id, run.firm_id, step=step, next_step="done")
        durable.queue(db, "finish", run.subject_id, run.firm_id, status="completed")
    else:
        durable.queue(db, "step", run.subject_id, run.firm_id, step=step, next_step=run.current_step)
    return run


def reopen(db: Session, run: WorkflowRun, step: str, note: str) -> WorkflowRun:
    """Step back to an earlier stage, for example when a client corrects their answers."""
    target = STEP_KEYS.index(step)
    run.steps = [
        {**s, "status": "pending", "completed_at": None, "note": ""} if STEP_KEYS.index(s["key"]) >= target else s
        for s in run.steps
    ]
    run.current_step = step
    run.status = "running"
    db.flush()
    ledger.append(db, run.firm_id, "system", "workflow.reopened", subject=run.subject_id,
                  payload={"workflow": run.id, "step": step, "note": note})
    durable.queue(db, "reopen", run.subject_id, run.firm_id, step=step)
    return run


def block(db: Session, run: WorkflowRun, reason: str) -> WorkflowRun:
    run.status = "failed"
    run.context = {**run.context, "blocked_reason": reason}
    run.steps = [{**s, "status": "blocked", "note": reason} if s["key"] == run.current_step else s for s in run.steps]
    db.flush()
    ledger.append(db, run.firm_id, "system", "workflow.blocked", subject=run.subject_id,
                  payload={"workflow": run.id, "reason": reason})
    durable.queue(db, "finish", run.subject_id, run.firm_id, status="blocked", reason=reason)
    return run
