#!/usr/bin/env python3
"""Keep a copy of the local data, and put a copy back.

    python scripts/backup.py                    Save a backup now.
    python scripts/backup.py save before-demo   Save one with a label.
    python scripts/backup.py list               Show the backups you have.
    python scripts/backup.py restore latest --yes
    python scripts/backup.py restore 2026-11-17_1230 --yes

A backup is an exact copy of the three Docker volumes (the database, the workflow history and the audit
witness) plus the .env file whose keys the data was encrypted with. They are copied together because the
audit witness has to match the ledger in the database. The stack stops for a few seconds while the copy is
taken, so the copy is consistent, and starts again afterwards.

Backups live in backups/, which git ignores: they hold client data and secrets. Restoring replaces today's
data, so it first saves what is there now under the label "before-restore". The newest 15 backups are kept.
"""
import argparse
import datetime
import json
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
STORE = ROOT / "backups"
PROJECT = "magellan"
VOLUMES = {"database": "dbdata", "workflows": "temporaldata", "witness": "witnessdata"}
SERVICES = ("app", "witness", "temporal", "db")
FALLBACK_IMAGE = "timescale/timescaledb:latest-pg16"
KEEP = 15


def docker(*args: str, **kwargs) -> subprocess.CompletedProcess:
    return subprocess.run(["docker", *args], cwd=ROOT, **kwargs)


def compose(*args: str) -> subprocess.CompletedProcess:
    return docker("compose", "-p", PROJECT, *args, capture_output=True, text=True, timeout=300)


def volume(name: str) -> str:
    return f"{PROJECT}_{name}"


def existing_volumes() -> set[str]:
    out = docker("volume", "ls", "-q", capture_output=True, text=True, timeout=30)
    if out.returncode:
        raise SystemExit("Docker is not running. Start Docker Desktop, then try again.")
    return set(out.stdout.split())


def helper_image() -> str:
    """An image that is already on this machine and has tar, so a backup never needs the network."""
    out = docker("inspect", f"{PROJECT}-db-1", "--format", "{{.Config.Image}}", capture_output=True, text=True, timeout=30)
    return out.stdout.strip() if out.returncode == 0 and out.stdout.strip() else FALLBACK_IMAGE


def running() -> list[str]:
    out = compose("ps", "--services", "--status", "running")
    return [s for s in out.stdout.split() if s in SERVICES]


def backups() -> list[Path]:
    return sorted((p for p in STORE.glob("*") if (p / "info.json").is_file()), key=lambda p: p.name)


def save(label: str = "") -> Path | None:
    """Copies the volumes into a new folder. Returns None when there is no data yet to copy."""
    present = existing_volumes()
    if not any(volume(v) in present for v in VOLUMES.values()):
        print("There is no Advisly data yet, so there is nothing to back up.")
        return None
    stamp = datetime.datetime.now().strftime("%Y-%m-%d_%H%M%S")
    safe = "".join(ch if ch.isalnum() or ch in "-_" else "-" for ch in label.strip())[:40]
    target = STORE / (f"{stamp}_{safe}" if safe else stamp)
    target.mkdir(parents=True)
    image = helper_image()
    was_running = running()
    sizes: dict[str, int] = {}
    try:
        if was_running:
            print("Pausing the app for a consistent copy")
            compose("stop", *was_running)
        for title, name in VOLUMES.items():
            if volume(name) not in present:
                continue
            path = target / f"{name}.tgz"
            with path.open("wb") as out:
                done = docker("run", "--rm", "-v", f"{volume(name)}:/v:ro", "--entrypoint", "tar", image, "czf", "-", "-C", "/v", ".",
                              stdout=out, stderr=subprocess.PIPE, timeout=900)
            if done.returncode or path.stat().st_size == 0:
                raise RuntimeError(f"Copying the {title} failed: {done.stderr.decode(errors='replace').strip()[:300]}")
            sizes[name] = path.stat().st_size
            print(f"  [ok] {title}  {sizes[name] / 1e6:.1f} MB")
        if (ROOT / ".env").is_file():
            shutil.copy2(ROOT / ".env", target / "env.copy")
        (target / "info.json").write_text(json.dumps({
            "taken": datetime.datetime.now().astimezone().isoformat(timespec="seconds"), "label": label, "image": image, "sizes": sizes,
        }, indent=2), encoding="utf-8")
    except BaseException:
        shutil.rmtree(target, ignore_errors=True)
        raise
    finally:
        if was_running:
            compose("start", *reversed(was_running))
            print("App started again")
    for old in backups()[:-KEEP]:
        shutil.rmtree(old, ignore_errors=True)
    print(f"Saved {target.relative_to(ROOT)}")
    return target


