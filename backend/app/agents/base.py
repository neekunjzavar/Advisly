"""Agent runtime: a traced run, a roster, and audited access to the LLM gateway."""
import hashlib
import logging
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from typing import Any

from sqlalchemy.orm import Session

from .. import ledger
from ..ledger import canonical
from ..llm.gateway import LLMResult, get_gateway, redact
from ..models import AgentRun

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class AgentSpec:
    key: str
    title: str
    module: str
    purpose: str
    # How far it may act alone: autonomous | human_approval | hard_gate | client_signoff
    authority: str
    uses_llm: bool
    deterministic_core: str


ROSTER: list[AgentSpec] = [
    AgentSpec("orchestrator", "Supervisor", "Orchestration",
              "Runs the daily sweep across research, drift, tax and compliance agents.",
              "autonomous", False, "LangGraph state machine"),
    AgentSpec("ekyc", "e-KYC Agent", "Onboarding",
              "Reads ID documents, checks CKYC and DigiLocker, and runs video IPV.",
              "human_approval", True, "Format checks, name and date matching"),
    AgentSpec("risk_profiler", "SEBI Risk Profiling Agent", "Onboarding",
              "Holds the risk conversation and blocks advice until the client signs off.",
              "client_signoff", True, "Scores and allocation bands"),
    AgentSpec("agreement", "Agreement & Mandate Agent", "Onboarding",
              "Drafts the advisory agreement and AI disclosure, and sends eSign.",
              "client_signoff", True, "Legal template and fee validation"),
    AgentSpec("rebalancer", "Asset Allocation & Rebalancing Agent", "Advisory",
              "Runs daily drift analysis and builds tax-aware rebalancing baskets.",
              "human_approval", False, "Drift, band and lot-selection maths"),
    AgentSpec("research", "Research & Valuation Agent", "Advisory",
              "Parses filings and news, and rescores instrument risk.",
              "autonomous", True, "Quantitative indicators and composite score"),
    AgentSpec("tax_harvester", "Tax-Loss Harvesting Agent", "Advisory",
              "Finds sell opportunities that save tax and keep allocation intact.",
              "human_approval", False, "Income-tax set-off rules"),
    AgentSpec("order_router", "Multi-Broker Order Routing Agent", "Execution",
              "Routes cleared baskets to BSE StAR MF, NSE NMF II, MFU and brokers.",
              "client_signoff", False, "Signed clearance and venue selection"),
    AgentSpec("gatekeeper", "Execution-Advice Segregation Gatekeeper", "Execution",
              "Hard stop on any basket that breaks segregation or readiness rules.",
              "hard_gate", False, "Rule checks with no override"),
    AgentSpec("fee_billing", "Fee Cap & Billing Compliance Agent", "Compliance",
              "Enforces family fee limits, raises invoices and starts collections.",
              "autonomous", False, "Integer fee arithmetic"),
    AgentSpec("audit", "Immutable Audit Logging Agent", "Compliance",
              "Keeps the hash-chained ledger and proves it is intact.",
              "autonomous", False, "SHA-256 chain and Merkle checkpoints"),
    AgentSpec("grievance", "SCORES Grievance Agent", "Compliance",
              "Pulls complaints, classifies them, routes them and drafts the ATR.",
              "human_approval", True, "21-day deadline tracking"),
    AgentSpec("sentinel", "Compliance Sentinel", "Compliance",
              "Sweeps for expiring reviews, missing disclosures and breached deadlines.",
              "autonomous", False, "Obligation checks"),
    AgentSpec("client_comms", "Client Communications Agent", "Advisory",
              "Explains proposals in plain language and blocks non-compliant wording.",
              "human_approval", True, "Prohibited-claims filter"),
    AgentSpec("copilot", "Adviser Copilot", "Advisory",
              "Answers adviser questions from firm data and the rulebook, with sources.",
              "human_approval", True, "Read-only tools"),
]

ROSTER_BY_KEY = {a.key: a for a in ROSTER}


def roster_dicts() -> list[dict]:
    return [asdict(a) for a in ROSTER]


