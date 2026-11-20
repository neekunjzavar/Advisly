"""Long-term memory: the regulatory rulebook and what agents learn about each client.

Passages are embedded by a real embedding model when one is configured (EMBEDDING_MODEL,
served by Ollama or vLLM next to the chat model) and searched with pgvector on PostgreSQL.
Without a model, local feature hashing keeps retrieval working with nothing leaving the
process. Each chunk can hold vectors from several embedders, so switching model only adds
vectors; it never breaks search.
"""
import hashlib
import logging
import math
import re
import time

import httpx
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import pgvector_ready
from ..models import MemoryChunk, MemoryVector

log = logging.getLogger(__name__)
DIMENSIONS = 256
HASH_EMBEDDER = f"hash-{DIMENSIONS}"
STOP = frozenset("a an and are as at be by for from has in is it of on or that the this to was what when which with".split())
_remote = {"down_until": 0.0}


def _tokens(text_: str) -> list[str]:
    return [t for t in re.findall(r"[a-z0-9]+", text_.lower()) if t not in STOP]


def embed(text_: str) -> list[float]:
    """Feature-hashing embedding: the offline fallback."""
    vector = [0.0] * DIMENSIONS
    tokens = _tokens(text_)
    for token in tokens + [f"{a} {b}" for a, b in zip(tokens, tokens[1:], strict=False)]:
        digest = hashlib.sha256(token.encode()).digest()
        index = int.from_bytes(digest[:4], "big") % DIMENSIONS
        vector[index] += 1.0 if digest[4] % 2 else -1.0
    norm = math.sqrt(sum(v * v for v in vector)) or 1.0
    return [round(v / norm, 5) for v in vector]


def remote_embedder() -> str | None:
    s = get_settings()
    if not (s.embedding_model and s.vllm_base_url) or time.monotonic() < _remote["down_until"]:
        return None
    return f"model:{s.embedding_model}"


def _embed_remote(texts: list[str], kind: str) -> list[list[float]] | None:
    """OpenAI-compatible /embeddings. nomic-style models want a task prefix."""
    s = get_settings()
    prefix = {"query": "search_query: ", "document": "search_document: "}[kind] if "nomic" in s.embedding_model else ""
    try:
        r = httpx.post(f"{s.vllm_base_url.rstrip('/')}/embeddings",
                       json={"model": s.embedding_model, "input": [prefix + t for t in texts]},
                       headers={"Authorization": f"Bearer {s.vllm_api_key}"} if s.vllm_api_key else {}, timeout=180)
        r.raise_for_status()
        return [d["embedding"] for d in sorted(r.json()["data"], key=lambda d: d["index"])]
    except (httpx.HTTPError, KeyError, ValueError) as exc:
        _remote["down_until"] = time.monotonic() + 60
        log.warning("Embedding model unavailable, using hashing for a minute: %s", exc)
        return None


def _set_pg_vector(db: Session, vector_id: str, values: list[float]) -> None:
    db.execute(text("UPDATE memory_vectors SET vec = CAST(:v AS vector) WHERE id = :id"),
               {"v": "[" + ",".join(f"{x:.6f}" for x in values) + "]", "id": vector_id})


def ensure_vectors(namespace: str | None = None, batch: int = 32) -> int:
    """Embed every chunk that has no vector from the active remote model, in its own transaction."""
    from ..db import SessionLocal

    name = remote_embedder()
    if name is None:
        return 0
    with SessionLocal() as db:
        return _ensure(db, name, namespace, batch)


def _ensure(db: Session, name: str, namespace: str | None, batch: int) -> int:
    have = select(MemoryVector.chunk_id).where(MemoryVector.embedder == name)
    q = select(MemoryChunk).where(MemoryChunk.id.not_in(have))
    if namespace:
        q = q.where(MemoryChunk.namespace == namespace)
    missing = db.scalars(q).all()
    use_pg = pgvector_ready(db.get_bind())
    added = 0
    for i in range(0, len(missing), batch):
        part = missing[i:i + batch]
        vectors = _embed_remote([f"{c.title}. {c.text}" for c in part], "document")
        if vectors is None:
            break
        for chunk, values in zip(part, vectors, strict=True):
            row = MemoryVector(chunk_id=chunk.id, embedder=name, embedding=values)
            db.add(row)
            db.flush()
            if use_pg:
                _set_pg_vector(db, row.id, values)
            added += 1
    db.commit()
    return added


def _cosine(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b, strict=False))
    na = math.sqrt(sum(x * x for x in a)) or 1.0
    nb = math.sqrt(sum(y * y for y in b)) or 1.0
    return dot / (na * nb)


def _row(c: MemoryChunk, score: float, embedder: str) -> dict:
    return {"title": c.title, "text": c.text, "source": c.source, "score": round(score, 3), "embedder": embedder}


