"""Outbound partner webhooks, signed with HMAC. Targets are checked to prevent SSRF."""
import hashlib
import hmac
import ipaddress
import json
import logging
import socket
import threading
from urllib.parse import urlparse

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import Webhook

log = logging.getLogger(__name__)
EVENTS = ("proposal.created", "proposal.approved", "proposal.executed", "proposal.blocked", "client.activated")


def is_safe_target(url: str) -> bool:
    parsed = urlparse(url)
    if parsed.scheme != "https" or not parsed.hostname:
        return False
    try:
        addresses = {info[4][0] for info in socket.getaddrinfo(parsed.hostname, None)}
    except socket.gaierror:
        return False
    return all(ipaddress.ip_address(a).is_global for a in addresses)


def signature(secret: str, body: bytes) -> str:
    return hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()


def _deliver(url: str, secret: str, event: str, body: bytes) -> None:
    if not is_safe_target(url):  # re-checked at send time, in case DNS changed
        log.warning("webhook target refused: %s", url)
        return
    try:
        httpx.post(url, content=body, timeout=5, follow_redirects=False, headers={
            "Content-Type": "application/json", "X-Magellan-Event": event, "X-Magellan-Signature": signature(secret, body)})
    except httpx.HTTPError as exc:
        log.warning("webhook delivery failed: %s", exc)


def emit(db: Session, firm_id: str, event: str, data: dict) -> int:
    hooks = db.scalars(select(Webhook).where(Webhook.firm_id == firm_id, Webhook.active.is_(True))).all()
    body = json.dumps({"event": event, "data": data}, default=str).encode()
    targets = [h for h in hooks if event in h.events]
    for hook in targets:
        threading.Thread(target=_deliver, args=(hook.url, hook.secret, event, body), daemon=True).start()
    return len(targets)
