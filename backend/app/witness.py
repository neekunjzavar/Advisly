"""Audit witness: an independent, append-only notary for ledger checkpoints.

It runs as its own service, with its own storage and its own signing key, so whoever
administers the main database cannot rewrite it. Each Merkle root it receives is chained to
the previous entry and signed with Ed25519; the signed receipt goes back to the platform.
There is no endpoint to change or remove an entry, and the database refuses UPDATE and
DELETE as well. It plays the part the blueprint gives to QLDB or Hyperledger Fabric.

    uvicorn app.witness:app --port 8095
"""
import base64
import hashlib
import json
import os
import secrets
import sqlite3
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

DB_PATH = os.environ.get("WITNESS_DB", "witness.db")
KEY_PATH = os.environ.get("WITNESS_KEY_FILE", str(Path(DB_PATH).with_suffix(".key")))
TOKEN = os.environ.get("WITNESS_TOKEN", "")
GENESIS = "0" * 64
_lock = threading.Lock()

app = FastAPI(title="Advisly audit witness", version="1.0.0",
              description="Append-only, signed record of audit ledger checkpoints.")


def canonical(obj) -> bytes:
    return json.dumps(obj, sort_keys=True, separators=(",", ":")).encode()


def _key() -> Ed25519PrivateKey:
    path = Path(KEY_PATH)
    if path.exists():
        return serialization.load_pem_private_key(path.read_bytes(), password=None)
    key = Ed25519PrivateKey.generate()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                       serialization.NoEncryption()))
    path.chmod(0o600)
    return key


def public_key_b64() -> str:
    raw = _key().public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
    return base64.b64encode(raw).decode()


@contextmanager
def _db() -> Iterator[sqlite3.Connection]:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    try:
        with conn:
            _schema(conn)
            yield conn
    finally:
        conn.close()


def _schema(conn: sqlite3.Connection) -> None:
    conn.executescript("""
        CREATE TABLE IF NOT EXISTS entries (
            idx INTEGER PRIMARY KEY AUTOINCREMENT, firm_id TEXT NOT NULL, checkpoint_id TEXT NOT NULL UNIQUE,
            from_seq INTEGER NOT NULL, to_seq INTEGER NOT NULL, root TEXT NOT NULL, ts TEXT NOT NULL,
            prev_hash TEXT NOT NULL, entry_hash TEXT NOT NULL, signature TEXT NOT NULL);
        CREATE TRIGGER IF NOT EXISTS entries_no_update BEFORE UPDATE ON entries
            BEGIN SELECT RAISE(ABORT, 'witness entries are append-only'); END;
        CREATE TRIGGER IF NOT EXISTS entries_no_delete BEFORE DELETE ON entries
            BEGIN SELECT RAISE(ABORT, 'witness entries are append-only'); END;
    """)


def _receipt(row: sqlite3.Row) -> dict:
    return {k: row[k] for k in row.keys()}


class Entry(BaseModel):
    firm_id: str = Field(max_length=64)
    checkpoint_id: str = Field(max_length=64)
    from_seq: int
    to_seq: int
    root: str = Field(pattern="^[0-9a-f]{64}$")


@app.post("/v1/entries", status_code=201, summary="Record a checkpoint root and return a signed receipt")
def record(body: Entry, authorization: str = Header(default="")):
    if not TOKEN or not secrets.compare_digest(authorization, f"Bearer {TOKEN}"):
        raise HTTPException(401, "Not allowed.")
    with _lock, _db() as conn:
        existing = conn.execute("SELECT * FROM entries WHERE checkpoint_id = ?", (body.checkpoint_id,)).fetchone()
        if existing is not None:
            if existing["root"] != body.root:
                raise HTTPException(409, "A different root was already witnessed for this checkpoint.")
            return _receipt(existing)
        last = conn.execute("SELECT entry_hash FROM entries ORDER BY idx DESC LIMIT 1").fetchone()
        prev = last["entry_hash"] if last else GENESIS
        idx = (conn.execute("SELECT COALESCE(MAX(idx), 0) FROM entries").fetchone()[0]) + 1
        ts = datetime.now(UTC).isoformat(timespec="seconds")
        entry = {"idx": idx, "firm_id": body.firm_id, "checkpoint_id": body.checkpoint_id, "from_seq": body.from_seq,
                 "to_seq": body.to_seq, "root": body.root, "ts": ts, "prev_hash": prev}
        entry_hash = hashlib.sha256(canonical(entry)).hexdigest()
        signature = base64.b64encode(_key().sign(bytes.fromhex(entry_hash))).decode()
        conn.execute("INSERT INTO entries (idx, firm_id, checkpoint_id, from_seq, to_seq, root, ts, prev_hash, entry_hash,"
                     " signature) VALUES (?,?,?,?,?,?,?,?,?,?)",
                     (idx, body.firm_id, body.checkpoint_id, body.from_seq, body.to_seq, body.root, ts, prev,
                      entry_hash, signature))
        return {**entry, "entry_hash": entry_hash, "signature": signature}


@app.get("/v1/entries", summary="Every receipt for a firm, oldest first")
def entries(firm_id: str):
    with _db() as conn:
        return [_receipt(r) for r in conn.execute("SELECT * FROM entries WHERE firm_id = ? ORDER BY idx", (firm_id,))]


@app.get("/v1/public-key", summary="The Ed25519 key that signs receipts")
def public_key():
    return {"algorithm": "Ed25519", "public_key": public_key_b64()}


@app.get("/healthz", include_in_schema=False)
def health():
    with _db() as conn:
        count = conn.execute("SELECT COUNT(*) FROM entries").fetchone()[0]
    return {"status": "ok", "entries": count}
