"""The onboarding workflow on a real Temporal test server, with time skipping.

Needs the temporalio package and its downloadable test server, so it runs on Linux CI and in
Docker. It is skipped where the SDK is not installed.
"""
import asyncio
import uuid
from datetime import timedelta

import pytest

temporalio = pytest.importorskip("temporalio")
from temporalio import activity  # noqa: E402
from temporalio.testing import WorkflowEnvironment  # noqa: E402
from temporalio.worker import Worker  # noqa: E402

from app.workflows.temporal_defs import ClientOnboarding  # noqa: E402


def run(coro):
    return asyncio.run(coro)


async def _env_with(calls: list):
    @activity.defn(name="send_onboarding_reminder")
    async def reminder(params: dict) -> str:
        calls.append(("reminder", params["step"], params["count"]))
        return "sent"

    @activity.defn(name="flag_onboarding_stalled")
    async def stalled(params: dict) -> str:
        calls.append(("stalled", params["step"]))
        return "flagged"

    return [reminder, stalled]


def test_quiet_client_gets_reminders_then_an_alert():
    async def go():
        calls: list = []
        async with await WorkflowEnvironment.start_time_skipping() as env:
            queue = f"q-{uuid.uuid4()}"
            async with Worker(env.client, task_queue=queue, workflows=[ClientOnboarding], activities=await _env_with(calls)):
                handle = await env.client.start_workflow(
                    ClientOnboarding.run, {"client_id": "cl_1", "firm_id": "f", "reminder_minutes": 2880, "max_reminders": 3},
                    id="onboarding-cl_1", task_queue=queue)
                await handle.signal(ClientOnboarding.step_completed, args=["segregation", "kyc"])
                await env.sleep(timedelta(days=7))
                state = await handle.query(ClientOnboarding.state)
                assert state["current_step"] == "kyc" and state["stalled"] is True
                assert calls == [("reminder", "kyc", 1), ("reminder", "kyc", 2), ("reminder", "kyc", 3), ("stalled", "kyc")]

                # The client comes back: reminders reset, and finishing ends the workflow.
                await handle.signal(ClientOnboarding.step_completed, args=["kyc", "risk_profile"])
                await env.sleep(timedelta(days=1))
                assert (await handle.query(ClientOnboarding.state))["stalled"] is False
                await handle.signal(ClientOnboarding.finished, args=["completed", ""])
                result = await handle.result()
                assert result["status"] == "completed" and result["completed"] == ["segregation", "kyc"]
    run(go())


def test_active_client_is_not_nagged():
    async def go():
        calls: list = []
        async with await WorkflowEnvironment.start_time_skipping() as env:
            queue = f"q-{uuid.uuid4()}"
            async with Worker(env.client, task_queue=queue, workflows=[ClientOnboarding], activities=await _env_with(calls)):
                handle = await env.client.start_workflow(
                    ClientOnboarding.run, {"client_id": "cl_2", "firm_id": "f", "reminder_minutes": 2880},
                    id="onboarding-cl_2", task_queue=queue)
                for step, nxt in (("segregation", "kyc"), ("kyc", "risk_profile"), ("risk_profile", "risk_signoff")):
                    await env.sleep(timedelta(days=1))
                    await handle.signal(ClientOnboarding.step_completed, args=[step, nxt])
                await handle.signal(ClientOnboarding.finished, args=["blocked", "distribution link found"])
                result = await handle.result()
                assert calls == [] and result["status"] == "blocked"
    run(go())


def test_bridge_does_nothing_without_an_address(db):
    from app.workflows import durable

    assert durable.bridge.enabled is False
    durable.queue(db, "start", "cl_x", "f")
    assert "durable_events" not in db.info


def test_bridge_creates_the_workflow_when_a_step_arrives_first(settings, monkeypatch):
    """Signal-with-start: events in commit order, and a missing workflow is created, not lost."""
    from app.workflows import durable

    async def go():
        calls: list = []
        async with await WorkflowEnvironment.start_time_skipping() as env:
            queue = f"q-{uuid.uuid4()}"
            monkeypatch.setattr(settings, "temporal_task_queue", queue)
            bridge = durable._Bridge()
            bridge._client = env.client
            async with Worker(env.client, task_queue=queue, workflows=[ClientOnboarding], activities=await _env_with(calls)):
                await bridge._send_all([
                    {"kind": "step", "client_id": "cl_9", "firm_id": "f", "step": "segregation", "next_step": "kyc"},
                    {"kind": "step", "client_id": "cl_9", "firm_id": "f", "step": "kyc", "next_step": "risk_profile"},
                ])
                handle = env.client.get_workflow_handle(durable.workflow_id("cl_9"))
                state = await handle.query(ClientOnboarding.state)
                assert state["completed"] == ["segregation", "kyc"] and state["current_step"] == "risk_profile"
                await bridge._send_all([{"kind": "finish", "client_id": "cl_9", "firm_id": "f", "status": "completed"}])
                assert (await handle.result())["status"] == "completed"
    run(go())
