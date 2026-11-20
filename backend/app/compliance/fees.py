"""Fee-cap arithmetic. Pure functions over integer paise, so results are exact and testable."""
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal

from .rulepack import RulePack


def inr(value: float | int) -> str:
    """₹ with Indian digit grouping: ₹12,34,567."""
    negative = value < 0
    digits = str(int(round(abs(value))))
    if len(digits) > 3:
        head, tail = digits[:-3], digits[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        digits = ",".join([*groups, tail])
    return f"{'-' if negative else ''}₹{digits}"


def to_paise(rupees: float | Decimal) -> int:
    return int((Decimal(str(rupees)) * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def pct_of(paise: int, pct: Decimal) -> int:
    return int((Decimal(paise) * pct / 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def rupees(paise: int) -> float:
    return float(Decimal(paise) / 100)


@dataclass(frozen=True)
class FeeDecision:
    annual_cap_paise: int | None  # None when the category sits outside the cap
    already_billed_paise: int
    requested_paise: int
    allowed_paise: int
    gst_paise: int
    total_paise: int
    capped: bool
    reason: str


def family_annual_cap(pack: RulePack, mode: str, family_aua_paise: int) -> int:
    if mode == "aua":
        return pct_of(family_aua_paise, pack.fee_aua_cap_pct)
    return pack.fee_flat_cap_rupees * 100


def assess_invoice(pack: RulePack, *, category: str, mode: str, requested_paise: int,
                   family_aua_paise: int, family_billed_this_year_paise: int) -> FeeDecision:
    """Decide how much of a requested fee may be invoiced. The cap binds across the whole family."""
    if requested_paise < 0:
        raise ValueError("fee cannot be negative")
    if category not in pack.fee_cap_categories:
        gst = pct_of(requested_paise, pack.gst_pct)
        return FeeDecision(None, family_billed_this_year_paise, requested_paise, requested_paise, gst,
                           requested_paise + gst, False,
                           f"Category '{category}' is outside the fee cap; contractual fee applies.")
    cap = family_annual_cap(pack, mode, family_aua_paise)
    remaining = max(0, cap - family_billed_this_year_paise)
    allowed = min(requested_paise, remaining)
    capped = allowed < requested_paise
    gst = pct_of(allowed, pack.gst_pct)
    reason = (
        f"Reduced to fit the family limit under {pack.id}." if capped
        else f"Within the family limit under {pack.id}."
    )
    return FeeDecision(cap, family_billed_this_year_paise, requested_paise, allowed, gst, allowed + gst, capped, reason)


def validate_fee_terms(pack: RulePack, *, category: str, mode: str, value: float, advance_months: int) -> list[str]:
    """Return violations in proposed agreement terms. An empty list means the terms are acceptable."""
    problems: list[str] = []
    if mode not in ("aua", "flat"):
        return [f"Unknown fee mode '{mode}'. Use 'aua' or 'flat'."]
    if value < 0:
        problems.append("Fee cannot be negative.")
    if category in pack.fee_cap_categories:
        if mode == "aua" and Decimal(str(value)) > pack.fee_aua_cap_pct:
            problems.append(f"AUA fee {value}% exceeds the {pack.fee_aua_cap_pct}% limit.")
        if mode == "flat" and value > pack.fee_flat_cap_rupees:
            problems.append(f"Flat fee {inr(value)} exceeds the {inr(pack.fee_flat_cap_rupees)} limit.")
        if advance_months > pack.advance_fee_max_months:
            problems.append(f"Advance fee of {advance_months} months exceeds the {pack.advance_fee_max_months}-month limit.")
    return problems


def termination_refund(fee_paid_paise: int, period_days: int, days_used: int) -> int:
    """Refund for the unexpired period on termination, without a breakage fee."""
    if period_days <= 0:
        raise ValueError("period_days must be positive")
    unused = max(0, period_days - max(0, days_used))
    return int((Decimal(fee_paid_paise) * unused / period_days).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
