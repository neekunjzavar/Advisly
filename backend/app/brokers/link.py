"""Connecting a client's Angel One account, and keeping their holdings in step with it.

While connected, the client's holdings and cash come from Angel One: each sync replaces the synced lots with what
the account holds now (priced live from NSE like every other holding), and the cash with the account's available
funds. Holdings the client had entered by hand are set aside (kept, not counted) so nothing is counted twice, and
come back if they disconnect. Clients who never connect are unaffected.
"""
import secrets
from datetime import date, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import ledger, prices
from ..models import BrokerLink, CashBalance, Client, Lot, utcnow
from ..security import decrypt_field, encrypt_field
from . import angelone

IST = timedelta(hours=5, minutes=30)


def link_for(db: Session, client_id: str) -> BrokerLink | None:
    return db.scalar(select(BrokerLink).where(BrokerLink.client_id == client_id, BrokerLink.broker == "angelone")
                     .order_by(BrokerLink.created_at.desc()).limit(1))


def by_state(db: Session, state: str) -> BrokerLink | None:
    return db.scalar(select(BrokerLink).where(BrokerLink.state == state)) if state else None


def payload(db: Session, client: Client) -> dict:
    link = link_for(db, client.id)
    live = link is not None and link.status in ("connected", "expired")
    expired = live and link.expires_at is not None and link.expires_at <= utcnow()
    synced = db.scalars(select(Lot).where(Lot.client_id == client.id, Lot.source == "angelone", Lot.active.is_(True))).all()
    aside = db.scalars(select(Lot).where(Lot.client_id == client.id, Lot.active.is_(False))).all()
    return {
        "available": angelone.configured(),
        "status": ("expired" if expired else link.status) if live else "not_connected",
        "account": link.account_ref if live else None,
        "connected_at": link.connected_at.isoformat() + "Z" if live and link.connected_at else None,
        "last_synced_at": link.last_synced_at.isoformat() + "Z" if live and link.last_synced_at else None,
        "last_error": link.last_error if live else "",
        "holdings_synced": len(synced),
        "set_aside": len(aside),
    }


def start(db: Session, client: Client, return_to: str) -> str:
    """The Angel One sign-in URL for this client. The state value ties the return trip to them, once."""
    if not angelone.configured():
        raise HTTPException(503, "Connecting Angel One is not switched on for this installation yet.")
    link = link_for(db, client.id)
    if link is None or link.status == "disconnected":
        link = BrokerLink(client_id=client.id)
        db.add(link)
    link.state = secrets.token_urlsafe(24)
    link.return_to = return_to[:300]
    if link.status != "connected":
        link.status = "pending"
    db.commit()
    return angelone.publisher_login_url(link.state)


def _midnight_ist() -> datetime:
    """Angel One sessions end at midnight, India time. Stored in UTC like every other time."""
    now_ist = utcnow() + IST
    return datetime.combine(now_ist.date() + timedelta(days=1), datetime.min.time()) - IST


def complete(db: Session, state: str, auth_token: str, client_factory=None) -> BrokerLink:
    """Angel One sent the client back with a session token: store it (encrypted) and bring their holdings in."""
    link = by_state(db, state)
    if link is None or not auth_token:
        raise HTTPException(400, "This Angel One sign-in link has expired. Start again from your Investments page.")
    link.state = ""  # one use only
    api = (client_factory or angelone.Client)(auth_token)
    try:
        profile = api.profile()
    finally:
        api.close()
    first_time = link.status != "connected"
    link.token = encrypt_field(auth_token)
    link.expires_at = _midnight_ist()
    code = profile.get("client_code", "")
    link.account_ref = f"{code[:2]}{'•' * max(0, len(code) - 4)}{code[-2:]}" if len(code) > 4 else code
    link.status = "connected"
    link.connected_at = link.connected_at or utcnow()
    client = db.get(Client, link.client_id)
    if first_time:
        _set_aside_manual(db, client, link)
        ledger.append(db, client.firm_id, f"client:{client.id}", "broker.connected", subject=client.id,
                      payload={"broker": "angelone", "account": link.account_ref})
    db.flush()
    sync(db, client, link, client_factory)
    return link


