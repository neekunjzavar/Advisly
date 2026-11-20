"""Push notifications to the mobile app, through Expo's push service.

Phones register an Expo push token with `POST /v1/me/devices`. When something needs a person's
attention (a proposal to confirm, an agreement to sign, an identity decision), `notify_users`
queues a message. It is sent only after the database transaction commits, on a background thread,
so a rolled-back change never notifies anyone and a slow push service never slows a request.
Every message is also written to the outbox table.
"""
import logging
import re
import threading

import httpx
from sqlalchemy import event, select
from sqlalchemy.orm import Session

from .config import get_settings
from .models import Client, DeviceToken, OutboxMessage, User

log = logging.getLogger("magellan.push")
EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send"
TOKEN_RE = re.compile(r"^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,}\]$")
_KEY = "magellan_push"


def valid_token(token: str) -> bool:
    return bool(TOKEN_RE.match(token))


def notify_users(db: Session, user_ids: list[str], title: str, body: str, data: dict | None = None) -> int:
    """Queue a notification to every device of these users. Returns how many devices it will reach."""
    if not user_ids:
        return 0
    tokens = db.scalars(select(DeviceToken.token).where(DeviceToken.user_id.in_(user_ids))).all()
    for user_id in user_ids:
        db.add(OutboxMessage(channel="push", to=user_id, subject=title, body=body, delivered=False))
    if tokens and get_settings().push_enabled:
        db.info.setdefault(_KEY, []).extend(
            {"to": t, "title": title, "body": body, "data": data or {}, "sound": "default"} for t in tokens)
    return len(tokens)


def notify_client(db: Session, client_id: str, title: str, body: str, data: dict | None = None) -> int:
    users = db.scalars(select(User.id).where(User.client_id == client_id, User.role == "client")).all()
    return notify_users(db, list(users), title, body, {"client_id": client_id, **(data or {})})


def notify_adviser(db: Session, client_id: str, title: str, body: str, data: dict | None = None) -> int:
    client = db.get(Client, client_id)
    if client is None or not client.adviser_id:
        return 0
    return notify_users(db, [client.adviser_id], title, body, {"client_id": client_id, **(data or {})})


def send(messages: list[dict]) -> None:
    """Deliver through Expo. Failures are logged; the outbox already holds the record."""
    try:
        for start in range(0, len(messages), 100):  # Expo accepts up to 100 messages a request
            response = httpx.post(EXPO_PUSH_URL, json=messages[start:start + 100], timeout=10,
                                  headers={"Accept": "application/json", "Content-Type": "application/json"})
            response.raise_for_status()
    except Exception as exc:
        log.warning("push delivery failed: %s", exc)


@event.listens_for(Session, "after_commit")
def _after_commit(session: Session) -> None:
    pending = session.info.pop(_KEY, None)
    if pending:
        threading.Thread(target=send, args=(pending,), daemon=True, name="push-send").start()


@event.listens_for(Session, "after_rollback")
def _after_rollback(session: Session) -> None:
    session.info.pop(_KEY, None)
