"""Mutual fund NAVs from AMFI, the official daily source for every Indian scheme. Free and public.

NAVAll.txt lists every scheme as semicolon-separated rows. Two layouts have been used:
  Scheme Code;ISIN Growth;ISIN Reinvestment;Scheme Name;Net Asset Value;Date
  Scheme Code;ISIN Growth;ISIN Reinvestment;Scheme Name;Plan;Option;Net Asset Value;Date
Past NAVs come from mfapi.in, a free mirror of AMFI's history, for charts and research metrics.
"""
from datetime import date, datetime

import httpx

from ..config import get_settings


def configured() -> bool:
    return bool(get_settings().amfi_nav_url)


def _day(text: str) -> date:
    return datetime.strptime(text.strip(), "%d-%b-%Y").date()


def parse(text: str) -> dict[str, tuple[float, date]]:
    """{scheme_code: (nav, nav_date)} for every row with a numeric NAV. Section headings and blanks are skipped."""
    out = {}
    for line in text.splitlines():
        parts = [p.strip() for p in line.split(";")]
        if len(parts) not in (6, 8) or not parts[0].isdigit():
            continue
        try:
            out[parts[0]] = (float(parts[-2]), _day(parts[-1]))
        except ValueError:  # "N.A." NAVs and odd dates
            continue
    return out


def latest(codes: set[str]) -> dict[str, tuple[float, date]]:
    with httpx.Client(timeout=90.0, follow_redirects=True) as http:
        r = http.get(get_settings().amfi_nav_url)
        r.raise_for_status()
    navs = parse(r.text)
    return {c: navs[c] for c in codes if c in navs}


def history(code: str) -> list[tuple[date, float]]:
    """Daily NAVs, oldest first. Empty when no history source is configured."""
    template = get_settings().mf_history_url
    if not template:
        return []
    with httpx.Client(timeout=60.0, follow_redirects=True) as http:
        r = http.get(template.format(code=code))
        r.raise_for_status()
    rows = []
    for row in r.json().get("data", []):
        try:
            rows.append((datetime.strptime(row["date"], "%d-%m-%Y").date(), float(row["nav"])))
        except (KeyError, ValueError):
            continue
    return sorted(rows)


def nav_on(code: str, day: date) -> tuple[date, float] | None:
    """The fund's NAV on a past day, or the last NAV before it. None before the scheme's history starts."""
    rows = [(d, nav) for d, nav in history(code) if d <= day]
    if not rows:
        return None
    d, nav = rows[-1]
    return (d, nav) if (day - d).days <= 10 else None
