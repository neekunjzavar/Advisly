"""Capital-gains logic for tax-loss harvesting. Deterministic and lot-level."""
from dataclasses import dataclass
from datetime import date

from .rulepack import TAX_RULES, TaxRules


def add_months(d: date, months: int) -> date:
    month = d.month - 1 + months
    year = d.year + month // 12
    month = month % 12 + 1
    last_day = [31, 29 if year % 4 == 0 and (year % 100 != 0 or year % 400 == 0) else 28,
                31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
    return date(year, month, min(d.day, last_day))


def term_for(tax_class: str, acquired_on: date, sold_on: date, rules: TaxRules = TAX_RULES) -> str:
    """Short or long term. Debt funds bought after 1 Apr 2023 are short term at any holding period."""
    if tax_class == "debt_slab":
        return "short"
    months = rules.unlisted_long_term_months if tax_class == "aif" else rules.listed_long_term_months
    return "long" if sold_on > add_months(acquired_on, months) else "short"


def rate_for(tax_class: str, term: str, slab_pct: float, rules: TaxRules = TAX_RULES) -> float:
    """The base rate, before surcharge and cess."""
    if tax_class == "equity":
        return rules.equity_stcg_pct if term == "short" else rules.equity_ltcg_pct
    if term == "long":
        return rules.other_ltcg_pct
    return slab_pct


def surcharge_pct(total_income: float, rules: TaxRules = TAX_RULES) -> float:
    """Surcharge rate for a total income. Marginal relief near each threshold is not modelled."""
    rate = 0.0
    for above, pct in rules.surcharge_bands:
        if total_income > above:
            rate = pct
    return rate


def _capped(gain_type: str, surcharge: float, rules: TaxRules) -> float:
    """Equity gains and long-term gains carry at most the capped surcharge; slab-taxed gains carry the full rate."""
    return surcharge if gain_type == "stcg_slab" else min(surcharge, rules.capital_gains_surcharge_cap_pct)


def effective_rate(tax_class: str, term: str, slab_pct: float, income: float = 0.0, rules: TaxRules = TAX_RULES) -> float:
    """Rate including surcharge and cess, for estimating the tax on one sale."""
    base = rate_for(tax_class, term, slab_pct, rules)
    gain_type = "stcg_slab" if term == "short" and tax_class != "equity" else "other"
    sur = _capped(gain_type, surcharge_pct(income, rules), rules)
    return base * (1 + sur / 100) * (1 + rules.cess_pct / 100)


@dataclass
class YearGains:
    """Realised gains for the tax year, split by how they are taxed."""

    stcg_equity: float = 0.0
    stcg_slab: float = 0.0
    ltcg_equity: float = 0.0
    ltcg_other: float = 0.0
    st_loss: float = 0.0  # positive number
    lt_loss: float = 0.0  # positive number


def summarise_gains(rows: list[tuple[str, str, float]]) -> YearGains:
    """rows: (tax_class, term, amount)."""
    y = YearGains()
    for tax_class, term, amount in rows:
        if amount < 0:
            if term == "short":
                y.st_loss += -amount
            else:
                y.lt_loss += -amount
        elif term == "short":
            if tax_class == "equity":
                y.stcg_equity += amount
            else:
                y.stcg_slab += amount
        elif tax_class == "equity":
            y.ltcg_equity += amount
        else:
            y.ltcg_other += amount
    return y


def tax_due(y: YearGains, slab_pct: float, rules: TaxRules = TAX_RULES, income: float = 0.0) -> float:
    """Tax on capital gains after set-off, including surcharge and cess.

    Short-term losses can offset short- or long-term gains. Long-term losses can offset
    long-term gains only. The exemption on equity LTCG applies after set-off. `income` is the
    client's other income for the year; with the gains it sets the surcharge band. Surcharge is
    capped for equity and long-term gains, and cess is charged on tax plus surcharge.
    """
    st_loss, lt_loss = y.st_loss, y.lt_loss
    buckets = {
        "stcg_slab": (y.stcg_slab, slab_pct, "short"),
        "stcg_equity": (y.stcg_equity, rules.equity_stcg_pct, "short"),
        "ltcg_other": (y.ltcg_other, rules.other_ltcg_pct, "long"),
        "ltcg_equity": (y.ltcg_equity, rules.equity_ltcg_pct, "long"),
    }
    remaining: dict[str, float] = {k: v[0] for k, v in buckets.items()}

    for name in sorted(buckets, key=lambda k: -buckets[k][1]):
        if buckets[name][2] != "long":
            continue
        used = min(lt_loss, remaining[name])
        remaining[name] -= used
        lt_loss -= used
    for name in sorted(buckets, key=lambda k: -buckets[k][1]):
        used = min(st_loss, remaining[name])
        remaining[name] -= used
        st_loss -= used

    taxable_ltcg_equity = max(0.0, remaining["ltcg_equity"] - rules.equity_ltcg_exemption)
    base = {
        "stcg_slab": remaining["stcg_slab"] * slab_pct / 100,
        "stcg_equity": remaining["stcg_equity"] * rules.equity_stcg_pct / 100,
        "ltcg_other": remaining["ltcg_other"] * rules.other_ltcg_pct / 100,
        "ltcg_equity": taxable_ltcg_equity * rules.equity_ltcg_pct / 100,
    }
    surcharge = surcharge_pct(income + sum(remaining.values()), rules)
    with_surcharge = sum(t * (1 + _capped(k, surcharge, rules) / 100) for k, t in base.items())
    return with_surcharge * (1 + rules.cess_pct / 100)


def harvest_saving(current: YearGains, extra_loss: float, term: str, slab_pct: float, income: float = 0.0) -> float:
    """Tax saved this year by realising a further loss, including surcharge and cess."""
    after = YearGains(**current.__dict__)
    if term == "short":
        after.st_loss += extra_loss
    else:
        after.lt_loss += extra_loss
    return max(0.0, tax_due(current, slab_pct, income=income) - tax_due(after, slab_pct, income=income))
