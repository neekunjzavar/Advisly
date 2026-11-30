"""Application entry point."""
import logging
import threading
import time
from collections import defaultdict
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import select, text

from . import market, prices
from .agents import memory
from .agents.orchestrator import run_daily_sweep
from .api import accounts, brokers, core, holdings, kyc, legal, platform, workflows
from .api import advisory as advisory_api
from .api import market as market_api
from .config import get_settings
from .db import SessionLocal, engine, init_db
from .integrations import sebi_feed
from .llm.gateway import get_gateway
from .models import Firm
from .seed import carry_over_assignments, dev_accounts, seed
from .workflows import auto_agreement

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("magellan")
settings = get_settings()

DESCRIPTION = """
AI-native operating platform for SEBI-registered investment advisers.

**Authentication.** Partners send `X-API-Key`. Keys carry scopes and are created under
Developer. People sign in through `/v1/auth/login` and send a bearer token. Clients can open
an account through `/v1/auth/signup` and verify their identity through the e-KYC steps.

**Human decisions stay human.** API keys can read data and start analysis agents. They
cannot approve a proposal, confirm for a client, or execute: those need a signed-in
adviser and client.

**Sandbox.** External systems (UIDAI, CKYC, DigiLocker, eSign, BSE StAR MF, NMF II, MFU,
SCORES) are simulated, and all data is synthetic. `GET /v1/kyc/sandbox` lists the test identities.
"""

SWEEP_INTERVAL_SECONDS = 24 * 3600
_hits: dict[str, list[float]] = defaultdict(list)
_hits_lock = threading.Lock()


def _sweeper() -> None:
    """Daily background sweep. Off in tests."""
    while True:
        time.sleep(SWEEP_INTERVAL_SECONDS)
        try:
            with SessionLocal() as db:
                for firm_id in db.scalars(select(Firm.id)).all():
                    run_daily_sweep(db, firm_id, trigger="schedule")
                    db.commit()
        except Exception:
            log.exception("scheduled sweep failed")


def _draft_waiting_agreements() -> None:
    """Clients already waiting for an agreement get the standard one when auto-drafting is on."""
    try:
        with SessionLocal() as db:
            done = auto_agreement.catch_up(db)
            if done:
                log.info("Drafted %s waiting agreement(s) from the standard fee template", done)
    except Exception:
        log.exception("drafting waiting agreements failed")


def _index_memory() -> None:
    """Embed memory with the configured model once it answers. Search falls back to hashing until then."""
    for _ in range(20):
        try:
            if memory.ensure_vectors() or memory.remote_embedder() is None:
                return
        except Exception:
            log.exception("memory indexing failed")
        time.sleep(15)


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    init_db()
    if settings.demo_mode:
        with SessionLocal() as db:
            if seed(db):
                log.info("Seeded synthetic demo data")
            dev_accounts(db)
            db.commit()
    with SessionLocal() as db:
        if carried := carry_over_assignments(db):
            log.info("Recorded %d existing adviser relationships as assignments", carried)
        db.commit()
        prices.adopt_real_names(db)
    stop = threading.Event()
    if settings.env != "test":
        threading.Thread(target=_sweeper, daemon=True).start()
        threading.Thread(target=get_gateway().warm_up, daemon=True).start()
        threading.Thread(target=_index_memory, daemon=True, name="memory-index").start()
        if settings.market_feed:
            threading.Thread(target=market.run_feed, args=(SessionLocal, settings.market_tick_seconds, stop),
                             daemon=True, name="market-feed").start()
        if prices.real_sources_configured():
            threading.Thread(target=prices.run, args=(SessionLocal, stop), daemon=True, name="real-prices").start()
        threading.Thread(target=_draft_waiting_agreements, daemon=True, name="agreements").start()
        if settings.sebi_feed_url:
            threading.Thread(target=sebi_feed.run_feed, args=(SessionLocal, settings.sebi_feed_url, settings.sebi_feed_seconds, stop),
                             daemon=True, name="sebi-feed").start()
    yield
    stop.set()


app = FastAPI(title="Advisly RIA Platform API", version="1.0.0", description=DESCRIPTION, lifespan=lifespan,
              docs_url="/docs", openapi_url="/openapi.json")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in settings.cors_origins.split(",") if o.strip()],
    allow_methods=["*"], allow_headers=["*"], allow_credentials=True,
)


@app.middleware("http")
async def guard(request: Request, call_next):
    key = request.headers.get("x-api-key")
    if key:
        now = time.monotonic()
        with _hits_lock:
            window = [t for t in _hits[key[:12]] if now - t < 60]
            limited = len(window) >= settings.api_rate_limit_per_minute
            if not limited:
                window.append(now)
            _hits[key[:12]] = window
        if limited:
            return JSONResponse({"detail": "Rate limit exceeded. Try again in a minute."}, status_code=429,
                                headers={"Retry-After": "60"})
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Frame-Options"] = "DENY"
    return response


@app.get("/healthz", tags=["Health"], include_in_schema=False)
def health():
    with engine.connect() as conn:
        conn.execute(text("SELECT 1"))
    return {"status": "ok", "llm": settings.resolved_llm_provider}


for module in (accounts, brokers, core, holdings, kyc, legal, market_api, workflows, platform, advisory_api):
    app.include_router(module.router, prefix="/v1")

_dist = Path(settings.web_dist)


class WebFiles(StaticFiles):
    """The built web client. Fingerprinted assets are cached for a year; pages are re-checked on every visit,
    so a release reaches people on their next page load instead of whenever their browser's guess expires."""

    async def get_response(self, path, scope):  # noqa: ANN001
        response = await super().get_response(path, scope)
        # StaticFiles hands over an OS path, so on Windows (the tunnel host) the separators are backslashes.
        if path.replace("\\", "/").startswith("_next/static/"):
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        else:
            response.headers["Cache-Control"] = "no-cache"
        return response


if _dist.is_dir():
    @app.exception_handler(404)
    async def spa_404(request: Request, exc):  # noqa: ANN001
        if request.url.path.startswith("/v1") or request.url.path in ("/docs", "/openapi.json"):
            return JSONResponse({"detail": getattr(exc, "detail", "Not found.")}, status_code=404)
        return FileResponse(_dist / "404.html", status_code=404)

    @app.get("/favicon.ico", include_in_schema=False)
    def favicon():
        return FileResponse(_dist / "icon.svg", media_type="image/svg+xml")

    app.mount("/", WebFiles(directory=_dist, html=True), name="web")
