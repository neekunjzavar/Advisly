"""Live market data, the audit witness and anchoring, and long-term memory with embeddings."""
import asyncio
import json
import sqlite3

import pytest
from fastapi.testclient import TestClient

from app import anchor, market, witness
from app.agents import copilot, memory
from app.db import SessionLocal
from app.models import AuditCheckpoint, Firm, Instrument, MarketTick, MemoryChunk

# --- Market data -----------------------------------------------------------------------------


class TestMarket:
    def test_only_exchange_traded_instruments_move(self, db):
        before = {i.code: i.last_price for i in db.query(Instrument).all()}
        for _ in range(5):
            market.tick(db)
        db.expire_all()
        after = {i.code: (i.kind, i.last_price) for i in db.query(Instrument).all()}
        moved = {code for code, (_, price) in after.items() if price != before[code]}
        assert moved and all(after[c][0] in market.INTRADAY_KINDS for c in moved)
        assert all(after[c][1] == before[c] for c in after if after[c][0] in ("mutual_fund", "aif"))
        assert db.query(MarketTick).count() >= 1

    def test_quotes_intraday_and_stream(self, api, db, login):
        market.tick(db)
        headers = login("adviser")
        board = api.get("/v1/market/quotes", headers=headers).json()
        live = [q for q in board["quotes"] if q["live"]]
        assert live and board["source"] == market.SOURCE and board["last_tick"]
        ticks = api.get(f"/v1/market/intraday/{live[0]['id']}?minutes=5", headers=headers).json()
        assert ticks and ticks[-1]["price"] == live[0]["price"]

        async def first_event():
            gen = market.stream(SessionLocal, 0.01)
            chunk = await gen.__anext__()
            await gen.aclose()
            return chunk
        chunk = asyncio.run(first_event())
        assert chunk.startswith("event: quotes") and json.loads(chunk.split("data: ", 1)[1])["quotes"]

    def test_stream_needs_sign_in(self, api):
        assert api.get("/v1/market/stream").status_code == 401


# --- Witness and anchoring -------------------------------------------------------------------


@pytest.fixture()
def witness_app(tmp_path, monkeypatch):
    monkeypatch.setattr(witness, "DB_PATH", str(tmp_path / "w.db"))
    monkeypatch.setattr(witness, "KEY_PATH", str(tmp_path / "w.key"))
    monkeypatch.setattr(witness, "TOKEN", "t0ken")
    return TestClient(witness.app)


ENTRY = {"firm_id": "f1", "checkpoint_id": "ckp_1", "from_seq": 1, "to_seq": 9, "root": "ab" * 32}


class TestWitness:
    def test_receipts_are_signed_chained_and_final(self, witness_app):
        auth = {"Authorization": "Bearer t0ken"}
        assert witness_app.post("/v1/entries", json=ENTRY).status_code == 401
        first = witness_app.post("/v1/entries", json=ENTRY, headers=auth).json()
        key = witness_app.get("/v1/public-key").json()["public_key"]
        assert anchor._verify_signature(first, key)
        assert witness_app.post("/v1/entries", json=ENTRY, headers=auth).json() == first
        assert witness_app.post("/v1/entries", json={**ENTRY, "root": "cd" * 32}, headers=auth).status_code == 409
        second = witness_app.post("/v1/entries", json={**ENTRY, "checkpoint_id": "ckp_2", "from_seq": 10}, headers=auth).json()
        assert second["prev_hash"] == first["entry_hash"]
        forged = {**first, "root": "ef" * 32}
        assert not anchor._verify_signature(forged, key)

    def test_storage_refuses_edits(self, witness_app):
        witness_app.post("/v1/entries", json=ENTRY, headers={"Authorization": "Bearer t0ken"})
        conn = sqlite3.connect(witness.DB_PATH)
        with pytest.raises(sqlite3.DatabaseError, match="append-only"):
            conn.execute("UPDATE entries SET root = 'x'")
        with pytest.raises(sqlite3.DatabaseError, match="append-only"):
            conn.execute("DELETE FROM entries")
        conn.close()


