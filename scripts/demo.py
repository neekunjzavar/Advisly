#!/usr/bin/env python3
"""Run the live demo from this laptop.

    python scripts/demo.py check     Is everything ready? Changes nothing.
    python scripts/demo.py start     Start the full stack and load the AI model.
    python scripts/demo.py reset     Wipe demo data and start fresh. Saves a backup first (scripts/backup.py).
    python scripts/demo.py stop      Shut the stack down.

It uses Docker for the real stack: PostgreSQL, the Go router and Kong. All data is synthetic.
"""
import argparse
import json
import os
import shutil
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PROJECT = "magellan"
APP = "http://localhost:8000"
OLLAMA = "http://localhost:11434"
MODEL = "llama3.1:8b"
PORTS = {8000: "web app", 8181: "Kong"}


def get(url: str, timeout: float = 3.0):
    with urllib.request.urlopen(url, timeout=timeout) as response:
        return json.load(response)


def line(ok: bool, name: str, detail: str = "") -> bool:
    print(f"  [{'ok' if ok else 'NO'}] {name}{'  ' + detail if detail else ''}")
    return ok


def docker(*args: str, timeout: int = 900, capture: bool = False) -> subprocess.CompletedProcess:
    return subprocess.run(["docker", *args], cwd=ROOT, timeout=timeout, capture_output=capture, text=True, errors="replace")


def compose(*args: str, timeout: int = 900) -> subprocess.CompletedProcess:
    return docker("compose", "-p", PROJECT, *args, timeout=timeout)


def docker_up() -> bool:
    try:
        return docker("version", "--format", "{{.Server.Version}}", timeout=15, capture=True).returncode == 0
    except (subprocess.TimeoutExpired, FileNotFoundError):
        return False


def ollama_up() -> bool:
    try:
        get(f"{OLLAMA}/api/version")
        return True
    except (urllib.error.URLError, OSError, ValueError):
        return False


def model_present(name: str = MODEL) -> bool:
    try:
        return any(m["name"].split(":")[0] == name.split(":")[0] and (":" not in name or m["name"] == name)
                   for m in get(f"{OLLAMA}/api/tags")["models"])
    except (urllib.error.URLError, OSError, ValueError, KeyError):
        return False


def model_loaded() -> bool:
    try:
        return any(m["name"] == MODEL for m in get(f"{OLLAMA}/api/ps")["models"])
    except (urllib.error.URLError, OSError, ValueError, KeyError):
        return False


def app_up() -> bool:
    try:
        return get(f"{APP}/healthz").get("status") == "ok"
    except (urllib.error.URLError, OSError, ValueError):
        return False


def port_free(port: int) -> bool:
    with socket.socket() as s:
        s.settimeout(0.5)
        return s.connect_ex(("127.0.0.1", port)) != 0


def wait_for(test, seconds: int, what: str) -> bool:
    print(f"  ... waiting for {what}", flush=True)
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if test():
            return True
        time.sleep(2)
    return False


def ensure_docker() -> bool:
    if docker_up():
        return True
    print("  ... starting Docker Desktop", flush=True)
    try:
        docker("desktop", "start", "--timeout", "200", timeout=220, capture=True)
    except (subprocess.TimeoutExpired, FileNotFoundError):
        pass
    return wait_for(docker_up, 120, "the Docker engine")


