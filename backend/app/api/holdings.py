"""A client's own record of what they hold, their cash, and their monthly finances and goals.

In production, holdings arrive from a Consolidated Account Statement (CAMS, KFintech, NSDL, CDSL) or
the Account Aggregator network. Here a client declares them by hand or imports a sandbox statement.
Everything a client declares is written to the audit ledger, and their adviser is told.
"""
from datetime import date, datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import ledger, push, trading
from ..agents import memory
from ..config import get_settings
from ..db import get_db
from ..models import (
    CashBalance,
    Client,
    ClientFinances,
    Instrument,
    Lot,
    PriceTick,
    utcnow,
)
from ..portfolio import (
    client_cash,
    client_lots,
    drift_report,
    latest_profile,
    valuation,
)
from ..security import Principal, get_client_scoped, get_principal

router = APIRouter()
MAX_AMOUNT = 1_000_000_000  # ₹100 crore: a typing-error guard, not a business limit
OLD_PURCHASE_DAYS = 3 * 365  # beyond this, a corporate action has probably changed the share count


def _not_from_broker(db: Session, client: Client) -> None:
    """While an Angel One account supplies the holdings and cash, they are changed there, not here."""
    from ..brokers.link import link_for

    link = link_for(db, client.id)
    if link is not None and link.status in ("connected", "expired"):
        raise HTTPException(409, "Holdings and cash come from Angel One while it is connected. Trade in Angel One and press Sync, "
                                 "or disconnect it to manage holdings here.")


def _editor(client_id: str, db: Session, p: Principal) -> Client:
    """The client themself, or their firm's adviser or admin. Compliance and API keys only read."""
    client = get_client_scoped(client_id, db, p)
    if p.api_key is not None or p.role not in ("client", "adviser", "admin"):
        raise HTTPException(403, "Only the client or their adviser can change this.")
    # Holdings, cash and the money plan belong to an advisory account, which exists only once onboarding is done:
    # identity verified, risk profile and agreement signed.
    if client.status == "onboarding":
        raise HTTPException(409, "Finish setting up your account first. Holdings and your money plan open once your "
                                 "agreement is signed." if p.role == "client" else
                                 f"{client.name} is still setting up their account. Holdings and the money plan open "
                                 "once their agreement is signed.")
    return client


def _past_price(instrument: Instrument, day: date) -> float | None:
    """NSE's close (shares, ETFs: back to the 1990s, as traded then) or AMFI's NAV (funds: from April 2006) on a day."""
    from ..integrations import amfi, nse

    try:
        if instrument.exchange_symbol and nse.configured():
            found = nse.close_on(instrument.exchange_symbol, day)
        elif instrument.amfi_code and get_settings().mf_history_url:
            found = amfi.nav_on(instrument.amfi_code, day)
        else:
            return None
    except Exception:  # the source did not answer: fall back to what is on file, and say so
        return None
    return round(found[1], 4) if found else None


def price_on(db: Session, instrument: Instrument, day: date) -> tuple[float, bool]:
    """The closing price on or before a day. The flag is False when history does not go back that far."""
    at = datetime(day.year, day.month, day.day, 23, 59, 59)
    row = db.execute(select(PriceTick.price).where(PriceTick.instrument_id == instrument.id, PriceTick.ts <= at)
                     .order_by(PriceTick.ts.desc()).limit(1)).first()
    if row:
        return float(row.price), True
    # Older than the history kept on file: ask the real source for that exact day. Not stored, so one old
    # price never sits in the chart and research series next to recent ones.
    if (looked := _past_price(instrument, day)) is not None:
        return looked, True
    first = db.execute(select(PriceTick.price).where(PriceTick.instrument_id == instrument.id)
                       .order_by(PriceTick.ts.asc()).limit(1)).first()
    return (float(first.price) if first else instrument.last_price), False


def _lots_payload(db: Session, client: Client) -> dict:
    lots = sorted(client_lots(db, client.id), key=lambda x: (x.instrument.asset_class, x.instrument.name, x.acquired_on))
    return {
        "cash": client_cash(db, client.id),
        "lots": [{"id": x.id, "instrument_id": x.instrument_id, "name": x.instrument.name, "asset_class": x.instrument.asset_class,
                  "plan": x.instrument.plan, "kind": x.instrument.kind, "symbol": x.instrument.exchange_symbol or None,
                  "unit": "shares" if trading.by_shares(x.instrument.kind) else "units", "price": x.instrument.last_price,
                  "source": x.source,
                  "quantity": round(x.quantity, 4), "unit_cost": round(x.unit_cost, 4),
                  "invested": round(x.quantity * x.unit_cost, 2), "value": round(x.quantity * x.instrument.last_price, 2),
                  "gain": round(x.quantity * (x.instrument.last_price - x.unit_cost), 2),
                  "acquired_on": x.acquired_on.isoformat()} for x in lots],
    }


