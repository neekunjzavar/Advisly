"""Deterministic risk scoring. The LLM may hold the conversation; it never produces a score.

Capacity measures what the client can afford to lose. Appetite measures what they are
willing to lose. The final category takes the lower of the two.

Where this comes from
---------------------
SEBI does not publish a risk questionnaire or a scoring method. It sets requirements, and each
registered adviser designs its own questionnaire to meet them. The requirements this module answers:

- SEBI (Investment Advisers) Regulations, 2013, reg. 16 (Risk profiling), as amended:
  16(a) obtain the client's information: age, investment objectives and holding period, income,
        existing investments, risk appetite or tolerance, and liabilities;
  16(b) have a process to assess the risk the client is willing AND able to take, including their
        capacity to absorb loss and whether they are unwilling or unable to accept a loss of capital,
        and interpret answers properly without giving undue weight to any one response;
  16(c) risk-profiling tools must be fit for purpose, with their limitations identified and mitigated;
  16(d) questionnaires must be fair, clear and not misleading: no vague wording, double negatives,
        complex language or leading questions;
  16(e)-(f) tell the client their risk profile, and update the information and assessment periodically.
- Reg. 17 (Suitability): advice must be appropriate to that risk profile (applied in the gatekeeper and
  in rulepack.ALLOCATION_BANDS).
- The project blueprint, section 1.1: a conversational profile measuring capacity and appetite, with
  deterministic bands.

What this module decided itself (not from SEBI, the blueprint or a paper; not yet validated or approved
by a compliance officer): the wording of the eight questions and their answer choices, 0-4 points per
answer, equal weight for every question, scaling each dimension to 0-100, the lower-of-the-two rule
(a common industry practice, chosen here), and the 20-point category cut-offs.

What reg. 16(a) asks for that is collected elsewhere in the app rather than scored here: age (date of
birth, from e-KYC), income and liabilities in rupees and goals (the money plan), and existing
investments (holdings). See docs/RISK_PROFILING.md for the full mapping and open gaps.
"""
from dataclasses import dataclass

from .rulepack import ALLOCATION_BANDS, RISK_CATEGORIES


@dataclass(frozen=True)
class Question:
    key: str
    dimension: str  # capacity | appetite
    prompt: str
    options: dict[str, int]  # answer -> points (0-4)


# Each question names the reg. 16 topic it covers. Wording and points are this platform's own.
QUESTIONS: list[Question] = [
    # 16(a) holding period; 16(b) capacity to absorb loss
    Question("horizon", "capacity", "When will you need most of this money?",
             {"under_3_years": 0, "3_to_5_years": 1, "5_to_7_years": 2, "7_to_10_years": 3, "over_10_years": 4}),
    # 16(a) income; 16(b) capacity
    Question("income_stability", "capacity", "How stable is your income over the next five years?",
             {"very_unstable": 0, "unstable": 1, "somewhat_stable": 2, "stable": 3, "very_stable": 4}),
    # 16(a) existing assets; 16(b) capacity
    Question("emergency_fund", "capacity", "How many months of expenses do you hold in easily available savings?",
             {"none": 0, "under_3_months": 1, "3_to_6_months": 2, "6_to_12_months": 3, "over_12_months": 4}),
    # 16(a) liabilities and borrowings; 16(b) capacity
    Question("liabilities", "capacity", "What share of your monthly income goes to loan repayments?",
             {"over_60_pct": 0, "40_to_60_pct": 1, "20_to_40_pct": 2, "under_20_pct": 3, "none": 4}),
    # 16(b) capacity: obligations the income must meet
    Question("dependents", "capacity", "How many people depend on your income?",
             {"four_or_more": 0, "three": 1, "two": 2, "one": 3, "none": 4}),
    # 16(a) risk tolerance; 16(b) unwilling to accept a loss of capital
    Question("loss_reaction", "appetite", "If your portfolio fell 20% in three months, what would you do?",
             {"sell_everything": 0, "sell_some": 1, "hold": 2, "buy_a_little": 3, "buy_more": 4}),
    # 16(a) investment objectives and risk appetite
    Question("return_vs_risk", "appetite", "Which matters more to you?",
             {"protect_capital": 0, "mostly_protect": 1, "balance": 2, "mostly_grow": 3, "maximise_growth": 4}),
    # 17(d) experience and knowledge to understand the risks
    Question("experience", "appetite", "How much experience do you have with market-linked investments?",
             {"none": 0, "under_2_years": 1, "2_to_5_years": 2, "5_to_10_years": 3, "over_10_years": 4}),
]

QUESTION_BY_KEY = {q.key: q for q in QUESTIONS}


def dimension_score(answers: dict[str, str], dimension: str) -> int:
    questions = [q for q in QUESTIONS if q.dimension == dimension]
    total = sum(q.options[answers[q.key]] for q in questions)
    return round(100 * total / (4 * len(questions)))


def category_for(score: int) -> str:
    return RISK_CATEGORIES[min(score // 20, len(RISK_CATEGORIES) - 1)]


def score_profile(answers: dict[str, str]) -> dict:
    missing = [q.key for q in QUESTIONS if q.key not in answers]
    if missing:
        raise ValueError(f"Unanswered questions: {', '.join(missing)}")
    invalid = [k for k, v in answers.items() if k in QUESTION_BY_KEY and v not in QUESTION_BY_KEY[k].options]
    if invalid:
        raise ValueError(f"Invalid answers for: {', '.join(invalid)}")
    capacity = dimension_score(answers, "capacity")
    appetite = dimension_score(answers, "appetite")
    category = category_for(min(capacity, appetite))
    bands = {k: {"target": b.target, "low": b.low, "high": b.high} for k, b in ALLOCATION_BANDS[category].items()}
    constraint = "capacity" if capacity < appetite else "appetite" if appetite < capacity else "both"
    return {"capacity_score": capacity, "appetite_score": appetite, "category": category,
            "bands": bands, "limiting_factor": constraint}
