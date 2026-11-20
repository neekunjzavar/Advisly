"""Temporal workflow for client onboarding.

Onboarding can take days: a client verifies identity today, answers the risk questions
tomorrow and signs next week. This workflow follows each client through those days with
durable timers. When a client goes quiet, it sends a reminder; after several, it raises an
alert for the adviser. The database stays the record of which step a client is on; the
workflow receives a signal after each committed change.

This module is loaded inside Temporal's deterministic sandbox, so it imports nothing from
the app. Activities are called by name and live in `temporal_activities`.
"""
from datetime import timedelta

from temporalio import workflow
from temporalio.common import RetryPolicy

WORKFLOW_NAME = "ClientOnboarding"
RETRY = RetryPolicy(initial_interval=timedelta(seconds=5), maximum_attempts=10)


@workflow.defn(name=WORKFLOW_NAME)
class ClientOnboarding:
    def __init__(self) -> None:
        self._completed: list[str] = []
        self._current = "segregation"
        self._status = "running"
        self._reason = ""
        self._reminders = 0
        self._stalled = False
        self._changes = 0

    @workflow.signal
    def step_completed(self, step: str, next_step: str) -> None:
        if step not in self._completed:
            self._completed.append(step)
        self._current = next_step
        self._changes += 1

    @workflow.signal
    def reopened(self, step: str) -> None:
        self._completed = [s for s in self._completed if s != step]
        self._current = step
        self._changes += 1

    @workflow.signal
    def finished(self, status: str, reason: str) -> None:
        self._status = status
        self._reason = reason
        self._changes += 1

    @workflow.query
    def state(self) -> dict:
        return {"status": self._status, "current_step": self._current, "completed": list(self._completed),
                "reminders_sent": self._reminders, "stalled": self._stalled, "reason": self._reason}

    @workflow.run
    async def run(self, params: dict) -> dict:
        wait = timedelta(minutes=float(params.get("reminder_minutes", 2880)))
        max_reminders = int(params.get("max_reminders", 3))
        while self._status == "running":
            seen = self._changes
            if self._stalled:
                await workflow.wait_condition(lambda seen=seen: self._changes > seen)
            else:
                try:
                    await workflow.wait_condition(lambda seen=seen: self._changes > seen, timeout=wait)
                    self._reminders = 0
                    continue
                except TimeoutError:
                    pass
                self._reminders += 1
                await workflow.execute_activity(
                    "send_onboarding_reminder",
                    {"client_id": params["client_id"], "step": self._current, "count": self._reminders},
                    start_to_close_timeout=timedelta(seconds=30), retry_policy=RETRY)
                if self._reminders >= max_reminders:
                    self._stalled = True
                    await workflow.execute_activity(
                        "flag_onboarding_stalled", {"client_id": params["client_id"], "step": self._current},
                        start_to_close_timeout=timedelta(seconds=30), retry_policy=RETRY)
            if self._changes > seen:
                self._stalled = False
                self._reminders = 0
        return self.state()