def show() -> int:
    found = backups()
    if not found:
        print("No backups yet. Run: python scripts/backup.py")
        return 0
    for p in found:
        info = json.loads((p / "info.json").read_text(encoding="utf-8"))
        size = sum(info.get("sizes", {}).values()) / 1e6
        print(f"  {p.name:<44} {info.get('taken', '')[:16].replace('T', ' ')}  {size:6.1f} MB  {info.get('label', '')}")
    return 0


def restore(name: str, yes: bool) -> int:
    found = backups()
    if not found:
        print("There are no backups to restore.")
        return 1
    matches = [found[-1]] if name == "latest" else [p for p in found if p.name.startswith(name)]
    if len(matches) != 1:
        print(f"'{name}' matches {len(matches)} backups. Run: python scripts/backup.py list")
        return 1
    source = matches[0]
    info = json.loads((source / "info.json").read_text(encoding="utf-8"))
    if not yes:
        print(f"This replaces today's data with the backup taken {info.get('taken', '')[:16].replace('T', ' ')}.")
        print(f"Run it again with --yes to go ahead: python scripts/backup.py restore {source.name} --yes")
        return 1
    if (source / "env.copy").is_file() and (ROOT / ".env").is_file() \
            and (source / "env.copy").read_bytes() != (ROOT / ".env").read_bytes():
        print("Note: .env has changed since this backup. If sign-in or encrypted fields fail afterwards, the keys the")
        print(f"backup was made with are in {source.relative_to(ROOT)}/env.copy. Your .env has not been changed.")
    print("Saving today's data first, so this restore can itself be undone")
    save("before-restore")
    image = info.get("image") or helper_image()
    compose("stop", *SERVICES)
    try:
        for title, vol in VOLUMES.items():
            path = source / f"{vol}.tgz"
            if not path.is_file():
                continue
            docker("volume", "create", volume(vol), capture_output=True, timeout=30)
            with path.open("rb") as data:
                done = docker("run", "--rm", "-i", "-v", f"{volume(vol)}:/v", "--entrypoint", "sh", image, "-c",
                              "find /v -mindepth 1 -delete && tar xzf - -C /v", stdin=data, stderr=subprocess.PIPE, timeout=900)
            if done.returncode:
                print(f"Restoring the {title} failed: {done.stderr.decode(errors='replace').strip()[:300]}")
                print("Today's data is in the newest 'before-restore' backup.")
                return 1
            print(f"  [ok] {title}")
    finally:
        up = compose("up", "-d")
        if up.returncode:
            print(up.stderr.strip()[-400:])
    print(f"Restored {source.name}. The app is starting at http://localhost:8000")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", nargs="?", default="save", choices=("save", "list", "restore"))
    parser.add_argument("name", nargs="?", default="", help="a label when saving; a backup name or 'latest' when restoring")
    parser.add_argument("--yes", action="store_true", help="confirm that a restore may replace today's data")
    args = parser.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if args.command == "list":
        return show()
    if args.command == "restore":
        return restore(args.name or "latest", args.yes)
    save(args.name)
    return 0


if __name__ == "__main__":
    sys.exit(main())
