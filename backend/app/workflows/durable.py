"""Bridge from the onboarding engine to Temporal.

Events are queued on the database session and sent only after it commits, so Temporal
never hears about a change that was rolled back. Sending is fire-and-forget on a background
event loop: if Temporal is down, onboarding still works and the failure is logged.
With TEMPORAL_ADDRESS blank, or the SDK missing, every call here does nothing.
"""
import asyncio
import logging
import threading
import time
from concurrent.futures import Future

from sqlalchemy import event
from sqlalchemy.orm import Session

from ..config import get_settings

log = logging.getLogger(__name__)
_KEY = "durable_events"
RETRY_AFTER_SECONDS = 30


def workflow_id(client_id: str) -> str:
    return f"onboarding-{client_id}"


class _Bridge:
    def __init__(self) -> None:
        self._loop: asyncio.AbstractEventLoop | None = None
        self._client = None
        self._lock = threading.Lock()
        self._down_until = 0.0

    @property
    def enabled(self) -> bool:
        if not get_settings().temporal_address:
            return False
        try:
            import temporalio  # noqa: F401
        except ImportError:
            return False
        return True

    def _run(self, coro) -> Future:
        with self._lock:
            if self._loop is None:
                self._loop = asyncio.new_event_loop()
                threading.Thread(target=self._loop.run_forever, daemon=True, name="temporal-bridge").start()
        return asyncio.run_coroutine_threadsafe(coro, self._loop)

    async def _connect(self):
        if self._client is None:
            from temporalio.client import Client

            s = get_settings()
            self._client = await Client.connect(s.temporal_address, namespace=s.temporal_namespace,
                                              api_key=s.temporal_api_key or None, tls=bool(s.temporal_api_key))
        return self._client

    async def _send(self, item: dict) -> None:
        """Every event uses signal-with-start, so a workflow is created if it does not exist yet
        (for example when Temporal was down when onboarding began)."""
        from temporalio.common import WorkflowIDConflictPolicy

        from .temporal_defs import ClientOnboarding

        s = get_settings()
        client = await self._connect()
        signal = {"start": None, "step": "step_completed", "reopen": "reopened", "finish": "finished"}[item["kind"]]
        args = {"start": [], "step": [item.get("step"), item.get("next_step")], "reopen": [item.get("step")],
                "finish": [item.get("status"), item.get("reason", "")]}[item["kind"]]
        await client.start_workflow(
            ClientOnboarding.run,
            {"client_id": item["client_id"], "firm_id": item["firm_id"],
             "reminder_minutes": s.onboarding_reminder_minutes, "max_reminders": s.onboarding_max_reminders},
            id=workflow_id(item["client_id"]), task_queue=s.temporal_task_queue,
            id_conflict_policy=WorkflowIDConflictPolicy.USE_EXISTING,
            start_signal=signal, start_signal_args=args if signal else [])

    async def _send_all(self, items: list[dict]) -> None:
        """In commit order: a step must never overtake the start of its workflow."""
        for item in items:
            await self._send(item)

    def send(self, items: list[dict]) -> None:
        if time.monotonic() < self._down_until or not items:
            return

        def done(f: Future) -> None:
            if f.exception() is not None:
                self._down_until = time.monotonic() + RETRY_AFTER_SECONDS
                self._client = None
                log.warning("Temporal unavailable, onboarding continues without it: %s", f.exception())

        self._run(self._send_all(items)).add_done_callback(done)

    def describe(self, client_id: str) -> dict | None:
        """The workflow's own view, or None when Temporal is not in use or not reachable."""
        if not self.enabled or time.monotonic() < self._down_until:
            return None

        async def query():
            from .temporal_defs import ClientOnboarding

            client = await self._connect()
            handle = client.get_workflow_handle(workflow_id(client_id))
            info = await handle.describe()
            state = await handle.query(ClientOnboarding.state)
            return {"run_id": info.run_id, "execution_status": info.status.name if info.status else "", **state}

        try:
            return self._run(query()).result(timeout=3)
        except Exception as exc:  # unreachable, or no workflow yet
            log.info("Temporal describe failed: %s", exc)
            return None


bridge = _Bridge()


def queue(db: Session, kind: str, client_id: str, firm_id: str, **data) -> None:
    if bridge.enabled:
        db.info.setdefault(_KEY, []).append({"kind": kind, "client_id": client_id, "firm_id": firm_id, **data})


@event.listens_for(Session, "after_commit")
def _flush(session: Session) -> None:
    bridge.send(session.info.pop(_KEY, []))


@event.listens_for(Session, "after_rollback")
def _drop(session: Session) -> None:
    session.info.pop(_KEY, None)