def _set_aside_manual(db: Session, client: Client, link: BrokerLink) -> None:
    for lot in db.scalars(select(Lot).where(Lot.client_id == client.id, Lot.source != "angelone", Lot.active.is_(True))):
        lot.active = False
    cash = db.get(CashBalance, client.id)
    link.manual_cash = cash.amount if cash else 0.0


def sync(db: Session, client: Client, link: BrokerLink | None = None, client_factory=None) -> dict:
    """Replace the synced holdings and cash with what the Angel One account holds right now."""
    link = link or link_for(db, client.id)
    if link is None or link.status not in ("connected", "expired"):
        raise HTTPException(409, "Connect your Angel One account first.")
    if link.expires_at is not None and link.expires_at <= utcnow():
        link.status = "expired"
        db.commit()
        raise HTTPException(409, "Your Angel One session ended at midnight. Connect again to refresh your holdings.")
    api = (client_factory or angelone.Client)(decrypt_field(link.token))
    try:
        held = api.holdings() + api.todays_buys()
        cash = api.available_cash()
    except angelone.AngelOneError as exc:
        link.last_error = str(exc)
        if "session has ended" in str(exc):
            link.status = "expired"
        db.commit()
        raise HTTPException(502, str(exc)) from exc
    finally:
        api.close()

    for lot in db.scalars(select(Lot).where(Lot.client_id == client.id, Lot.source == "angelone")):
        db.delete(lot)
    db.flush()
    added, skipped = 0, []
    by_isin = None
    for h in held:
        try:
            ins = prices.ensure_listed(db, h.symbol)
        except HTTPException:
            # BSE symbols differ from NSE ones: find the same security by ISIN in NSE's list.
            if by_isin is None:
                try:
                    by_isin = {e["isin"]: s for s, e in prices.listed().items() if e.get("isin")}
                except Exception:
                    by_isin = {}
            nse_symbol = by_isin.get(h.isin)
            try:
                ins = prices.ensure_listed(db, nse_symbol) if nse_symbol else None
            except HTTPException:
                ins = None
        if ins is None:
            skipped.append(h.symbol)
            continue
        db.add(Lot(firm_id=client.firm_id, client_id=client.id, instrument_id=ins.id, quantity=h.quantity,
                   unit_cost=h.average_price or ins.last_price, acquired_on=date.today(), source="angelone"))
        added += 1
    row = db.get(CashBalance, client.id)
    if row is None:
        db.add(CashBalance(client_id=client.id, amount=cash))
    else:
        row.amount = cash
    link.last_synced_at, link.last_error, link.status = utcnow(), "", "connected"
    ledger.append(db, client.firm_id, f"client:{client.id}", "broker.synced", subject=client.id,
                  payload={"broker": "angelone", "holdings": added, "skipped": skipped, "cash": cash})
    db.commit()
    return {"holdings": added, "skipped": skipped, "cash": cash}


def disconnect(db: Session, client: Client) -> None:
    """Forget the session, remove the synced holdings, and bring back what the client had entered by hand."""
    link = link_for(db, client.id)
    if link is None or link.status == "disconnected":
        raise HTTPException(409, "No Angel One account is connected.")
    for lot in db.scalars(select(Lot).where(Lot.client_id == client.id, Lot.source == "angelone")):
        db.delete(lot)
    for lot in db.scalars(select(Lot).where(Lot.client_id == client.id, Lot.active.is_(False))):
        lot.active = True
    row = db.get(CashBalance, client.id)
    if link.manual_cash is not None:
        if row is None:
            db.add(CashBalance(client_id=client.id, amount=link.manual_cash))
        else:
            row.amount = link.manual_cash
    link.status, link.token, link.state, link.expires_at = "disconnected", "", "", None
    ledger.append(db, client.firm_id, f"client:{client.id}", "broker.disconnected", subject=client.id,
                  payload={"broker": "angelone"})
    db.commit()
