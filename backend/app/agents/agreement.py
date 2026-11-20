"""Agreement & Mandate Agent.

The binding text comes from a fixed template, so a model can never alter legal wording.
The LLM writes only the plain-language summary shown beside it.
"""
import hashlib
from datetime import date

from sqlalchemy.orm import Session

from ..compliance.fees import inr, validate_fee_terms
from ..compliance.rulepack import RulePack, get_pack
from ..integrations import sandbox
from ..llm.guard import ungrounded_amounts
from ..models import Agreement, Client, Firm, RiskProfile, utcnow
from . import memory
from .base import ROSTER, run_agent
from .client_comms import has_preamble, lint

TEMPLATE_VERSION = "IA-AGREEMENT-v3"


class FeeTermsRejected(Exception):
    def __init__(self, problems: list[str]):
        super().__init__("; ".join(problems))
        self.problems = problems


def ai_disclosure_text() -> str:
    used = [a for a in ROSTER if a.uses_llm]
    lines = "\n".join(f"  - {a.title}: {a.purpose}" for a in used)
    return (
        "AI TOOLS DISCLOSURE. The Adviser uses artificial intelligence tools in providing advisory services, "
        f"to the extent set out below:\n{lines}\n"
        "All regulatory limits, risk scores, allocation bands and tax calculations are computed by fixed rules, "
        "not by AI. AI output can be wrong; every recommendation is reviewed and approved by a qualified "
        "adviser before it reaches you. The Adviser remains solely responsible for the advice given, for the "
        "security and confidentiality of your data, and for compliance with the law, whatever the extent of AI use."
    )


def render(firm: Firm, client: Client, profile: RiskProfile, mode: str, value: float, advance_months: int,
           pack: RulePack) -> str:
    fee = f"{value}% per annum of Assets Under Advice" if mode == "aua" else f"{inr(value)} per annum (fixed fee)"
    limit = (f"For individual and HUF clients, fees across a family will not exceed SEBI's limits, currently "
             f"{inr(pack.fee_flat_cap_rupees)} per annum on a fixed fee, or {pack.fee_aua_cap_pct}% of Assets Under "
             f"Advice per annum. Statutory charges such as GST are additional."
             if client.category in pack.fee_cap_categories else
             "As a non-individual or accredited client, your fees are governed by this agreement.")
    return f"""INVESTMENT ADVISORY AGREEMENT
Template {TEMPLATE_VERSION} · Rule pack {pack.id} · Date {date.today().isoformat()}

BETWEEN {firm.name}, SEBI Registration No. {firm.sebi_reg_no} (the Adviser)
AND {client.name} (the Client)

1. SERVICES. The Adviser provides non-discretionary investment advice. The Adviser will not act on any recommendation without the Client's confirmation, and does not hold Client funds or securities.

2. RISK PROFILE. Advice follows the Client's signed risk profile: {profile.category}. The profile is reviewed at least every {pack.risk_review_months} months.

3. FEES. {fee}. {limit} Fee may be collected in advance for up to {advance_months} month(s), by the Client's agreement. Fees are payable only by banking channels, never in cash.

4. TERMINATION AND REFUND. The Client may terminate at any time without a breakage fee. Fees for the unexpired period are refunded.

5. NO DISTRIBUTION. The Adviser and its group receive no commission or consideration from product manufacturers. Advisory and distribution are kept separate at family level.

6. IMPLEMENTATION IS OPTIONAL AND FREE. The Client need not use the Adviser's implementation service and may act through any other entity. No implementation fee is charged. Mutual fund execution uses direct plans only.

7. {ai_disclosure_text()}

8. NO ASSURED RETURNS. Investments are subject to market risk. The Adviser gives no assurance or guarantee of returns. SEBI registration does not guarantee the performance of the Adviser.

9. GRIEVANCES. Complaints may be raised with the Adviser, and with SEBI through SCORES. Complaints are answered within {pack.grievance_atr_days} days.

10. RECORDS. The Adviser keeps records of this relationship for at least {pack.record_retention_years} years.
"""


