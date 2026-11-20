"""Immutable audit ledger.

Each event commits to the one before it (hash = SHA-256 of prev_hash + canonical event),
so altering any historic row breaks every later hash. Database triggers reject updates
and deletes outright; the chain catches anyone who gets past the triggers. Merkle
checkpoints let a root be published outside the database, which also catches a rewrite
of the whole chain.

Events are written inside the caller's transaction, so a business change and its audit
record commit together or not at all.
"""
import hashlib
import json
import re
import threading
from datetime import UTC, datetime

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from .models import AuditCheckpoint, AuditEvent

GENESIS = "0" * 64
_sqlite_lock = threading.Lock()

_PAN = re.compile(r"\b[A-Z]{5}[0-9]{4}[A-Z]\b")
_AADHAAR = re.compile(r"\b\d{4}[ -]?\d{4}[ -]?\d{4}\b")


def redact(value: str) -> str:
    value = _PAN.sub("[PAN]", value)
    return _AADHAAR.sub("[AADHAAR]", value)


def _scrub(obj):
    if isinstance(obj, str):
        return redact(obj)
    if isinstance(obj, dict):
        return {k: _scrub(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_scrub(v) for v in obj]
    return obj


def canonical(obj) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str)


def compute_hash(prev_hash: str, firm_id: str, seq: int, ts: str, actor: str, agent: str,
                 action: str, subject: str, payload: str) -> str:
    body = canonical([prev_hash, firm_id, seq, ts, actor, agent, action, subject, payload])
    return hashlib.sha256(body.encode()).hexdigest()


def _lock(db: Session, firm_id: str):
    """Serialise writers per firm so that sequence numbers and prev_hash stay consistent."""
    if db.bind.dialect.name == "postgresql":
        db.execute(text("SELECT pg_advisory_xact_lock(hashtext(:k))"), {"k": f"audit:{firm_id}"})
        return None
    _sqlite_lock.acquire()
    return _sqlite_lock


def append(db: Session, firm_id: str, actor: str, action: str, *, agent: str = "",
           subject: str = "", payload: dict | None = None) -> AuditEvent:
    held = _lock(db, firm_id)
    try:
        last = db.execute(
            select(AuditEvent.seq, AuditEvent.hash)
            .where(AuditEvent.firm_id == firm_id)
            .order_by(AuditEvent.seq.desc())
            .limit(1)
        ).first()
        seq = (last.seq + 1) if last else 1
        prev = last.hash if last else GENESIS
        ts = datetime.now(UTC).isoformat(timespec="microseconds")
        body = canonical(_scrub(payload or {}))
        event = AuditEvent(
            firm_id=firm_id, seq=seq, ts=ts, actor=actor, agent=agent, action=action,
            subject=subject, payload=body, prev_hash=prev,
            hash=compute_hash(prev, firm_id, seq, ts, actor, agent, action, subject, body),
        )
        db.add(event)
        db.flush()
        return event
    finally:
        if held:
            held.release()


def verify_rows(rows: list) -> dict:
    """Walk rows in seq order. Works on ORM rows or plain copies (used by the tamper demo)."""
    prev = GENESIS
    expected_seq = 1
    for row in rows:
        if row.seq != expected_seq:
            return {"valid": False, "broken_at_seq": expected_seq, "reason": "missing or reordered event",
                    "checked": expected_seq - 1}
        if row.prev_hash != prev:
            return {"valid": False, "broken_at_seq": row.seq, "reason": "chain link does not match previous event",
                    "checked": row.seq - 1}
        actual = compute_hash(row.prev_hash, row.firm_id, row.seq, row.ts, row.actor, row.agent,
                              row.action, row.subject, row.payload)
        if actual != row.hash:
            return {"valid": False, "broken_at_seq": row.seq, "reason": "event contents were altered",
                    "checked": row.seq - 1}
        prev = row.hash
        expected_seq += 1
    return {"valid": True, "broken_at_seq": None, "reason": None, "checked": len(rows), "head": prev}


def load_chain(db: Session, firm_id: str) -> list[AuditEvent]:
    return list(db.scalars(select(AuditEvent).where(AuditEvent.firm_id == firm_id).order_by(AuditEvent.seq)))


def verify_chain(db: Session, firm_id: str) -> dict:
    result = verify_rows(load_chain(db, firm_id))
    if result["valid"]:
        result["checkpoints"] = verify_checkpoints(db, firm_id)
        result["valid"] = result["checkpoints"]["valid"]
    return result


def merkle_root(hashes: list[str]) -> str:
    if not hashes:
        return GENESIS
    level = hashes
    while len(level) > 1:
        if len(level) % 2:
            level = [*level, level[-1]]
        level = [hashlib.sha256((level[i] + level[i + 1]).encode()).hexdigest() for i in range(0, len(level), 2)]
    return level[0]


def checkpoint(db: Session, firm_id: str) -> AuditCheckpoint | None:
    last = db.scalar(
        select(AuditCheckpoint).where(AuditCheckpoint.firm_id == firm_id).order_by(AuditCheckpoint.to_seq.desc()).limit(1)
    )
    start = (last.to_seq + 1) if last else 1
    rows = list(db.scalars(
        select(AuditEvent).where(AuditEvent.firm_id == firm_id, AuditEvent.seq >= start).order_by(AuditEvent.seq)
    ))
    if not rows:
        return None
    cp = AuditCheckpoint(firm_id=firm_id, from_seq=rows[0].seq, to_seq=rows[-1].seq,
                         merkle_root=merkle_root([r.hash for r in rows]))
    db.add(cp)
    db.flush()
    from . import anchor

    anchor.queue(db, cp)
    return cp


def verify_checkpoints(db: Session, firm_id: str) -> dict:
    cps = list(db.scalars(select(AuditCheckpoint).where(AuditCheckpoint.firm_id == firm_id).order_by(AuditCheckpoint.from_seq)))
    for cp in cps:
        rows = db.scalars(
            select(AuditEvent.hash).where(AuditEvent.firm_id == firm_id, AuditEvent.seq.between(cp.from_seq, cp.to_seq))
            .order_by(AuditEvent.seq)
        ).all()
        if merkle_root(list(rows)) != cp.merkle_root:
            return {"valid": False, "count": len(cps), "broken_checkpoint": cp.id}
    return {"valid": True, "count": len(cps), "broken_checkpoint": None}