class TestAnchoring:
    @pytest.fixture()
    def wired(self, witness_app, settings, monkeypatch):
        monkeypatch.setattr(settings, "witness_url", "http://witness")
        monkeypatch.setattr(settings, "witness_token", "t0ken")

        def client():
            witness_app.headers.update({"Authorization": "Bearer t0ken"})
            return witness_app
        monkeypatch.setattr(anchor, "_witness", client)
        monkeypatch.setattr(witness_app, "__exit__", lambda *a: None)

    def test_checkpoints_are_witnessed_and_rewrites_are_caught(self, api, db, login, wired):
        headers = login("compliance")
        assert api.post("/v1/audit/checkpoints", headers=headers).json()["created"]
        result = api.get("/v1/audit/anchors", headers=headers).json()
        assert result["backend"] == "witness" and result["valid"] and result["anchored"] == result["checkpoints"] >= 1
        assert result["recent"][0]["reference"].startswith("witness entry")

        # Someone with database access rewrites a checkpoint root to match a doctored chain.
        cp = db.query(AuditCheckpoint).first()
        cp.merkle_root = "00" * 32
        db.commit()
        result = api.get("/v1/audit/anchors", headers=headers).json()
        assert result["valid"] is False and result["mismatched"] == [cp.id]

    def test_not_configured(self, api, login):
        result = api.get("/v1/audit/anchors", headers=login("compliance")).json()
        assert result["configured"] is False


def test_s3_object_lock_anchor(db, settings, monkeypatch):
    moto = pytest.importorskip("moto")
    import boto3

    monkeypatch.setattr(settings, "anchor_s3_bucket", "anchors")
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "test")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "test")
    with moto.mock_aws():
        boto3.client("s3", region_name="ap-south-1").create_bucket(
            Bucket="anchors", ObjectLockEnabledForBucket=True,
            CreateBucketConfiguration={"LocationConstraint": "ap-south-1"})
        from app import ledger

        cp = ledger.checkpoint(db, db.query(Firm).first().id)
        db.commit()
        receipt = anchor.publish(db, cp)
        assert receipt.reference.startswith("s3://anchors/") and receipt.receipt["retain_until"]
        assert anchor.verify(db, cp.firm_id)["anchored"] == 1


# --- Long-term memory --------------------------------------------------------------------------


@pytest.fixture()
def fake_embeddings(settings, monkeypatch):
    """A stand-in embedding model: topic words map to fixed directions."""
    monkeypatch.setattr(settings, "embedding_model", "nomic-embed-text")
    monkeypatch.setattr(settings, "vllm_base_url", "http://model")
    topics = ["fee", "disclos", "segregat", "family", "tax", "risk", "agreement", "kyc"]

    def vec(t: str) -> list[float]:
        t = t.lower()
        return [1.0 if w in t else 0.0 for w in topics] + [0.1]

    monkeypatch.setattr(memory, "_embed_remote", lambda texts, kind: [vec(t) for t in texts])


class TestMemory:
    def test_model_embeddings_are_stored_and_used(self, db, fake_embeddings):
        hits = memory.search(db, "what fee can I charge?")
        assert hits and hits[0]["embedder"] == "model:nomic-embed-text"
        assert "fee" in (hits[0]["title"] + hits[0]["text"]).lower()

    def test_falls_back_to_hashing_without_a_model(self, db):
        hits = memory.search(db, "advisory fee limit per family")
        assert hits and hits[0]["embedder"] == memory.HASH_EMBEDDER

    def test_client_memory_reaches_the_copilot(self, db, fake_embeddings):
        from tests.test_platform import client_by_name

        priya = client_by_name(db, "Priya Nair")
        memory.remember(db, priya.id, "Advisory agreement signed", "Fee: 1% of assets a year, 12 months in advance.",
                        "Agreement ESIGN-1")
        db.commit()
        out = copilot.ask(db, priya.firm_id, "What fee did Priya Nair agree in her agreement?")
        assert "client_history" in out["tools_used"]
        assert "1% of assets" in out["answer"]
        assert db.query(MemoryChunk).filter_by(namespace=memory.client_namespace(priya.id)).count() == 3  # two seeded


def test_copilot_picks_the_active_client_when_two_share_a_name(db, fake_embeddings):
    from app.models import Client, Family
    from tests.test_platform import client_by_name

    seeded = client_by_name(db, "Kavya Raman")
    family = Family(firm_id=seeded.firm_id, name="Raman")
    db.add(family)
    db.flush()
    twin = Client(firm_id=seeded.firm_id, family_id=family.id, name="Kavya Raman", email="kavya2@example.com", status="active")
    db.add(twin)
    db.flush()
    memory.remember(db, twin.id, "Advisory agreement signed", "Fee: ₹1,00,000 a year, up to 3 months in advance.", "Agreement X")
    db.commit()
    found, count = copilot.find_client(db, seeded.firm_id, "kavya raman")
    assert found.id == twin.id and count == 2
    history = copilot.client_history(db, seeded.firm_id, "Kavya Raman | what fee did she agree")
    assert "2 clients match" in history["note"] and "1,00,000" in history["memories"][0]["text"]


# --- Complete audit capture ----------------------------------------------------------------------


