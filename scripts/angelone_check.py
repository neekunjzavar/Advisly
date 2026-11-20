"""Check the firm's own Angel One SmartAPI setup end to end. See backend/app/brokers/check.py.

    python scripts/angelone_check.py                                  (from a local backend environment)
    docker compose -p magellan exec app python -m app.brokers.check   (inside the app container)
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

from app.brokers.check import main  # noqa: E402

if __name__ == "__main__":
    raise SystemExit(main())
