"""Execution-Advice Segregation Gatekeeper.

A hard ring-fence. There is no LLM here and no override parameter. Each check is plain
code; every result goes to the audit ledger. Only a basket that passes everything gets a
signed clearance, and the execution router refuses any basket without one.
"""
from collections import defaultdict
from dataclasses import asdict, dataclass
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import trading
from ..compliance.fees import inr
from ..compliance.rulepack import RulePack, get_pack
from ..models import Agreement, Client, Family, Firm, Instrument, KycRecord, Proposal
from ..portfolio import (
    ASSET_CLASSES,
    client_cash,
    client_lots,
    latest_profile,
    valuation,
)
from ..security import sign_clearance
from .base import run_agent


@dataclass(frozen=True)
class Check:
    code: str
    label: str
    passed: bool
    detail: str
    citation: str = ""


def segregation_issue(firm: Firm, family: Family) -> str | None:
    """Reason this family cannot receive advice, or None if clear."""
    if family.distribution_relationship:
        return (f"The firm's group has a distribution relationship with the {family.name} family: "
                f"{family.distribution_relationship}. One family cannot receive both advice and distribution.")
    return None


def post_trade_weights(val: dict, legs: list[dict]) -> dict[str, float]:
    by_class = dict(val["by_class"])
    for leg in legs:
        signed = leg["amount"] if leg["side"] == "buy" else -leg["amount"]
        by_class[leg["asset_class"]] = by_class.get(leg["asset_class"], 0.0) + signed
        by_class["cash"] -= signed
    total = sum(by_class.values()) or 1.0
    return {k: by_class.get(k, 0.0) / total * 100 for k in ASSET_CLASSES}


def suitability_problems(val: dict, legs: list[dict], bands: dict) -> list[str]:
    """A basket may not push any class outside its band, or further outside than it already is."""
    after = post_trade_weights(val, legs)
    problems = []
    for name in ASSET_CLASSES:
        band = bands[name]
        before_gap = max(band["low"] - val["weights"][name], val["weights"][name] - band["high"], 0.0)
        after_gap = max(band["low"] - after[name], after[name] - band["high"], 0.0)
        if after_gap > 0.01 and after_gap > before_gap + 0.01:
            problems.append(f"{name} would be {after[name]:.1f}%, outside {band['low']}-{band['high']}%")
    return problems


def holdings_problems(db: Session, client_id: str, legs: list[dict]) -> list[str]:
    """A basket may only sell what is held, and buy with what those sales and cash will fund."""
    held: dict[str, float] = defaultdict(float)
    prices: dict[str, float] = {}
    for lot in client_lots(db, client_id):
        held[lot.instrument_id] += lot.quantity
        prices[lot.instrument_id] = lot.instrument.last_price
    problems = []
    proceeds = 0.0
    for leg in legs:
        if leg["side"] != "sell":
            continue
        if leg["quantity"] > held[leg["instrument_id"]] + 1e-6:
            problems.append(f"Sells {leg['quantity']:,.2f} units of {leg['name']} but only {held[leg['instrument_id']]:,.2f} are held")
        proceeds += min(leg["quantity"], held[leg["instrument_id"]]) * prices.get(leg["instrument_id"], 0.0)
    # Share orders cost shares x today's price, which may differ from the price when the basket was drafted.
    needed = 0.0
    for leg in legs:
        if leg["side"] == "buy":
            ins = db.get(Instrument, leg["instrument_id"])
            needed += trading.value_now(leg, ins.last_price) if ins else leg["amount"]
        if trading.unit_of(leg) == "shares" and abs(leg["quantity"] - round(leg["quantity"])) > 1e-9:
            problems.append(f"{leg['name']} trades in whole shares, but the order is for {leg['quantity']:g}")
    available = client_cash(db, client_id) + proceeds
    if needed > available + 1:
        problems.append(f"Purchases need {inr(needed)} but only {inr(available)} would be available")
    return problems


