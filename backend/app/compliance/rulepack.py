"""Versioned, deterministic regulatory parameters.

No LLM reads or decides these values. Limits are data with citations, so a change in
regulation is a new pack rather than a code rewrite. Every decision records the pack it
used, which lets an inspector see which rule applied at the time.

Status: verified 2026-11-06 from secondary sources (see docs/SPEC_DECISIONS.md).
Needs review by a compliance professional before production use.
"""
from dataclasses import dataclass, field
from decimal import Decimal


@dataclass(frozen=True)
class Band:
    target: float
    low: float
    high: float


# Asset-allocation bands by risk category, in percent.
#
# Source: none external. SEBI requires that advice suit the client's risk profile (IA Regulations,
# reg. 17(a)) and that the firm has a documented process for choosing investments (reg. 17(b)), but it
# does not publish categories or percentages. Every number below is this platform's illustrative house
# policy, written for the demo and not yet reviewed or approved by a compliance officer. A firm adopting
# Advisly replaces this table with its own approved policy as a new rule pack. See docs/RISK_PROFILING.md.
ALLOCATION_BANDS: dict[str, dict[str, Band]] = {
    "Conservative": {
        "equity": Band(20, 10, 30), "debt": Band(65, 55, 75),
        "alternatives": Band(5, 0, 10), "cash": Band(10, 5, 20),
    },
    "Moderately Conservative": {
        "equity": Band(35, 25, 45), "debt": Band(50, 40, 60),
        "alternatives": Band(10, 0, 15), "cash": Band(5, 2, 15),
    },
    "Moderate": {
        "equity": Band(50, 40, 60), "debt": Band(35, 25, 45),
        "alternatives": Band(10, 0, 15), "cash": Band(5, 2, 10),
    },
    "Moderately Aggressive": {
        "equity": Band(65, 55, 75), "debt": Band(20, 10, 30),
        "alternatives": Band(12, 0, 20), "cash": Band(3, 1, 10),
    },
    "Aggressive": {
        "equity": Band(80, 70, 90), "debt": Band(8, 0, 20),
        "alternatives": Band(10, 0, 20), "cash": Band(2, 1, 8),
    },
}

RISK_CATEGORIES = list(ALLOCATION_BANDS)


@dataclass(frozen=True)
class RulePack:
    id: str
    title: str
    effective_from: str
    fee_flat_cap_rupees: int
    fee_aua_cap_pct: Decimal
    fee_cap_categories: tuple[str, ...]
    advance_fee_max_months: int
    gst_pct: Decimal
    record_retention_years: int
    grievance_atr_days: int
    risk_review_months: int
    ai_disclosure_required: bool
    aif_min_ticket_rupees: int
    citations: dict[str, str] = field(default_factory=dict)


SEBI_IA_2025 = RulePack(
    id="SEBI-IA-2025",
    title="SEBI Investment Advisers rules, current",
    effective_from="2025-01-08",
    fee_flat_cap_rupees=151_000,
    fee_aua_cap_pct=Decimal("2.5"),
    fee_cap_categories=("individual", "huf"),
    advance_fee_max_months=12,
    gst_pct=Decimal("18"),
    record_retention_years=5,
    grievance_atr_days=21,
    risk_review_months=12,
    ai_disclosure_required=True,
    aif_min_ticket_rupees=10_000_000,
    citations={
        "fee_caps": "SEBI IA guidelines, Jan 2025: ₹1,51,000 fixed or 2.5% of AUA per annum per family",
        "fee_scope": "Circular SEBI/HO/MIRSD/MIRSD-PoD/P/CIR/2025/48: individual and HUF clients only",
        "advance_fee": "Circular SEBI/HO/MIRSD/MIRSD-PoD/P/CIR/2025/48: advance fee up to one year",
        "ai_disclosure": "Circular SEBI/HO/MIRSD/MIRSD-PoD-1/P/CIR/2025/003: disclose extent of AI use at agreement",
        "ai_responsibility": "IA Regulations reg. 15(14): adviser solely responsible for AI-assisted advice",
        "segregation": "IA Regulations: family-level segregation of advisory and distribution",
        "implementation": "IA Master Circular: implementation in direct schemes, no fee, client not obliged",
        "grievance": "SCORES 2.0: Action Taken Report within 21 days",
        "retention": "IA Regulations: records kept at least five years",
        "risk_profiling": "IA Regulations reg. 16: profile the client's capacity and willingness to bear loss before advising",
        "suitability": "IA Regulations reg. 17(a): all advice appropriate to the client's risk profile",
    },
)

SEBI_IA_2020 = RulePack(
    id="SEBI-IA-2020",
    title="Historic limits, as written in the project blueprint",
    effective_from="2020-10-01",
    fee_flat_cap_rupees=125_000,
    fee_aua_cap_pct=Decimal("2.5"),
    fee_cap_categories=("individual", "huf", "non_individual", "accredited"),
    advance_fee_max_months=6,
    gst_pct=Decimal("18"),
    record_retention_years=5,
    grievance_atr_days=21,
    risk_review_months=12,
    ai_disclosure_required=False,
    aif_min_ticket_rupees=10_000_000,
    citations={"fee_caps": "SEBI IA guidelines, Sep 2020: ₹1,25,000 fixed or 2.5% of AUA (superseded)"},
)

RULE_PACKS = {p.id: p for p in (SEBI_IA_2025, SEBI_IA_2020)}
DEFAULT_PACK = SEBI_IA_2025


def get_pack(pack_id: str | None) -> RulePack:
    return RULE_PACKS.get(pack_id or "", DEFAULT_PACK)


@dataclass(frozen=True)
class TaxRules:
    """Capital-gains parameters for tax year 2026-27 under the Income-tax Act, 2025."""

    id: str = "IT-ACT-2025-TY2026-27"
    equity_stcg_pct: float = 20.0
    equity_ltcg_pct: float = 12.5
    other_ltcg_pct: float = 12.5
    equity_ltcg_exemption: float = 125_000.0
    listed_long_term_months: int = 12
    unlisted_long_term_months: int = 24
    loss_carry_forward_years: int = 8
    # Health and Education Cess, charged on income tax plus surcharge.
    cess_pct: float = 4.0
    # Surcharge for individuals and HUFs under the default (new) regime: (total income above, rate).
    surcharge_bands: tuple[tuple[float, float], ...] = ((5_000_000, 10.0), (10_000_000, 15.0), (20_000_000, 25.0))
    # Surcharge on equity gains and on long-term gains is capped at this rate.
    capital_gains_surcharge_cap_pct: float = 15.0


TAX_RULES = TaxRules()


def indian_fy(d) -> str:
    start = d.year if d.month >= 4 else d.year - 1
    return f"{start}-{str(start + 1)[-2:]}"
