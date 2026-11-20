"""Read-only audit reproductions; all mutations use an isolated in-memory database.

Run from the repository root with backend/.venv/Scripts/python.exe.
Outputs observed behaviors, not a claim that these are desirable regression expectations.
"""
import hashlib
import json
import logging
import os
import sys
import time
from copy import deepcopy
from datetime import date
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
os.environ.update(
    ENV="test", DATABASE_URL="sqlite:///:memory:", LLM_PROVIDER="offline",
    ROUTER_URL="", ANTHROPIC_API_KEY="", VLLM_BASE_URL="", EMBEDDING_MODEL="",
    TEMPORAL_ADDRESS="", WITNESS_URL="", ANCHOR_S3_BUCKET="", WEB_DIST="__none__",
    SMTP_HOST="", PUSH_ENABLED="false", DEMO_LOGIN="false", DEMO_MODE="true",
    SEBI_FEED_URL="", AUTO_DRAFT_AGREEMENT="false", SANDBOX_DELIVERY="false",
)

from fastapi.testclient import TestClient
from sqlalchemy import select

from app.agents import fee_billing, gatekeeper, rebalancer
from app.agents.base import run_agent
from app.config import Settings, get_settings
from app.db import SessionLocal, init_db
from app.main import app
from app.models import Agreement, ApiKey, AuditEvent, Client, Family, Firm, Proposal
from app.portfolio import client_lots
from app.security import sign_clearance, verify_clearance
from app.seed import seed
from app.workflows import durable

logging.disable(logging.CRITICAL)
observed = {}
init_db()
with SessionLocal() as db:
    seed(db)
    firm = db.scalar(select(Firm))
    client = db.scalar(select(Client).where(Client.name == "Priya Nair"))
    lot = client_lots(db, client.id)[0]
    leg = {"leg_id": "audit_leg", "side": "sell", "code": lot.instrument.code,
           "instrument_id": lot.instrument_id, "kind": lot.instrument.kind,
           "quantity": 1.0, "amount": lot.instrument.last_price,
           "name": lot.instrument.name, "asset_class": lot.instrument.asset_class}
    token = sign_clearance("audit_basket", client.id, [leg])
    tampered = deepcopy(leg)
    tampered.update(quantity=1_000_000.0, kind="aif", instrument_id="different_instrument")
    observed["clearance_accepts_changed_quantity_kind_instrument"] = verify_clearance(token, "audit_basket", [tampered])[0]

    duplicate = {**leg, "quantity": lot.quantity * 0.75, "amount": lot.quantity * lot.instrument.last_price * 0.75}
    observed["duplicate_sell_legs"] = {
        "fraction_of_holdings_sold": 1.5,
        "holdings_gate_errors": gatekeeper.holdings_problems(db, client.id, [duplicate, {**duplicate, "leg_id": "second"}]),
    }
    db.commit()
    before_seq = max(db.scalars(select(AuditEvent.seq).where(AuditEvent.firm_id == firm.id)))
    try:
        with run_agent(db, firm.id, "copilot", "audit_probe") as ctx:
            ctx.step("audit_probe_step", "Completed before a later failure")
            ctx.llm_text("audit_probe_call", "system", "prompt", lambda: "response")
            raise RuntimeError("intentional audit rollback probe")
    except RuntimeError:
        pass
    observed["failed_run_retained_events"] = list(db.scalars(select(AuditEvent.action).where(
        AuditEvent.firm_id == firm.id, AuditEvent.seq > before_seq)))

    raw_key = "audit-isolated-empty-scope-key"
    db.add(ApiKey(firm_id=firm.id, name="audit", prefix=raw_key[:12],
                  key_hash=hashlib.sha256(raw_key.encode()).hexdigest(), scopes=[]))
    db.commit()
    client_id = client.id
    proposal_id = db.scalar(select(Proposal.id))

