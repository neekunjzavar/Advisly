"""SEBI's public RSS feed: circulars, regulations, press releases and orders, live from sebi.gov.in.

This is a real external source, not a simulator. SEBI publishes the feed for anyone to read, so it needs
no licence or key. Items that concern investment advisers become compliance alerts for a person to read.
"""
import hashlib
import logging
import re
import threading
from datetime import datetime

import httpx
from defusedxml import ElementTree
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import ComplianceAlert, Firm, RegulatoryUpdate, utcnow

log = logging.getLogger("magellan.sebi")
SOURCE = "SEBI RSS (sebi.gov.in)"
USER_AGENT = "AdvislySandbox/1.0 (regulatory feed reader)"

# The section of sebi.gov.in an item's link points into tells what kind of document it is.
CATEGORIES = [
    ("/legal/master-circulars/", "Master circular"),
    ("/legal/circulars/", "Circular"),
    ("/legal/regulations/", "Regulation"),
    ("/legal/guidelines/", "Guidelines"),
    ("/reports-and-statistics/", "Report"),
    ("/enforcement/", "Enforcement order"),
    ("/media-and-notifications/press-releases/", "Press release"),
    ("/sebi_data/", "Notice"),
]

# Wording that marks an item as something an investment adviser should read.
RELEVANT = re.compile(
    r"investment advis|\bRIAs?\b|research analyst|\bKYC\b|know your client|mutual fund|portfolio manag|"
    r"\bAIF|alternative investment|intermediar|cyber ?security|grievance|\bSCORES\b|online dispute|\bODR\b|"
    r"\bfinfluencer|unregistered|fee|investor charter|outsourc|algo",
    re.IGNORECASE,
)
_lock = threading.Lock()


def categorise(link: str) -> str:
    return next((label for part, label in CATEGORIES if part in link), "Update")


def is_relevant(title: str, category: str) -> bool:
    return category in ("Circular", "Master circular", "Regulation", "Guidelines") and bool(RELEVANT.search(title)) \
        or (category == "Press release" and bool(re.search(r"investment advis|research analyst", title, re.I)))


def _published(text: str) -> datetime | None:
    for fmt in ("%d %b, %Y %z", "%d %b %Y %H:%M:%S %z", "%d %b %Y %H:%M:%S", "%a, %d %b %Y %H:%M:%S %z"):
        try:
            return datetime.strptime(text.strip(), fmt).replace(tzinfo=None)
        except ValueError:
            continue
    return None


def parse(xml: bytes) -> list[dict]:
    """Items from SEBI's RSS document. defusedxml refuses entity tricks in the external document."""
    root = ElementTree.fromstring(xml)
    items = []
    for node in root.iter("item"):
        title = (node.findtext("title") or "").strip()
        link = (node.findtext("link") or "").strip()
        if not title or not link.startswith("https://www.sebi.gov.in/"):
            continue
        category = categorise(link)
        items.append({"title": title, "link": link, "category": category, "relevant": is_relevant(title, category),
                      "published_at": _published(node.findtext("pubDate") or "")})
    return items


def fetch(url: str, timeout: float = 15.0) -> list[dict]:
    response = httpx.get(url, timeout=timeout, follow_redirects=True, headers={"User-Agent": USER_AGENT})
    response.raise_for_status()
    return parse(response.content)


def refresh(db: Session, url: str, fetcher=None) -> dict:
    """Store new items and raise an alert in every firm for each new item that concerns advisers."""
    with _lock:
        items = (fetcher or fetch)(url)
        known = set(db.scalars(select(RegulatoryUpdate.link)).all())
        new = [i for i in items if i["link"] not in known]
        firms = db.scalars(select(Firm.id)).all()
        for item in new:
            update = RegulatoryUpdate(link=item["link"], title=item["title"], category=item["category"],
                                      relevant=item["relevant"], published_at=item["published_at"], source=SOURCE)
            db.add(update)
            if item["relevant"]:
                code = "sebi_" + hashlib.sha256(item["link"].encode()).hexdigest()[:20]
                for firm_id in firms:
                    db.add(ComplianceAlert(firm_id=firm_id, code=code, severity="medium",
                                           message=f"New SEBI {item['category'].lower()} to review: {item['title']} ({item['link']})"))
        db.flush()
        return {"fetched": len(items), "new": len(new), "relevant_new": sum(1 for i in new if i["relevant"]),
                "at": utcnow().isoformat(timespec="seconds")}


def run_feed(session_factory, url: str, every_seconds: int, stop: threading.Event) -> None:
    """Poll the feed in the background. SEBI's feed says it updates hourly."""
    while not stop.is_set():
        try:
            with session_factory() as db:
                result = refresh(db, url)
                db.commit()
                log.info("SEBI feed: %s new of %s", result["new"], result["fetched"])
        except Exception as exc:  # offline or the site is down: try again next time
            log.warning("SEBI feed not refreshed: %s", exc)
        stop.wait(every_seconds)