def draft(db: Session, client: Client, profile: RiskProfile, *, mode: str, value: float,
          advance_months: int = 3, trigger: str = "adviser") -> Agreement:
    firm = db.get(Firm, client.firm_id)
    pack = get_pack(firm.rule_pack)
    with run_agent(db, client.firm_id, "agreement", trigger, client.id) as ctx:
        problems = validate_fee_terms(pack, category=client.category, mode=mode, value=value, advance_months=advance_months)
        ctx.step("validate_fees", "; ".join(problems) or "Terms are within limits", pack=pack.id)
        if problems:
            ctx.status = "blocked"
            ctx.output = {"problems": problems}
            ctx.audit("agreement.terms_rejected", client.id, problems=problems, mode=mode, value=value)
        else:
            body = render(firm, client, profile, mode, value, advance_months, pack)
            agreement = Agreement(
                firm_id=client.firm_id, client_id=client.id, fee_mode=mode, fee_value=value,
                advance_months=advance_months, body=body, body_sha256=hashlib.sha256(body.encode()).hexdigest(),
                ai_disclosure=True, status="draft",
            )
            db.add(agreement)
            db.flush()
            ctx.step("rendered", TEMPLATE_VERSION)
            ctx.audit("agreement.drafted", client.id, agreement=agreement.id, sha256=agreement.body_sha256,
                      mode=mode, value=value, template=TEMPLATE_VERSION, pack=pack.id)
            ctx.output = {"agreement_id": agreement.id}
    if problems:
        db.commit()  # keep the audit trail of the rejection
        raise FeeTermsRejected(problems)
    return agreement


def summarise(db: Session, client: Client, agreement: Agreement) -> str:
    with run_agent(db, client.firm_id, "agreement", "client", client.id) as ctx:
        def fallback() -> str:
            fee = (f"{agreement.fee_value}% of your assets a year" if agreement.fee_mode == "aua"
                   else f"{inr(agreement.fee_value)} a year")
            return (f"You pay {fee}, plus GST. We recommend, and you decide; nothing happens without your confirmation. "
                    "You can leave at any time and get back fees for the unused period. We use AI tools, and a human "
                    "adviser reviews every recommendation.")
        text = ctx.llm_text("summary", "Summarise this advisory agreement for a client in four short plain sentences, "
                            "speaking to them as 'you'. Output only the summary. Do not add terms. Say that the agreement "
                            "text prevails.", agreement.body, fallback)
        if has_preamble(text) or lint(text) or ungrounded_amounts(text, [agreement.body]):
            ctx.step("summary_rejected", "Replaced with the standard summary")
            return fallback()
        return text


def send_for_esign(db: Session, client: Client, agreement: Agreement) -> dict:
    with run_agent(db, client.firm_id, "agreement", "adviser", client.id) as ctx:
        link = sandbox.esign_request(agreement.id)
        agreement.esign_ref = link["ref"]
        agreement.status = "sent"
        ctx.step("esign_requested", link["ref"])
        ctx.audit("agreement.sent", client.id, agreement=agreement.id, esign_ref=link["ref"])
        return link


def complete_esign(db: Session, client: Client, agreement: Agreement, actor: str) -> Agreement:
    with run_agent(db, client.firm_id, "agreement", "client", client.id) as ctx:
        agreement.status = "signed"
        agreement.signed_at = utcnow()
        ctx.step("signed", agreement.esign_ref)
        ctx.audit("agreement.signed", client.id, agreement=agreement.id, sha256=agreement.body_sha256,
                  esign_ref=agreement.esign_ref, signed_by=actor)
        fee = f"{agreement.fee_value}% of assets a year" if agreement.fee_mode == "aua" else f"₹{agreement.fee_value:,.0f} a year"
        memory.remember(db, client.id, "Advisory agreement signed",
                        f"Fee: {fee}, up to {agreement.advance_months} months in advance. "
                        f"AI use disclosed: {'yes' if agreement.ai_disclosure else 'no'}.",
                        f"Agreement {agreement.esign_ref}, signed {agreement.signed_at.date()}")
        return agreement
