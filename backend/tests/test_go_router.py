"""Runs the real Go binary, so that Python and Go must agree byte for byte on clearances.

Skipped when GO_ROUTER_BIN is not set. CI builds the binary and sets it.
"""
import os
import socket
import subprocess
import time

import httpx
import pytest

from app.config import get_settings
from app.security import sign_clearance

BIN = os.environ.get("GO_ROUTER_BIN")
pytestmark = pytest.mark.skipif(not BIN, reason="GO_ROUTER_BIN not set")

LEGS = [
    {"leg_id": "leg_1", "side": "sell", "code": "KOT-MC-D", "amount": 250000.0, "kind": "mutual_fund"},
    {"leg_id": "leg_2", "side": "buy", "code": "LT", "amount": 1234.56, "kind": "equity"},
    # Amounts whose paise value sits exactly on a rounding boundary in floating point.
    {"leg_id": "leg_3", "side": "buy", "code": "GOLDBEES", "amount": 0.285, "kind": "gold"},
    {"leg_id": "leg_4", "side": "buy", "code": "GOLDBEES", "amount": 1005.125, "kind": "gold"},
]


@pytest.fixture(scope="module")
def router_url():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    env = {**os.environ, "CLEARANCE_SECRET": get_settings().clearance_secret, "ROUTER_ADDR": f"127.0.0.1:{port}"}
    process = subprocess.Popen([BIN], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    url = f"http://127.0.0.1:{port}"
    try:
        for _ in range(50):
            try:
                if httpx.get(f"{url}/healthz", timeout=1).status_code == 200:
                    break
            except httpx.HTTPError:
                time.sleep(0.1)
        yield url
    finally:
        process.terminate()
        process.wait(timeout=5)


def post(url, basket_id, token, legs):
    return httpx.post(f"{url}/v1/baskets", json={"basket_id": basket_id, "clearance": token, "legs": legs}, timeout=5)


def test_go_accepts_python_clearance(router_url):
    r = post(router_url, "b1", sign_clearance("b1", "c1", LEGS), LEGS)
    assert r.status_code == 200, r.text
    assert [x["status"] for x in r.json()["results"]] == ["filled"] * len(LEGS)


def test_go_rejects_changed_amount(router_url):
    token = sign_clearance("b2", "c1", LEGS)
    changed = [{**LEGS[0], "amount": 9_999_999.0}, *LEGS[1:]]
    r = post(router_url, "b2", token, changed)
    assert r.status_code == 403 and "changed" in r.json()["error"]


def test_go_rejects_no_clearance(router_url):
    assert post(router_url, "b3", "", LEGS).status_code == 403


def test_go_rejects_wrong_secret(router_url, monkeypatch):
    monkeypatch.setattr(get_settings(), "clearance_secret", "attacker-secret")
    token = sign_clearance("b4", "c1", LEGS)
    monkeypatch.undo()
    r = post(router_url, "b4", token, LEGS)
    assert r.status_code == 403 and "signature" in r.json()["error"]


def test_go_retry_returns_same_acknowledgement(router_url):
    token = sign_clearance("b5", "c1", LEGS)
    first = post(router_url, "b5", token, LEGS).json()["results"]
    assert post(router_url, "b5", token, LEGS).json()["results"] == first