def ensure_ollama() -> bool:
    if ollama_up():
        return True
    binary = shutil.which("ollama")
    if binary is None:
        return False
    flags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
    subprocess.Popen([binary, "serve"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=flags)
    return wait_for(ollama_up, 30, "Ollama")


def check() -> int:
    print("Readiness check")
    ready = True
    ready &= line(docker_up(), "Docker engine", "" if docker_up() else "demo.py start will try to start it")
    ok = ollama_up()
    ready &= line(ok, "Ollama running", "" if ok else "start Ollama")
    ok = model_present()
    ready &= line(ok, f"Model {MODEL} installed", "" if ok else f"run: ollama pull {MODEL}")
    running = app_up()
    if running:
        line(True, "Demo stack", "running")
        line(model_loaded(), "Model loaded", "")
    else:
        for port, name in PORTS.items():
            free = port_free(port)
            ready &= line(free, f"Port {port} free for {name}")
    print("\nReady." if ready else "\nNot ready. Fix the items marked NO.")
    return 0 if ready else 1


def status_report() -> None:
    token = json.load(urllib.request.urlopen(urllib.request.Request(
        f"{APP}/v1/auth/login", data=json.dumps({"email": "adviser@northstar.test",
                                                 "password": os.environ.get("DEMO_PASSWORD", "Magellan@2026")}).encode(),
        headers={"Content-Type": "application/json"}), timeout=10))["token"]
    request = urllib.request.Request(f"{APP}/v1/system", headers={"Authorization": f"Bearer {token}"})
    system = json.load(urllib.request.urlopen(request, timeout=10))
    line(system["router"] == "go", "Go router", system["router"])
    line(system["llm_available"], "AI model", f"{system['llm_provider']} / {system['llm_model']}")
    line(system.get("workflows") == "temporal", "Temporal", "http://localhost:8233")
    line(system.get("audit_anchor") not in (None, "none"), "Audit witness", system.get("audit_anchor", ""))
    line(str(system.get("embeddings", "")).startswith("model:"), "Embeddings", system.get("embeddings", ""))
    line(bool(system.get("market_feed")), "Live market feed")
    line(bool(system.get("ocr")) and bool(system.get("face_recognition")), "OCR and face recognition")


def ensure_secrets() -> None:
    """Random secrets in .env (git-ignored), made once, so nothing runs on shared defaults."""
    import base64
    import secrets

    env = ROOT / ".env"
    wanted = {
        "JWT_SECRET": lambda: secrets.token_urlsafe(48),
        "CLEARANCE_SECRET": lambda: secrets.token_urlsafe(48),
        "FIELD_ENCRYPTION_KEY": lambda: base64.urlsafe_b64encode(secrets.token_bytes(32)).decode(),
        "WITNESS_TOKEN": lambda: secrets.token_urlsafe(32),
    }
    text = env.read_text(encoding="utf-8") if env.exists() else "# Made by scripts/demo.py. Keep private; never commit.\n"
    have = {line.split("=", 1)[0] for line in text.splitlines() if "=" in line}
    missing = [f"{name}={make()}" for name, make in wanted.items() if name not in have]
    if missing:
        env.write_text(text.rstrip("\n") + "\n" + "\n".join(missing) + "\n", encoding="utf-8")
        print(f"  [ok] Secrets written to {env}")


def start(open_browser: bool) -> int:
    print("Starting the demo")
    ensure_secrets()
    if not line(ensure_docker(), "Docker engine"):
        print("\nOpen Docker Desktop, wait until it says running, and try again.")
        return 1
    if not line(ensure_ollama(), "Ollama"):
        print("\nStart Ollama, or the demo will run on deterministic fallbacks.")
    if not model_present():
        print(f"\nModel missing. Run: ollama pull {MODEL}")
    if compose("up", "--build", "-d").returncode != 0:
        print("\nThe stack failed to start. See the messages above.")
        return 1
    if not line(wait_for(app_up, 120, "the app"), "App"):
        print("\nThe app did not come up. Run: docker compose -p magellan logs app")
        return 1
    line(wait_for(model_loaded, 150, "the AI model to load"), "Model loaded")
    time.sleep(20)  # the app is warming the model up; let it finish before anyone is watching
    status_report()
    print(f"\nOpen {APP}   API reference: {APP}/docs")
    print("Script: docs/DEMO_SCRIPT.md")
    if open_browser:
        webbrowser.open(APP)
    return 0


def reset(open_browser: bool, keep_copy: bool = True) -> int:
    # A reset deletes every account and record made by hand, so it keeps a copy first. If the copy cannot be
    # taken, nothing is wiped.
    if keep_copy:
        import backup
        print("Backing up before the wipe (undo with: python scripts/backup.py restore latest --yes)")
        try:
            backup.save("before-reset")
        except (Exception, SystemExit) as error:
            print(f"\nThe backup failed, so nothing was wiped: {error}")
            print("To wipe without a backup: python scripts/demo.py reset --no-backup")
            return 1
    print("Wiping demo data")
    compose("down", "-v", timeout=120)
    return start(open_browser)


def stop() -> int:
    print("Stopping the demo")
    return compose("down", timeout=120).returncode


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=("check", "start", "reset", "stop"))
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--no-backup", action="store_true", help="reset without first saving a copy of the data")
    args = parser.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if args.command == "check":
        return check()
    if args.command == "stop":
        return stop()
    if args.command == "start":
        return start(not args.no_browser)
    return reset(not args.no_browser, keep_copy=not args.no_backup)


if __name__ == "__main__":
    sys.exit(main())
