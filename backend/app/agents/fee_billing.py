"""Fee Cap & Billing Compliance Agent. The family cap is applied per invoice, across all members."""
from datetime import date
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..compliance.fees import assess_invoice, pct_of, rupees, to_paise
from ..compliance.rulepack import get_pack, indian_fy
from ..integrations import sandbox
from ..models import Agreement, Client, Firm, Invoice
from ..portfolio import family_aua, valuation
from .base import RunContext, run_agent


def quarter_label(d: date) -> str:
    quarter = ((d.month - 4) % 12) // 3 + 1
    return f"Q{quarter} FY{indian_fy(d)}"


def family_billed(db: Session, family_id: str, fy: str) -> int:
    return db.scalar(select(func.coalesce(func.sum(Invoice.fee_paise), 0)).where(
        Invoice.family_id == family_id, Invoice.financial_year == fy, Invoice.status != "void")) or 0


def bill_client(ctx: RunContext, client: Client, agreement: Agreement, period: str, today: date) -> Invoice | None:
    db = ctx.db
    existing = db.scalar(select(Invoice).where(Invoice.client_id == client.id, Invoice.period == period))
    if existing is not None:
        return None
    pack = get_pack(db.get(Firm, client.firm_id).rule_pack)
    fy = indian_fy(today)
    aua_paise = to_paise(valuation(db, client.id)["total_value"])
    if agreement.fee_mode == "aua":
        requested = pct_of(aua_paise, Decimal(str(agreement.fee_value))) // 4
    else:
        requested = to_paise(agreement.fee_value) // 4
    if requested <= 0:
        # A percentage fee on a portfolio with nothing in it is nothing: no invoice is raised.
        ctx.step("skipped", f"{client.name}: no fee is due for {period} (no assets under advice)")
        return None
    decision = assess_invoice(
        pack, category=client.category, mode=agreement.fee_mode, requested_paise=requested,
        family_aua_paise=to_paise(family_aua(db, client.family_id)),
        family_billed_this_year_paise=family_billed(db, client.family_id, fy),
    )
    count = db.scalar(select(func.count()).select_from(Invoice).where(Invoice.firm_id == client.firm_id)) or 0
    number = f"INV/{fy}/{count + 1:05d}"
    link = sandbox.collection_link(number, decision.total_paise)
    invoice = Invoice(
        firm_id=client.firm_id, client_id=client.id, family_id=client.family_id, number=number, financial_year=fy,
        period=period, aua_paise=aua_paise, requested_fee_paise=decision.requested_paise,
        fee_paise=decision.allowed_paise, gst_paise=decision.gst_paise, total_paise=decision.total_paise,
        capped=decision.capped, collection_ref=link["ref"], notes=decision.reason,
    )
    db.add(invoice)
    db.flush()
    ctx.step("invoiced", f"{client.name}: ₹{rupees(decision.allowed_paise):,.2f}" + (" (capped)" if decision.capped else ""))
    ctx.audit("invoice.issued", client.id, invoice=number, requested=decision.requested_paise,
              allowed=decision.allowed_paise, gst=decision.gst_paise, capped=decision.capped,
              annual_cap=decision.annual_cap_paise, billed_before=decision.already_billed_paise, pack=pack.id)
    return invoice


def run_billing(db: Session, firm_id: str, today: date | None = None, trigger: str = "manual",
                client_ids: list[str] | None = None) -> dict:
    """client_ids limits the run to one adviser's clients; None means the whole firm."""
    today = today or date.today()
    period = quarter_label(today)
    with run_agent(db, firm_id, "fee_billing", trigger) as ctx:
        q = select(Client, Agreement).join(Agreement, Agreement.client_id == Client.id).where(
            Client.firm_id == firm_id, Client.status == "active", Agreement.status == "signed")
        if client_ids is not None:
            q = q.where(Client.id.in_(client_ids))
        rows = db.execute(q).all()
        invoices = [inv for c, a in rows if (inv := bill_client(ctx, c, a, period, today))]
        capped = sum(1 for i in invoices if i.capped)
        ctx.output = {"period": period, "invoices": len(invoices), "capped": capped, "clients_billable": len(rows)}
        return ctx.output