def test_model_calls_and_every_step_are_recorded_in_full(db):
    import hashlib
    import json

    from app import ledger
    from app.agents.base import run_agent
    from app.ledger import canonical
    from app.models import AuditEvent, Firm

    firm = db.query(Firm).first()
    long_prompt = "Client PAN ABCPE1234F asks about rebalancing. " + "context " * 600  # well over 2,000 characters
    chat = [{"role": "user", "content": "first question"}, {"role": "assistant", "content": "first answer"},
            {"role": "user", "content": "second question, my number is 9876543210"}]
    with run_agent(db, firm.id, "copilot", subject_id="test") as ctx:
        ctx.step("load", "loaded the portfolio", holdings=3)
        ctx.llm_text("summary", "system rules", long_prompt, lambda: "fallback summary")
        ctx.llm_chat("chat", "system rules", chat, lambda: "fallback reply")
        run_id = ctx.run.id
    db.commit()

    events = db.query(AuditEvent).filter(AuditEvent.subject == run_id).order_by(AuditEvent.seq).all()
    actions = [e.action for e in events]
    assert actions.count("agent.step") == 3 and actions[-1] == "agent.run_completed"
    calls = [json.loads(e.payload) for e in events if e.action == "llm.call"]
    summary, conversation = calls
    assert len(summary["prompt"]) > 4000 and "[PAN]" in summary["prompt"] and "ABCPE1234F" not in summary["prompt"]
    assert summary["input_sha256"] == hashlib.sha256(canonical(["system rules", long_prompt]).encode()).hexdigest()
    assert [m["content"] for m in conversation["messages"]][:2] == ["first question", "first answer"]
    assert "[PHONE]" in conversation["messages"][2]["content"]
    assert ledger.verify_chain(db, firm.id)["valid"]


# --- SEBI regulatory feed -------------------------------------------------------------------------

SEBI_SAMPLE = b"""<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>SEBI RSS Feed</title>
<item><title>Framework for Investment Advisers on use of AI tools</title>
<link>https://www.sebi.gov.in/legal/circulars/nov-2026/framework-for-investment-advisers_105700.html</link>
<pubDate>11 Nov, 2026 +0530</pubDate></item>
<item><title>Appeal No. 7154 of 2026 filed by Imran</title>
<link>https://www.sebi.gov.in/enforcement/orders/nov-2026/appeal-no-7154_105726.html</link>
<pubDate>12 Nov, 2026 +0530</pubDate></item>
<item><title>Not from SEBI</title><link>https://example.com/x</link><pubDate>12 Nov, 2026 +0530</pubDate></item>
</channel></rss>"""


class TestSebiFeed:
    def test_parse_classifies_and_flags_adviser_items(self):
        from app.integrations import sebi_feed

        items = sebi_feed.parse(SEBI_SAMPLE)
        assert [i["category"] for i in items] == ["Circular", "Enforcement order"]
        assert [i["relevant"] for i in items] == [True, False]
        assert items[0]["published_at"].date().isoformat() == "2026-11-11"

    def test_refuses_entity_expansion(self):
        from defusedxml import EntitiesForbidden

        from app.integrations import sebi_feed

        bomb = b'<?xml version="1.0"?><!DOCTYPE r [<!ENTITY a "aaaa">]><rss><channel><item><title>&a;</title></item></channel></rss>'
        with pytest.raises(EntitiesForbidden):
            sebi_feed.parse(bomb)

    def test_refresh_stores_once_and_alerts_on_relevant_items(self, api, db, login, settings, monkeypatch):
        from app.integrations import sebi_feed
        from app.models import ComplianceAlert, RegulatoryUpdate

        monkeypatch.setattr(settings, "sebi_feed_url", "https://www.sebi.gov.in/sebirss.xml")
        monkeypatch.setattr(sebi_feed, "fetch", lambda url, timeout=15.0: sebi_feed.parse(SEBI_SAMPLE))
        headers = login("compliance")
        first = api.post("/v1/research/regulatory/refresh", headers=headers).json()
        again = api.post("/v1/research/regulatory/refresh", headers=headers).json()
        assert (first["new"], first["relevant_new"], again["new"]) == (2, 1, 0)
        assert db.query(RegulatoryUpdate).count() == 2
        alerts = db.query(ComplianceAlert).filter(ComplianceAlert.code.like("sebi_%")).all()
        assert len(alerts) == 1 and "Investment Advisers" in alerts[0].message
        listed = api.get("/v1/research/regulatory?relevant_only=true", headers=headers).json()
        assert [i["category"] for i in listed["items"]] == ["Circular"]

    def test_switched_off(self, api, login, settings, monkeypatch):
        monkeypatch.setattr(settings, "sebi_feed_url", "")
        assert api.post("/v1/research/regulatory/refresh", headers=login("compliance")).status_code == 409