with TestClient(app) as api:
    headers = {"X-API-Key": raw_key}
    observed["zero_scope_api_key_status"] = {
        route: api.get(route, headers=headers).status_code for route in (
            "/v1/clients", f"/v1/clients/{client_id}", f"/v1/clients/{client_id}/holdings",
            f"/v1/proposals/{proposal_id}", "/v1/invoices")
    }
    s = get_settings()
    s.demo_mode = False
    s.demo_signup = False
    s.sandbox_any_identity = False
    login = api.post("/v1/auth/login", json={"email": "kavya@northstar.test", "password": s.demo_password})
    auth = {"Authorization": "Bearer " + login.json()["token"]}
    kavya_id = login.json()["user"]["client_id"]
    api.post(f"/v1/clients/{kavya_id}/onboarding", headers=auth)
    shortcut = api.post(f"/v1/clients/{kavya_id}/kyc/sample", headers=auth, json={"sample": "clean"})
    observed["sample_kyc_with_demo_flags_off"] = {"http": shortcut.status_code, "status": shortcut.json().get("status")}

from sqlalchemy.exc import IntegrityError

with SessionLocal() as db:
    numbers = []
    collision = False
    for suffix in ("one", "two"):
        tenant = Firm(name="Audit firm " + suffix, sebi_reg_no="AUDIT-" + suffix)
        db.add(tenant)
        db.flush()
        family = Family(firm_id=tenant.id, name="Audit family " + suffix)
        db.add(family)
        db.flush()
        member = Client(firm_id=tenant.id, family_id=family.id, name="Audit client", email=suffix + "@audit.test", status="active")
        db.add(member)
        db.flush()
        agreement = Agreement(firm_id=tenant.id, client_id=member.id, fee_mode="flat", fee_value=12000,
                              body="Audit", body_sha256=hashlib.sha256(b"Audit").hexdigest(), status="signed")
        db.add(agreement)
        db.commit()
        ctx = SimpleNamespace(db=db, step=lambda *a, **kw: None, audit=lambda *a, **kw: None)
        try:
            invoice = fee_billing.bill_client(ctx, member, agreement, "AUDIT PERIOD", date(2026, 11, 14))
            numbers.append(invoice.number)
            db.commit()
        except IntegrityError:
            collision = True
            db.rollback()
    observed["second_firm_invoice_number_collision"] = {"first_numbers": numbers, "second_firm_integrity_error": collision}

instrument = SimpleNamespace(last_price=100.0, tax_class="equity", research_score=50.0)
older = SimpleNamespace(instrument=instrument, unit_cost=50.0, acquired_on=date(2020, 1, 1))
newer = SimpleNamespace(instrument=instrument, unit_cost=150.0, acquired_on=date(2026, 8, 1))
observed["sale_lot_order"] = ["old" if x is older else "new" for x in rebalancer.sell_order([older, newer], date(2026, 11, 14), 30)]

production = Settings(_env_file=None, env="production", jwt_secret="audit-secret-a" * 4, clearance_secret="audit-secret-b" * 4,
                      demo_mode=True, demo_signup=True, sandbox_any_identity=True, sandbox_delivery=True)
observed["production_accepts_explicit_demo_flags"] = {
    name: getattr(production, name) for name in ("demo_mode", "demo_signup", "sandbox_any_identity", "sandbox_delivery")
}

get_settings().temporal_address = "test-only-not-contacted"
bridge = durable._Bridge()
bridge._down_until = time.monotonic() + 30
bridge._run = lambda coroutine: (_ for _ in ()).throw(AssertionError("must not send during cooldown"))
session = SessionLocal()
session.info["durable_events"] = [{"kind": "finish", "client_id": "test", "firm_id": "test", "status": "completed"}]
original = durable.bridge
durable.bridge = bridge
try:
    durable._flush(session)
    observed["temporal_completion_removed_during_cooldown"] = "durable_events" not in session.info
finally:
    durable.bridge = original
    session.close()

output = json.dumps(observed, indent=2)
Path(__file__).with_name("probe-results.json").write_text(output + "\n", encoding="utf-8")
print(output)