def _redact_tree(value: Any) -> Any:
    """Mask identifiers in every string inside a model's structured answer."""
    if isinstance(value, str):
        return redact(value)
    if isinstance(value, dict):
        return {k: _redact_tree(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_redact_tree(v) for v in value]
    return value


class RunContext:
    def __init__(self, db: Session, firm_id: str, agent: str, run: AgentRun):
        self.db = db
        self.firm_id = firm_id
        self.agent = agent
        self.run = run
        self.gateway = get_gateway()
        self.status = "succeeded"
        self.output: dict = {}
        self._modes: set[str] = set()

    @property
    def actor(self) -> str:
        return f"agent:{self.agent}"

    def step(self, name: str, detail: str = "", **data: Any) -> None:
        """Record one analytical step. The run's step list is a convenience view; the ledger entry is the record."""
        entry = {"at": datetime.now(UTC).isoformat(timespec="seconds"), "name": name, "detail": detail, "data": data}
        self.run.steps = [*self.run.steps, entry]
        ledger.append(self.db, self.firm_id, self.actor, "agent.step", agent=self.agent, subject=self.run.id,
                      payload={"index": len(self.run.steps) - 1, "name": name, "detail": detail, "data": data})

    def audit(self, action: str, subject: str = "", **payload: Any) -> None:
        ledger.append(self.db, self.firm_id, self.actor, action, agent=self.agent, subject=subject, payload=payload)

    def _record_llm(self, purpose: str, system: str, prompt: str | list[dict], result: LLMResult) -> None:
        """Every model call goes into the ledger in full, with personal identifiers masked.

        The SHA-256 of the exact, unmasked input is kept as well, so the original prompt can later be
        proved to be the one used without the ledger holding the identifiers themselves.
        """
        self._modes.add(result.mode)
        self.run.input_tokens += result.input_tokens
        self.run.output_tokens += result.output_tokens
        self.step(f"llm:{purpose}", f"mode={result.mode}", model=result.model)
        if isinstance(prompt, list):
            messages = [{"role": m.get("role", "user"), "content": redact(str(m.get("content", "")))} for m in prompt]
            raw = canonical([system, prompt])
            body: dict[str, Any] = {"messages": messages}
        else:
            raw = canonical([system, prompt])
            body = {"prompt": redact(prompt)}
        response = result.value if isinstance(result.value, (dict, list)) else str(result.value)
        self.audit("llm.call", self.run.id, purpose=purpose, mode=result.mode, model=result.model,
                   system=redact(system), **body,
                   response=_redact_tree(response), error=result.error,
                   input_sha256=hashlib.sha256(raw.encode()).hexdigest(),
                   input_tokens=result.input_tokens, output_tokens=result.output_tokens)

    def llm_json(self, purpose: str, system: str, prompt: str, schema: dict, fallback: Callable[[], dict]) -> dict:
        result = self.gateway.json(system, prompt, schema, fallback)
        self._record_llm(purpose, system, prompt, result)
        return result.value

    def llm_text(self, purpose: str, system: str, prompt: str, fallback: Callable[[], str]) -> str:
        result = self.gateway.text(system, prompt, fallback)
        self._record_llm(purpose, system, prompt, result)
        return result.value

    def llm_chat(self, purpose: str, system: str, messages: list[dict], fallback: Callable[[], str]) -> str:
        result = self.gateway.chat(system, messages, fallback)
        self._record_llm(purpose, system, messages, result)
        return result.value

    def llm_vision(self, purpose: str, system: str, prompt: str, image: bytes, media_type: str, schema: dict,
                   fallback: Callable[[], dict]) -> dict:
        result = self.gateway.vision_json(system, prompt, image, media_type, schema, fallback)
        self._record_llm(purpose, system, prompt, result)
        return result.value

    def _finalise(self, started: float) -> None:
        self.run.status = self.status
        self.run.output = self.output
        self.run.duration_ms = int((time.perf_counter() - started) * 1000)
        if self._modes:
            live = self._modes & {"anthropic", "vllm"}
            self.run.llm_mode = sorted(live)[0] if live else sorted(self._modes)[0]
        # The outcome joins the chain too, so a later edit to the run's output or step list is detectable.
        ledger.append(self.db, self.firm_id, self.actor, "agent.run_completed", agent=self.agent, subject=self.run.id,
                      payload={"status": self.status, "steps": len(self.run.steps), "duration_ms": self.run.duration_ms,
                               "llm_mode": self.run.llm_mode, "output": self.output,
                               "steps_sha256": hashlib.sha256(canonical(self.run.steps).encode()).hexdigest()})


@contextmanager
def run_agent(db: Session, firm_id: str, agent: str, trigger: str = "manual", subject_id: str = "") -> Iterator[RunContext]:
    """Trace one agent run. On failure the business transaction rolls back but the failure is still recorded."""
    run = AgentRun(firm_id=firm_id, agent=agent, trigger=trigger, subject_id=subject_id, steps=[])
    db.add(run)
    db.flush()
    ctx = RunContext(db, firm_id, agent, run)
    started = time.perf_counter()
    try:
        yield ctx
        ctx._finalise(started)
        db.flush()
    except Exception as exc:
        db.rollback()
        log.exception("agent %s failed", agent)
        failed = AgentRun(firm_id=firm_id, agent=agent, trigger=trigger, subject_id=subject_id, status="failed",
                          steps=[{"name": "error", "detail": type(exc).__name__, "data": {}}],
                          duration_ms=int((time.perf_counter() - started) * 1000))
        db.add(failed)
        ledger.append(db, firm_id, f"agent:{agent}", "agent.failed", agent=agent, subject=subject_id,
                      payload={"error": type(exc).__name__})
        db.commit()
        raise
