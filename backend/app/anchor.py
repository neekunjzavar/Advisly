"""Publish audit checkpoints outside the database, and check them later.

A database administrator could disable the ledger triggers and rewrite the whole hash chain,
recomputing every hash and checkpoint. That is only caught if each checkpoint root was also
recorded somewhere they cannot reach. Two places are supported:

- witness: the independent witness service (`app.witness`), which signs a receipt.
- s3: an S3 bucket with Object Lock in COMPLIANCE mode, which nobody can overwrite or delete
  until the retention date, including the account root user.

Publishing happens after the checkpoint commits, in the background, so it never blocks.
"""
import base64
import hashlib
import json
import logging
import threading
from datetime import UTC, datetime, timedelta

import httpx
from sqlalchemy import event, select
from sqlalchemy.orm import Session

from .config import get_settings
from .models import AuditCheckpoint, CheckpointReceipt

log = logging.getLogger(__name__)
_KEY = "anchor_checkpoints"


def backend() -> str | None:
    s = get_settings()
    if s.anchor_s3_bucket:
        return "s3"
    if s.witness_url:
        return "witness"
    return None


def _witness() -> httpx.Client:
    s = get_settings()
    return httpx.Client(base_url=s.witness_url.rstrip("/"), timeout=10,
                        headers={"Authorization": f"Bearer {s.witness_token}"})


def _s3():
    import boto3

    return boto3.client("s3", region_name=get_settings().anchor_s3_region)


def _payload(cp: AuditCheckpoint) -> dict:
    return {"firm_id": cp.firm_id, "checkpoint_id": cp.id, "from_seq": cp.from_seq, "to_seq": cp.to_seq,
            "root": cp.merkle_root}


def _s3_key(cp: AuditCheckpoint) -> str:
    return f"checkpoints/{cp.firm_id}/{cp.to_seq:012d}-{cp.id}.json"


def publish(db: Session, cp: AuditCheckpoint) -> CheckpointReceipt | None:
    kind = backend()
    if kind is None:
        return None
    existing = db.scalar(select(CheckpointReceipt).where(CheckpointReceipt.checkpoint_id == cp.id))
    if existing is not None:
        return existing
    if kind == "witness":
        with _witness() as http:
            r = http.post("/v1/entries", json=_payload(cp))
            r.raise_for_status()
            receipt = r.json()
        row = CheckpointReceipt(checkpoint_id=cp.id, firm_id=cp.firm_id, backend=kind,
                                reference=f"witness entry {receipt['idx']}", receipt=receipt)
    else:
        s = get_settings()
        retain = datetime.now(UTC) + timedelta(days=365 * s.anchor_retention_years)
        out = _s3().put_object(Bucket=s.anchor_s3_bucket, Key=_s3_key(cp), Body=json.dumps(_payload(cp)).encode(),
                               ContentType="application/json", ObjectLockMode="COMPLIANCE",
                               ObjectLockRetainUntilDate=retain)
        row = CheckpointReceipt(checkpoint_id=cp.id, firm_id=cp.firm_id, backend=kind,
                                reference=f"s3://{s.anchor_s3_bucket}/{_s3_key(cp)}",
                                receipt={"version_id": out.get("VersionId", ""), "etag": out.get("ETag", ""),
                                         "retain_until": retain.isoformat()})
    db.add(row)
    db.commit()
    return row


def publish_pending(session_factory, firm_id: str | None = None) -> int:
    """Publish every checkpoint that has no receipt yet. Returns how many were published."""
    done = 0
    with session_factory() as db:
        have = select(CheckpointReceipt.checkpoint_id)
        q = select(AuditCheckpoint).where(AuditCheckpoint.id.not_in(have)).order_by(AuditCheckpoint.to_seq)
        if firm_id:
            q = q.where(AuditCheckpoint.firm_id == firm_id)
        for cp in db.scalars(q).all():
            try:
                publish(db, cp)
                done += 1
            except Exception as exc:  # retried on the next checkpoint or verification
                db.rollback()
                log.warning("Could not anchor checkpoint %s: %s", cp.id, exc)
                break
    return done


def _verify_signature(receipt: dict, public_key_b64: str) -> bool:
    from cryptography.exceptions import InvalidSignature
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

    entry = {k: receipt[k] for k in ("idx", "firm_id", "checkpoint_id", "from_seq", "to_seq", "root", "ts", "prev_hash")}
    body = json.dumps(entry, sort_keys=True, separators=(",", ":")).encode()
    if hashlib.sha256(body).hexdigest() != receipt["entry_hash"]:
        return False
    try:
        Ed25519PublicKey.from_public_bytes(base64.b64decode(public_key_b64)).verify(
            base64.b64decode(receipt["signature"]), bytes.fromhex(receipt["entry_hash"]))
        return True
    except (InvalidSignature, ValueError):
        return False


def verify(db: Session, firm_id: str) -> dict:
    """Compare every checkpoint in the database with what the outside record holds."""
    kind = backend()
    cps = db.scalars(select(AuditCheckpoint).where(AuditCheckpoint.firm_id == firm_id).order_by(AuditCheckpoint.to_seq)).all()
    out = {"configured": kind is not None, "backend": kind, "checkpoints": len(cps), "anchored": 0,
           "missing": [], "mismatched": [], "bad_signatures": [], "valid": False}
    if kind is None:
        return out
    if kind == "witness":
        s = get_settings()
        with _witness() as http:
            outside = {r["checkpoint_id"]: r for r in http.get("/v1/entries", params={"firm_id": firm_id}).json()}
            key = http.get("/v1/public-key").json()["public_key"]
        if s.witness_public_key and s.witness_public_key != key:
            out["bad_signatures"].append("witness key does not match WITNESS_PUBLIC_KEY")
        for cp in cps:
            r = outside.get(cp.id)
            if r is None:
                out["missing"].append(cp.id)
            elif r["root"] != cp.merkle_root:
                out["mismatched"].append(cp.id)
            elif not _verify_signature(r, key):
                out["bad_signatures"].append(cp.id)
            else:
                out["anchored"] += 1
    else:
        s = get_settings()
        client = _s3()
        for cp in cps:
            try:
                body = json.loads(client.get_object(Bucket=s.anchor_s3_bucket, Key=_s3_key(cp))["Body"].read())
            except Exception:
                out["missing"].append(cp.id)
                continue
            if body.get("root") != cp.merkle_root:
                out["mismatched"].append(cp.id)
            else:
                out["anchored"] += 1
    out["valid"] = not (out["mismatched"] or out["bad_signatures"])
    return out


def queue(db: Session, cp: AuditCheckpoint) -> None:
    if backend() is not None:
        db.info.setdefault(_KEY, []).append(cp.firm_id)


@event.listens_for(Session, "after_commit")
def _after_commit(session: Session) -> None:
    firms = session.info.pop(_KEY, [])
    if firms:
        from .db import SessionLocal

        threading.Thread(target=lambda: [publish_pending(SessionLocal, f) for f in set(firms)], daemon=True).start()


@event.listens_for(Session, "after_rollback")
def _after_rollback(session: Session) -> None:
    session.info.pop(_KEY, None)
