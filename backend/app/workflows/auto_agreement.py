"""Draft the advisory agreement from the firm's standard fee template, without waiting for a person.

The Agreement Agent may act with only the client's sign-off: it validates the standard fee against
the rule pack, drafts the agreement and sends it for eSign as soon as the client signs their risk
profile. An adviser can still draft different terms by hand whenever this is switched off, or when
the standard fee would break a limit (for example, the family is already at its fee cap); then the
client waits for the adviser as before.
"""
import logging

from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import push
from ..agents import agreement as agreement_agent
from ..agents.agreement import FeeTermsRejected
from ..config import get_settings
from ..models import Client, WorkflowRun
from ..portfolio import latest_profile
from . import onboarding

log = logging.getLogger("magellan.agreement")


def draft_standard(db: Session, client: Client) -> bool:
    """Draft and send the standard agreement if the client is waiting for one. True when it was sent."""
    s = get_settings()
    # A demo account has no adviser standing by, so it always gets the standard agreement.
    if not (s.auto_draft_agreement or (client.demo and s.demo_signup)):
        return False
    run = onboarding.get_run(db, client.id)
    if run is None or run.status != "running" or run.current_step != "agreement":
        return False
    profile = latest_profile(db, client.id)
    if profile is None or profile.signed_at is None:
        return False
    try:
        record = agreement_agent.draft(db, client, profile, mode=s.standard_fee_mode, value=s.standard_fee_value,
                                       advance_months=s.standard_fee_advance_months, trigger="standard_template")
    except FeeTermsRejected as exc:
        log.info("standard agreement not drafted for %s: %s", client.id, "; ".join(exc.problems))
        push.notify_adviser(db, client.id, "An agreement needs your terms",
                            "A client's agreement needs a fee you set. Open Advisly to draft it.", {"screen": "workspace", "client_id": client.id})
        return False
    agreement_agent.send_for_esign(db, client, record)
    onboarding.complete_step(db, run, "agreement", f"{record.esign_ref} (standard fee template)")
    push.notify_client(db, client.id, "Your agreement is ready to sign",
                       "Read your advisory agreement and sign it with Aadhaar eSign.", {"screen": "onboarding"})
    return True


def catch_up(db: Session) -> int:
    """Draft for every client already waiting at the agreement step, such as after this was switched on."""
    if not get_settings().auto_draft_agreement:
        return 0
    waiting = db.scalars(select(WorkflowRun).where(WorkflowRun.kind == "onboarding", WorkflowRun.status == "running",
                                                   WorkflowRun.current_step == "agreement")).all()
    done = 0
    for run in waiting:
        client = db.get(Client, run.subject_id)
        if client is not None and draft_standard(db, client):
            db.commit()
            done += 1
    return done
