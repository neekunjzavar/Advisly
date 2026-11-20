"""Temporal worker for onboarding. Runs beside the API: python -m app.workflows.temporal_worker"""
import asyncio
import logging
from concurrent.futures import ThreadPoolExecutor

from temporalio.client import Client
from temporalio.worker import Worker

from ..config import get_settings
from .temporal_activities import ACTIVITIES
from .temporal_defs import ClientOnboarding

log = logging.getLogger("magellan.temporal")


async def main() -> None:
    s = get_settings()
    while True:
        try:
            client = await Client.connect(s.temporal_address, namespace=s.temporal_namespace,
                                          api_key=s.temporal_api_key or None, tls=bool(s.temporal_api_key))
            break
        except Exception as exc:  # the server may still be starting
            log.warning("Waiting for Temporal at %s: %s", s.temporal_address, exc)
            await asyncio.sleep(3)
    log.info("Temporal worker polling %s", s.temporal_task_queue)
    with ThreadPoolExecutor(max_workers=4) as pool:
        await Worker(client, task_queue=s.temporal_task_queue, workflows=[ClientOnboarding],
                     activities=ACTIVITIES, activity_executor=pool).run()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    asyncio.run(main())
