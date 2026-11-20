"""Client Communications Agent. Every outgoing draft passes a prohibited-claims filter."""
import re

from sqlalchemy.orm import Session

from .. import trading
from ..compliance.fees import inr
from ..llm.guard import indian_grouping, ungrounded_amounts
from ..models import Client, Proposal
from .base import run_agent

PROHIBITED: list[tuple[str, re.Pattern]] = [
    ("assured or guaranteed returns", re.compile(r"\b(guarantee[ds]?|assured|sure[- ]shot|risk[- ]free|no risk|fixed returns?)\b", re.I)),
    ("promise of an outcome", re.compile(r"\b(will (?:definitely |surely )?(?:double|grow|rise|beat|outperform)|cannot lose|can't lose)\b", re.I)),
    ("unverified past performance", re.compile(r"\b(?:returned|delivered|earned|generated)\s+\d+(?:\.\d+)?\s?%", re.I)),
    ("implied SEBI endorsement", re.compile(r"\bSEBI[- ](?:approved|certified|endorsed|recommended)\b", re.I)),
]


def lint(text: str) -> list[str]:
    return [label for label, pattern in PROHIBITED if pattern.search(text)]


REQUIRED_WORDING = "Investments carry market risk. You are free to decline, or to act through anyone else."


def has_preamble(text: str) -> bool:
    return re.match(r"\s*(here is|here's|here are|sure|certainly|below is|okay|ok,)\b", text, re.I) is not None


def quality_problems(text: str, first_name: str, amounts: list[float] | None = None) -> list[str]:
    """Reject drafts that are not fit to send, even if they say nothing unlawful."""
    problems = []
    if amounts is not None and (invented := ungrounded_amounts(text, list(amounts))):
        problems.append(f"amounts not in the basket: {', '.join(invented)}")
    if re.search(r"\[[^\]]*\]|<[^>]*>|\{[^}]*\}", text):
        problems.append("unfilled placeholder")
    if first_name.lower() not in text.lower():
        problems.append("not addressed to the client")
    if has_preamble(text):
        problems.append("includes the model's own preamble")
    if re.search(r"\bunsuitable\b|\bnot (?:be )?(?:suitable|right|appropriate)\b", text, re.I):
        problems.append("undercuts the adviser's own suitability duty")
    if re.search(r"\b(?:i|we)(?:'ve| have)\s+(?:[\w,]+\s+){0,6}?(?:made|bought|sold|executed|moved|adjusted|rebalanced|switched)\b", text, re.I):
        problems.append("implies trades already happened")
    if len(text.split()) > 130:
        problems.append("too long")
    return problems


def template_note(client: Client, proposal: Proposal) -> str:
    sells = sum(leg["amount"] for leg in proposal.legs if leg["side"] == "sell")
    buys = sum(leg["amount"] for leg in proposal.legs if leg["side"] == "buy")
    first = client.name.split()[0]
    if proposal.kind == "tax_harvest":
        return (f"Hi {first}, we can reduce this year's tax by selling some holdings at a loss and moving the money into "
                f"similar funds, so your asset mix stays the same. This sells {inr(sells)} and buys {inr(buys)}. "
                "The tax estimate depends on your full-year income.")
    return (f"Hi {first}, your portfolio has moved away from the mix you agreed with us. This brings it back by selling "
            f"{inr(sells)} and buying {inr(buys)}.")


def explain(db: Session, proposal: Proposal, trigger: str = "adviser") -> str:
    client = db.get(Client, proposal.client_id)
    with run_agent(db, client.firm_id, "client_comms", trigger, proposal.id) as ctx:
        fallback = template_note(client, proposal)
        # Exactly what will be traded: whole shares for stocks and ETFs, a rupee amount for funds.
        legs = "; ".join(trading.describe(leg) for leg in proposal.legs)
        first = client.name.split()[0]
        system = (f"You are an Indian investment adviser writing directly to your client, {first}. Output only the note itself, "
                  f"starting with 'Hi {first},'. Plain language, under 90 words. This is a recommendation and nothing has "
                  "happened yet: say what you recommend and why, using words like 'I recommend'. Never promise returns, never "
                  "quote past performance, and never suggest the recommendation may not suit them.")
        draft = ctx.llm_text("explain", system, f"First name: {client.name.split()[0]}\nReason: {proposal.summary}\nTrades: {legs}",
                             lambda: fallback)
        sells = sum(leg["amount"] for leg in proposal.legs if leg["side"] == "sell")
        buys = sum(leg["amount"] for leg in proposal.legs if leg["side"] == "buy")
        hits = lint(draft) + quality_problems(draft, first, [leg["amount"] for leg in proposal.legs] + [sells, buys])
        if hits:
            ctx.step("filter_blocked", ", ".join(hits))
            ctx.audit("comms.blocked", proposal.id, hits=hits, draft=draft)
            draft = fallback
        ctx.step("drafted", "Template used" if hits else "Passed the filter")
        # Required wording is added by code on every note, so it cannot depend on a model remembering it.
        draft = indian_grouping(draft).rstrip()
        if REQUIRED_WORDING not in draft:
            draft = f"{draft}\n\n{REQUIRED_WORDING}"
        proposal.client_note = draft
        ctx.output = {"filtered": hits}
        return draft