def evaluate(db: Session, proposal: Proposal, pack: RulePack | None = None) -> list[Check]:
    client: Client = db.get(Client, proposal.client_id)
    family: Family = db.get(Family, client.family_id)
    firm: Firm = db.get(Firm, client.firm_id)
    pack = pack or get_pack(firm.rule_pack)
    cite = pack.citations.get
    checks: list[Check] = []

    issue = segregation_issue(firm, family)
    checks.append(Check("SEGREGATION", "Advice and distribution kept apart for this family", issue is None,
                        issue or "No distribution relationship on record.", cite("segregation", "")))

    instruments = {leg["instrument_id"]: db.get(Instrument, leg["instrument_id"]) for leg in proposal.legs}
    buys = [leg for leg in proposal.legs if leg["side"] == "buy"]
    regular = [leg["name"] for leg in buys if instruments[leg["instrument_id"]].plan == "regular"]
    checks.append(Check("DIRECT_ONLY", "Fund purchases use direct plans only", not regular,
                        f"Regular plans in basket: {', '.join(regular)}" if regular else "All fund purchases are direct plans.",
                        cite("implementation", "")))

    charged = [leg["name"] for leg in proposal.legs if leg.get("implementation_fee")]
    checks.append(Check("NO_IMPLEMENTATION_FEE", "No fee charged for execution", not charged,
                        f"Fee found on: {', '.join(charged)}" if charged else "No implementation fee on any leg.",
                        cite("implementation", "")))

    kyc = db.scalar(select(KycRecord).where(KycRecord.client_id == client.id).order_by(KycRecord.created_at.desc()).limit(1))
    kyc_ok = kyc is not None and kyc.status == "verified"
    checks.append(Check("KYC", "KYC verified", kyc_ok, "KYC is verified." if kyc_ok else "No verified KYC on file."))

    profile = latest_profile(db, client.id)
    today = date.today()
    profile_ok = profile is not None and (profile.review_due is None or profile.review_due >= today)
    checks.append(Check("RISK_PROFILE", "Signed, current risk profile", profile_ok,
                        f"{profile.category}, review due {profile.review_due}." if profile_ok
                        else "Risk profile missing, unsigned or overdue for review.", cite("risk_profiling", "")))

    agreement = db.scalar(select(Agreement).where(Agreement.client_id == client.id, Agreement.status == "signed")
                          .order_by(Agreement.created_at.desc()).limit(1))
    checks.append(Check("AGREEMENT", "Signed advisory agreement", agreement is not None,
                        "Agreement is signed." if agreement else "No signed agreement."))
    if pack.ai_disclosure_required:
        disclosed = agreement is not None and agreement.ai_disclosure
        checks.append(Check("AI_DISCLOSURE", "AI use disclosed to the client", disclosed,
                            "Disclosure is in the signed agreement." if disclosed else "AI disclosure missing.",
                            cite("ai_disclosure", "")))

    if profile is not None:
        problems = suitability_problems(valuation(db, client.id), proposal.legs, profile.bands)
        checks.append(Check("SUITABILITY", "Result stays within the client's allocation bands", not problems,
                            "; ".join(problems) or "All classes remain inside, or move towards, their bands.",
                            cite("suitability", "")))

    shortfalls = holdings_problems(db, client.id, proposal.legs)
    checks.append(Check("HOLDINGS", "Basket matches current holdings and cash", not shortfalls,
                        "; ".join(shortfalls) or "Holdings and cash cover every leg."))

    low_ticket = [leg["name"] for leg in buys if instruments[leg["instrument_id"]].kind == "aif"
                  and leg["amount"] < pack.aif_min_ticket_rupees]
    checks.append(Check("AIF_TICKET", "AIF minimum investment met", not low_ticket,
                        f"Below {inr(pack.aif_min_ticket_rupees)}: {', '.join(low_ticket)}" if low_ticket
                        else "No AIF purchase below the minimum."))

    checks.append(Check("ADVISER_APPROVAL", "Approved by a human adviser", proposal.adviser_approved_by is not None,
                        "Adviser approved." if proposal.adviser_approved_by else "Adviser has not approved."))
    checks.append(Check("CLIENT_CONFIRMATION", "Confirmed by the client", proposal.client_confirmed_at is not None,
                        "Client confirmed." if proposal.client_confirmed_at else "Client has not confirmed."))
    checks.append(Check("CLIENT_ACTIVE", "Client is active", client.status == "active", f"Status: {client.status}."))
    return checks


def clear(db: Session, proposal: Proposal, trigger: str = "client") -> tuple[bool, str | None, list[Check]]:
    """Run the gate. Returns (passed, signed clearance or None, checks)."""
    client = db.get(Client, proposal.client_id)
    with run_agent(db, client.firm_id, "gatekeeper", trigger, proposal.id) as ctx:
        checks = evaluate(db, proposal)
        failed = [c for c in checks if not c.passed]
        for check in checks:
            ctx.step(check.code, check.detail, passed=check.passed)
        passed = not failed
        proposal.gate_result = {"passed": passed, "checks": [asdict(c) for c in checks]}
        ctx.audit("gate.passed" if passed else "gate.blocked", proposal.id, client=client.id,
                  failed=[c.code for c in failed], checks={c.code: c.passed for c in checks})
        ctx.output = {"passed": passed, "failed": [c.code for c in failed]}
        if not passed:
            ctx.status = "blocked"
            return False, None, checks
        return True, sign_clearance(proposal.id, client.id, proposal.legs), checks