def _tell_adviser(db: Session, client: Client, what: str) -> None:
    """A change to holdings can put the client outside their bands, which the adviser should look at."""
    profile = latest_profile(db, client.id)
    breached = False
    if profile is not None:
        breached = drift_report(valuation(db, client.id)["weights"], profile.bands)["breached"]
    # Push text shows on a lock screen, so it names no client and no figures; the app shows the details.
    push.notify_adviser(db, client.id, "A client updated their investments",
                        "One of your clients may need a rebalance. Open Advisly to review." if breached
                        else "Open Advisly to see the change.", {"screen": "workspace", "client_id": client.id})


@router.get("/clients/{client_id}/holdings", tags=["Portfolio"], summary="Purchase lots and cash, as declared or imported")
def list_holdings(client_id: str, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    return _lots_payload(db, get_client_scoped(client_id, db, p))


class NewHolding(BaseModel):
    instrument_id: str = Field(max_length=32)
    amount: float | None = Field(default=None, gt=0, le=MAX_AMOUNT, description="Mutual funds and AIFs: rupees invested")
    quantity: float | None = Field(default=None, gt=0, le=100_000_000, description="Shares and ETFs: how many shares (whole)")
    price: float | None = Field(default=None, gt=0, le=10_000_000,
                                description="Shares and ETFs: price paid per share. Left out: that day's closing price")
    acquired_on: date = Field(description="The day it was bought")


@router.post("/clients/{client_id}/holdings", tags=["Portfolio"], status_code=201,
             summary="Declare a holding: what was bought, for how much, and when")
def add_holding(client_id: str, body: NewHolding, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    client = _editor(client_id, db, p)
    _not_from_broker(db, client)
    instrument = db.get(Instrument, body.instrument_id)
    if instrument is None:
        raise HTTPException(404, "That investment is not in the list.")
    if body.acquired_on > date.today():
        raise HTTPException(422, "The purchase date cannot be in the future.")
    if body.acquired_on.year < 1990:
        raise HTTPException(422, "Enter a purchase date from 1990 onwards.")
    unit_cost, exact = price_on(db, instrument, body.acquired_on)
    if trading.by_shares(instrument.kind):
        # Shares and ETFs are bought in whole shares: the holding is a number of shares at a price per share.
        if body.quantity is None:
            raise HTTPException(422, f"Enter how many shares of {instrument.name} you bought.")
        if abs(body.quantity - round(body.quantity)) > 1e-9:
            raise HTTPException(422, f"{instrument.name} trades in whole shares. Enter a whole number.")
        quantity = float(round(body.quantity))
        if body.price is not None:
            unit_cost, exact = round(body.price, 4), True
        amount = round(quantity * unit_cost, 2)
    else:
        if body.amount is None:
            raise HTTPException(422, f"Enter how much you invested in {instrument.name}.")
        amount = body.amount
        quantity = round(amount / unit_cost, trading.FUND_UNIT_DECIMALS)
    if amount > MAX_AMOUNT:
        raise HTTPException(422, "That purchase is larger than this form accepts.")
    if instrument.min_ticket and amount < instrument.min_ticket:
        raise HTTPException(422, f"{instrument.name} has a minimum investment of ₹{instrument.min_ticket:,.0f}.")
    lot = Lot(firm_id=client.firm_id, client_id=client.id, instrument_id=instrument.id, quantity=quantity,
              unit_cost=unit_cost, acquired_on=body.acquired_on)
    db.add(lot)
    db.flush()
    ledger.append(db, client.firm_id, p.actor, "holding.declared", subject=client.id,
                  payload={"lot": lot.id, "instrument": instrument.code, "amount": amount, "quantity": quantity,
                           "acquired_on": body.acquired_on.isoformat(), "unit_cost": unit_cost, "price_history_exact": exact})
    if p.role == "client":
        _tell_adviser(db, client, "added a holding")
    db.commit()
    notes = []
    if not exact:
        notes.append("No price was found for that date, so the earliest price on file was used as your cost. "
                     "Edit the holding with the price you paid if you know it.")
    if trading.by_shares(instrument.kind) and body.price is None and (date.today() - body.acquired_on).days > OLD_PURCHASE_DAYS:
        notes.append("Share prices from that long ago are as traded then, not adjusted for bonus issues or splits since. "
                     "If your share count today includes bonus shares, enter the price per share from your contract note.")
    return {**_lots_payload(db, client), "added": lot.id, "note": " ".join(notes)}


@router.delete("/clients/{client_id}/holdings/{lot_id}", tags=["Portfolio"], summary="Remove a holding that was declared in error")
def remove_holding(client_id: str, lot_id: str, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    client = _editor(client_id, db, p)
    _not_from_broker(db, client)
    lot = db.get(Lot, lot_id)
    if lot is None or lot.client_id != client.id:
        raise HTTPException(404, "That holding was not found.")
    ledger.append(db, client.firm_id, p.actor, "holding.removed", subject=client.id,
                  payload={"lot": lot.id, "instrument": lot.instrument.code, "quantity": lot.quantity, "unit_cost": lot.unit_cost})
    db.delete(lot)
    if p.role == "client":
        _tell_adviser(db, client, "removed a holding")
    db.commit()
    return _lots_payload(db, client)


class Cash(BaseModel):
    amount: float = Field(ge=0, le=MAX_AMOUNT, description="Cash available to invest, in rupees")


@router.put("/clients/{client_id}/cash", tags=["Portfolio"], summary="Set the cash available to invest")
def set_cash(client_id: str, body: Cash, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    client = _editor(client_id, db, p)
    _not_from_broker(db, client)
    row = db.get(CashBalance, client.id)
    before = row.amount if row else 0.0
    if row is None:
        db.add(CashBalance(client_id=client.id, amount=body.amount))
    else:
        row.amount = body.amount
    db.flush()
    ledger.append(db, client.firm_id, p.actor, "cash.declared", subject=client.id, payload={"before": before, "after": body.amount})
    if p.role == "client":
        _tell_adviser(db, client, "updated their cash")
    db.commit()
    return _lots_payload(db, client)


# A statement a first-time investor might bring: mostly equity, some of it in a regular plan, little debt.
SAMPLE_STATEMENT = [("MIR-LC-R", 300_000, 400), ("PP-FX-D", 250_000, 300), ("KOT-MC-D", 200_000, 220), ("HINDUNILVR", 150_000, 150),
                    ("HDF-ST-D", 100_000, 200), ("GOLDBEES", 50_000, 120)]
SAMPLE_CASH = 75_000


@router.post("/clients/{client_id}/holdings/import-sample", tags=["Portfolio"], status_code=201,
             summary="Sandbox: import a sample statement, standing in for a CAS or Account Aggregator import")
def import_sample(client_id: str, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    client = _editor(client_id, db, p)
    _not_from_broker(db, client)
    if not get_settings().demo_mode:
        raise HTTPException(404, "Statement import is not set up on this server.")
    if client_lots(db, client.id):
        raise HTTPException(409, "You already have holdings on file. Remove them first to import a statement.")
    today = date.today()
    added = []
    for code, amount, days_ago in SAMPLE_STATEMENT:
        instrument = db.scalar(select(Instrument).where(Instrument.code == code))
        if instrument is None:
            continue
        bought = date.fromordinal(today.toordinal() - days_ago)
        unit_cost, _ = price_on(db, instrument, bought)
        db.add(Lot(firm_id=client.firm_id, client_id=client.id, instrument_id=instrument.id, quantity=amount / unit_cost,
                   unit_cost=unit_cost, acquired_on=bought))
        added.append(code)
    row = db.get(CashBalance, client.id)
    if row is None:
        db.add(CashBalance(client_id=client.id, amount=SAMPLE_CASH))
    else:
        row.amount += SAMPLE_CASH
    db.flush()
    ledger.append(db, client.firm_id, p.actor, "holding.statement_imported", subject=client.id,
                  payload={"source": "sandbox sample statement", "instruments": added, "cash": SAMPLE_CASH})
    if p.role == "client":
        _tell_adviser(db, client, "imported a statement")
    db.commit()
    return {**_lots_payload(db, client), "imported": len(added)}


# --- Monthly finances and goals -------------------------------------------------------------------

class Goal(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    target_amount: float = Field(gt=0, le=MAX_AMOUNT)
    target_year: int = Field(ge=2000, le=2100)


class Finances(BaseModel):
    monthly_income: float = Field(ge=0, le=MAX_AMOUNT, description="Take-home income a month, in rupees")
    monthly_expenses: float = Field(ge=0, le=MAX_AMOUNT, description="Living expenses a month, without loan repayments")
    monthly_emi: float = Field(default=0, ge=0, le=MAX_AMOUNT, description="Loan repayments a month")
    emergency_fund: float = Field(default=0, ge=0, le=MAX_AMOUNT, description="Savings kept aside for emergencies")
    goals: list[Goal] = Field(default_factory=list, max_length=10)


def _finances_payload(db: Session, client: Client) -> dict:
    f = db.get(ClientFinances, client.id)
    if f is None:
        return {"set": False, "monthly_income": 0, "monthly_expenses": 0, "monthly_emi": 0, "emergency_fund": 0, "goals": [],
                "surplus": 0, "savings_rate_pct": 0, "emergency_months": 0, "emi_share_pct": 0, "updated_at": None}
    outgo = f.monthly_expenses + f.monthly_emi
    surplus = f.monthly_income - outgo
    this_year = date.today().year
    goals = []
    for g in f.goals:
        months = max(1, (g["target_year"] - this_year) * 12)
        goals.append({**g, "years_left": max(0, g["target_year"] - this_year),
                      # No return is assumed: this is what reaching the goal by saving alone would take.
                      "monthly_needed_without_growth": round(g["target_amount"] / months, 0)})
    return {
        "set": True, "monthly_income": f.monthly_income, "monthly_expenses": f.monthly_expenses, "monthly_emi": f.monthly_emi,
        "emergency_fund": f.emergency_fund, "goals": goals, "surplus": surplus,
        "savings_rate_pct": round(surplus / f.monthly_income * 100, 1) if f.monthly_income else 0,
        "emergency_months": round(f.emergency_fund / outgo, 1) if outgo else 0,
        "emi_share_pct": round(f.monthly_emi / f.monthly_income * 100, 1) if f.monthly_income else 0,
        "updated_at": f.updated_at.isoformat() + "Z",
    }


@router.get("/clients/{client_id}/finances", tags=["Portfolio"], summary="Monthly income, spending, loans, emergency fund and goals")
def get_finances(client_id: str, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    return _finances_payload(db, get_client_scoped(client_id, db, p))


@router.put("/clients/{client_id}/finances", tags=["Portfolio"], summary="Save monthly finances and goals")
def put_finances(client_id: str, body: Finances, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    client = _editor(client_id, db, p)
    this_year = date.today().year
    for g in body.goals:
        if g.target_year < this_year:
            raise HTTPException(422, f"The goal '{g.name}' has a target year in the past.")
    f = db.get(ClientFinances, client.id)
    if f is None:
        f = ClientFinances(client_id=client.id)
        db.add(f)
    f.monthly_income, f.monthly_expenses, f.monthly_emi = body.monthly_income, body.monthly_expenses, body.monthly_emi
    f.emergency_fund, f.goals, f.updated_at = body.emergency_fund, [g.model_dump() for g in body.goals], utcnow()
    client.annual_income = body.monthly_income * 12  # sets the surcharge band for capital-gains tax estimates
    db.flush()
    out = _finances_payload(db, client)
    ledger.append(db, client.firm_id, p.actor, "finances.declared", subject=client.id,
                  payload={"monthly_income": body.monthly_income, "monthly_expenses": body.monthly_expenses,
                           "monthly_emi": body.monthly_emi, "emergency_fund": body.emergency_fund, "goals": len(body.goals)})
    goal_text = "; ".join(f"{g.name}: ₹{g.target_amount:,.0f} by {g.target_year}" for g in body.goals) or "none stated"
    memory.remember(db, client.id, "Monthly finances and goals",
                    f"Income ₹{body.monthly_income:,.0f} a month, expenses ₹{body.monthly_expenses:,.0f}, loan repayments "
                    f"₹{body.monthly_emi:,.0f}, monthly surplus ₹{out['surplus']:,.0f}. Emergency fund ₹{body.emergency_fund:,.0f} "
                    f"({out['emergency_months']} months). Goals: {goal_text}.", f"Declared by the client on {date.today()}")
    db.commit()
    return out