def search(db: Session, query: str, namespace: str = "rulebook", limit: int = 4) -> list[dict]:
    name = remote_embedder()
    if name is not None:
        ensure_vectors(namespace)
        q = _embed_remote([query], "query")
        if q is not None:
            if pgvector_ready(db.get_bind()):
                literal = "[" + ",".join(f"{x:.6f}" for x in q[0]) + "]"
                rows = db.execute(text(
                    "SELECT v.chunk_id, 1 - (v.vec <=> CAST(:q AS vector)) AS score FROM memory_vectors v "
                    "JOIN memory_chunks c ON c.id = v.chunk_id WHERE v.embedder = :e AND c.namespace = :ns "
                    "AND v.vec IS NOT NULL ORDER BY v.vec <=> CAST(:q AS vector) LIMIT :k"),
                    {"q": literal, "e": name, "ns": namespace, "k": limit}).all()
                found = [(db.get(MemoryChunk, r.chunk_id), r.score) for r in rows]
            else:
                pairs = db.execute(select(MemoryChunk, MemoryVector.embedding).join(
                    MemoryVector, MemoryVector.chunk_id == MemoryChunk.id).where(
                    MemoryVector.embedder == name, MemoryChunk.namespace == namespace)).all()
                found = sorted(((c, _cosine(q[0], v)) for c, v in pairs), key=lambda x: -x[1])[:limit]
            if found:
                return [_row(c, s, name) for c, s in found if s > 0.3]
    qv = embed(query)
    chunks = db.scalars(select(MemoryChunk).where(MemoryChunk.namespace == namespace)).all()
    scored = sorted(((sum(a * b for a, b in zip(qv, c.embedding, strict=True)), c) for c in chunks), key=lambda x: -x[0])
    return [_row(c, s, HASH_EMBEDDER) for s, c in scored[:limit] if s > 0]


def client_namespace(client_id: str) -> str:
    return f"client:{client_id}"


def remember(db: Session, client_id: str, title: str, body: str, source: str) -> None:
    """Keep something an agent learned about a client, for later recall by the Copilot."""
    db.add(MemoryChunk(namespace=client_namespace(client_id), title=title[:200], text=body, source=source[:300],
                       embedding=embed(f"{title} {body}")))


RULEBOOK: list[tuple[str, str, str]] = [
    ("Fee limits", "Investment advisers may charge individual and HUF clients up to 2.5% of assets under advice per annum "
     "per family, or a fixed fee of up to ₹1,51,000 per annum per family. Statutory charges are excluded.",
     "SEBI IA guidelines, January 2025"),
    ("Who the fee cap covers", "Fee limits, payment modes, refund and advance fee provisions apply to individual and HUF "
     "clients. Non-individual clients and accredited investors are governed by contract.",
     "SEBI circular 2025/48, 2 April 2025"),
    ("Advance fees", "An adviser may collect fees in advance for up to one year if the client agrees.",
     "SEBI circular 2025/48, 2 April 2025"),
    ("AI disclosure", "An adviser must disclose the extent of its use of AI tools to clients when entering the advisory "
     "agreement, and must disclose further when required.", "SEBI circular 2025/003, 8 January 2025"),
    ("AI responsibility", "An adviser using AI tools stays solely responsible for data security and confidentiality, for "
     "advice based on AI output, and for compliance with the law, whatever the extent of AI use.",
     "IA Regulations, regulation 15(14)"),
    ("Segregation", "Advisory and distribution must stay separate at client level. A client who receives advice from the "
     "adviser cannot receive distribution services from its group, and the family of the client counts as one unit. "
     "An individual adviser cannot provide distribution services.", "IA Regulations and guidelines"),
    ("Family of client", "The family means the individual, dependent spouse, dependent children and dependent parents.",
     "IA Regulations and guidelines"),
    ("Implementation services", "An adviser may offer execution in direct schemes. It cannot charge implementation fees, "
     "and the client is not obliged to use the adviser for execution.", "IA Master Circular"),
    ("Risk profiling", "Risk profiling is mandatory before advice. Advice must be appropriate to the client's risk profile.",
     "IA Regulations"),
    ("Record keeping", "Records including KYC, agreements, risk profiles, invoices and communications must be kept for at "
     "least five years.", "IA Regulations"),
    ("SCORES", "Complaints on SCORES 2.0 are auto-routed to the entity, which must file an Action Taken Report within 21 days. "
     "A dissatisfied investor can seek first-level and then second-level review.", "SEBI SCORES 2.0 framework"),
    ("Discretion", "An investment adviser gives advice and does not manage money with discretion. Discretionary portfolio "
     "management needs separate registration as a portfolio manager.", "SEBI Portfolio Managers Regulations"),
    ("Equity capital gains", "For tax year 2026-27, listed equity and equity funds held over 12 months are long term, taxed "
     "at 12.5% above ₹1.25 lakh a year. Shorter holdings are taxed at 20%.", "Income-tax Act, 2025"),
    ("Debt fund taxation", "Gains on debt funds bought on or after 1 April 2023 are taxed at the slab rate regardless of "
     "holding period.", "Income-tax Act, 2025 (carried over from Finance Act 2023)"),
    ("Loss set-off", "Short-term capital losses can offset short- or long-term gains. Long-term losses can offset long-term "
     "gains only. Unused losses can be carried forward for eight years if the return is filed on time.",
     "Income-tax Act, 2025"),
]


def seed_rulebook(db: Session) -> int:
    if db.scalar(select(MemoryChunk).limit(1)):
        return 0
    for title, body, source in RULEBOOK:
        db.add(MemoryChunk(namespace="rulebook", title=title, text=body, source=source, embedding=embed(f"{title} {body}")))
    db.flush()
    return len(RULEBOOK)
