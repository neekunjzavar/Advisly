"""Advisers applying to join the firm.

An applicant gets no access at all until the firm approves: they cannot sign in, see clients or be offered to
clients. Approval creates the adviser account from the application (the password was hashed when they applied).

SEBI requires individuals who give investment advice to hold the NISM Series X-A and X-B certifications
(SEBI (Investment Advisers) Regulations, 2013, reg. 7). Applicants enter their certificate numbers; the sandbox
does not check them with NISM, and the application says so.

Demo: with the synthetic data on (DEMO_MODE) there is no firm office to review applications, so a pending
application is approved automatically once DEMO_ADVISER_APPROVAL_SECONDS have passed. That approval is recorded
as simulated ("system:demo-firm-approval"), never as a person's decision. An administrator can approve or reject
before then, and with automatic approval off (0) only an administrator can.
"""
from datetime import timedelta

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import ledger
from .config import get_settings
from .models import AdviserApplication, User, utcnow

SIMULATED_APPROVER = "system:demo-firm-approval"


def auto_approval_seconds() -> int:
    s = get_settings()
    return s.demo_adviser_approval_seconds if s.demo_mode and s.env != "test" else 0


def payload(a: AdviserApplication) -> dict:
    wait = auto_approval_seconds()
    return {"id": a.id, "name": a.name, "email": a.email, "status": a.status, "nism_xa": a.nism_xa, "nism_xb": a.nism_xb,
            "experience_years": a.experience_years, "created_at": a.created_at.isoformat() + "Z",
            "decided_at": a.decided_at.isoformat() + "Z" if a.decided_at else None,
            "decided_by": "Firm approval (simulated for the demo)" if a.decided_by == SIMULATED_APPROVER else a.decided_by,
            "simulated": a.decided_by == SIMULATED_APPROVER, "decision_note": a.decision_note,
            "auto_approve_at": (a.created_at + timedelta(seconds=wait)).isoformat() + "Z" if wait and a.status == "pending" else None,
            "certificates_verified": False}


def approve(db: Session, a: AdviserApplication, by: str, note: str = "") -> User:
    if a.status != "pending":
        raise HTTPException(409, f"This application is already {a.status}.")
    if db.scalar(select(User.id).where(User.email == a.email)):
        raise HTTPException(409, "Someone already has an account with this email.")
    user = User(firm_id=a.firm_id, email=a.email, name=a.name, role="adviser", password_hash=a.password_hash)
    db.add(user)
    db.flush()
    a.status, a.decided_by, a.decided_at, a.decision_note, a.user_id = "approved", by, utcnow(), note.strip(), user.id
    ledger.append(db, a.firm_id, by, "staff.application_approved", subject=a.id,
                  payload={"user": user.id, "simulated": by == SIMULATED_APPROVER})
    return user


def reject(db: Session, a: AdviserApplication, by: str, note: str) -> None:
    if a.status != "pending":
        raise HTTPException(409, f"This application is already {a.status}.")
    a.status, a.decided_by, a.decided_at, a.decision_note = "rejected", by, utcnow(), note.strip()
    ledger.append(db, a.firm_id, by, "staff.application_rejected", subject=a.id)


def settle(db: Session, a: AdviserApplication) -> AdviserApplication:
    """Apply the demo's simulated firm approval if it is due. Does nothing outside the demo."""
    wait = auto_approval_seconds()
    if a.status == "pending" and wait and utcnow() >= a.created_at + timedelta(seconds=wait):
        approve(db, a, SIMULATED_APPROVER, "Approved automatically: no firm office in the sandbox.")
    return a


def latest_for_email(db: Session, email: str) -> AdviserApplication | None:
    return db.scalar(select(AdviserApplication).where(AdviserApplication.email == email)
                     .order_by(AdviserApplication.created_at.desc()).limit(1))
