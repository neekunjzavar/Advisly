#!/usr/bin/env python3
"""End-to-end check of a running deployment. Standard library only.

    python scripts/smoke.py http://localhost:8000 [--code ACCESS_CODE] [--kong http://localhost:8181]

It changes demo data (runs agents, executes a sandbox basket), so use it on demo instances only.
"""
import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request

passed = failed = 0


def check(name: str, ok: bool, detail: object = "") -> None:
    global passed, failed
    passed += bool(ok)
    failed += not ok
    print(f"  {'PASS' if ok else 'FAIL'}  {name}" + (f"  [{detail}]" if detail != "" else ""))


def call(base: str, path: str, token: str | None = None, body=None, method: str | None = None, headers: dict | None = None):
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(f"{base}{path}", data=data, method=method or ("POST" if data else "GET"))
    request.add_header("Content-Type", "application/json")
    if token:
        request.add_header("Authorization", f"Bearer {token}")
    for key, value in (headers or {}).items():
        request.add_header(key, value)
    try:
        with urllib.request.urlopen(request, timeout=90) as response:
            raw = response.read()
            try:
                return response.status, json.loads(raw or b"{}"), dict(response.headers)
            except ValueError:
                return response.status, {"raw": raw[:200].decode(errors="replace")}, dict(response.headers)
    except urllib.error.HTTPError as error:
        raw = error.read()
        try:
            return error.code, json.loads(raw or b"{}"), dict(error.headers)
        except ValueError:
            return error.code, {"raw": raw[:200].decode(errors="replace")}, dict(error.headers)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("base")
    parser.add_argument("--password", default=os.environ.get("DEMO_PASSWORD", "Magellan@2026"))
    parser.add_argument("--kong", default="")
    args = parser.parse_args()
    base = args.base.rstrip("/")

    def login(role: str) -> str:
        emails = {"adviser": "adviser@northstar.test", "compliance": "compliance@northstar.test", "admin": "admin@northstar.test",
          "client": "priya@northstar.test", "onboarding_client": "kavya@northstar.test", "blocked_client": "rohit@northstar.test"}
        status, data, _ = call(base, "/v1/auth/login", body={"email": emails[role], "password": args.password})
        if status != 200:
            raise SystemExit(f"Cannot sign in as {role}: {status} {data}")
        return data["token"]

    print(f"Target: {base}")
    for _ in range(60):
        try:
            status, data, _ = call(base, "/healthz")
            if status == 200:
                break
        except (urllib.error.URLError, ConnectionError, TimeoutError):
            pass
        time.sleep(1)
    check("health", status == 200, data)

    status, _, _ = call(base, "/v1/auth/demo-login", body={"role": "adviser", "access_code": ""})
    check("one-click demo sign-in is off", status == 404, status)
    status, _, _ = call(base, "/v1/auth/login", body={"email": "nobody@example.com", "password": "wrong-password-1"})
    check("wrong password refused", status == 401, status)

    adviser, compliance, client, blocked_client = (login(r) for r in ("adviser", "compliance", "client", "blocked_client"))
    _, system, _ = call(base, "/v1/system", adviser)
    print(f"  info  router={system['router']} llm={system['llm_provider']}")

    status, sweep, _ = call(base, "/v1/agents/orchestrator/run", adviser, method="POST")
    check("daily sweep completes", status == 200 and "research" in sweep, status)

    _, proposals, _ = call(base, "/v1/proposals", adviser)
    priya = next((p for p in proposals if p["client_name"] == "Priya Nair" and p["kind"] == "rebalance" and p["status"] == "proposed"), None)
    check("drift produced a rebalance proposal", priya is not None)
    if priya:
        status, _, _ = call(base, f"/v1/proposals/{priya['id']}/confirm", client, method="POST")
        check("client cannot confirm before adviser approval", status == 409, status)
        status, _, _ = call(base, f"/v1/proposals/{priya['id']}/approve", adviser, method="POST")
        check("adviser approves", status == 200, status)
        status, _, _ = call(base, f"/v1/proposals/{priya['id']}/confirm", adviser, method="POST")
        check("adviser cannot confirm for the client", status == 403, status)
        status, result, _ = call(base, f"/v1/proposals/{priya['id']}/confirm", client, method="POST")
        check("client confirms and basket executes", result.get("status") == "executed", result.get("status") or result)
        venues = sorted({o["venue"] for o in result.get("orders", [])})
        check("orders routed to venues", bool(venues), ", ".join(venues))
        _, detail, _ = call(base, f"/v1/clients/{priya['client_id']}", client)
        check("portfolio is back inside its bands", detail["drift"] and not detail["drift"]["breached"])

    kapoor = next((p for p in proposals if p["client_name"] == "Rohit Kapoor" and p["status"] == "adviser_approved"), None)
    if kapoor:
        status, result, _ = call(base, f"/v1/proposals/{kapoor['id']}/confirm", blocked_client, method="POST")
        check("segregation gate blocks the Kapoor family", result.get("status") == "blocked" and "SEGREGATION" in result.get("failed", []), result.get("failed"))

    status, billing, _ = call(base, "/v1/agents/fee_billing/run", compliance, method="POST")
    check("billing runs", status == 200, billing)
    _, monitor, _ = call(base, "/v1/fees/families", compliance)
    over = [f for f in monitor["families"] if f["cap"] is not None and f["billed"] > f["cap"]]
    check("no family billed above its limit", not over, over or "")

    status, grievance, _ = call(base, "/v1/agents/grievance/run", compliance, method="POST")
    check("SCORES sync", status == 200, grievance.get("new"))

    status, answer, _ = call(base, "/v1/copilot/ask", adviser, {"question": "What is the fee cap per family?"})
    check("copilot answers", status == 200 and bool(answer.get("answer")), (answer.get("answer") or "")[:70])

    status, verify, _ = call(base, "/v1/audit/verify", compliance)
    check("audit chain intact", verify.get("valid") is True, f"{verify.get('checked')} events")
    status, tamper, _ = call(base, "/v1/audit/tamper-demo", compliance, method="POST")
    check("tampering is detected", tamper.get("detected") is True, tamper.get("verification", {}).get("reason"))

    _, quotes, _ = call(base, "/v1/market/quotes", adviser)
    check("live market feed ticking", bool(quotes.get("last_tick")) and any(q["live"] for q in quotes.get("quotes", [])),
          quotes.get("last_tick"))
    call(base, "/v1/audit/checkpoints", compliance, method="POST")
    status, anchors, _ = call(base, "/v1/audit/anchors", compliance)
    check("checkpoints anchored outside the database", status == 200 and anchors.get("valid") is True
          and anchors.get("anchored", 0) >= 1, f"{anchors.get('backend')} {anchors.get('anchored')}/{anchors.get('checkpoints')}")
    check("onboarding runs on Temporal", system.get("workflows") == "temporal", system.get("workflows"))
    check("memory uses a real embedding model", str(system.get("embeddings", "")).startswith("model:"), system.get("embeddings"))
    check("OCR and face recognition installed", system.get("ocr") is True and system.get("face_recognition") is True)

    status, spec, _ = call(base, "/openapi.json")
    check("OpenAPI published", status == 200, f"{len(spec.get('paths', {}))} paths")

    status, page, headers = call(base, "/login/")
    check("web client served", status == 200 and "raw" in page, status)

    if args.kong:
        kong = args.kong.rstrip("/")
        status, _, headers = call(kong, "/v1/auth/config")
        lowered = {k.lower(): v for k, v in headers.items()}
        check("API reachable through Kong", status == 200 and "x-request-id" in lowered, lowered.get("x-request-id", ""))
        check("Kong applies rate limiting", "x-ratelimit-limit-minute" in lowered or "ratelimit-limit" in lowered, lowered.get("ratelimit-limit", ""))

    print(f"\n{passed} passed, {failed} failed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
