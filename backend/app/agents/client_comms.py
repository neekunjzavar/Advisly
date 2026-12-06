"""Client Communications Agent. Every outgoing draft passes a prohibited-claims filter."""
import re

from sqlalchemy.orm import Session

from .. import trading
from ..compliance.fees import inr
from ..llm.guard import indian_grouping, ungrounded_amounts
from ..models import Client, Instrument, Proposal
from .base import run_agent

PROHIBITED: list[tuple[str, re.Pattern]] = [
    ("assured or guaranteed returns", re.compile(r"\b(guarantee[ds]?|assured|sure[- ]shot|risk[- ]free|no risk|fixed returns?)\b", re.I)),
    ("promise of an outcome", re.compile(r"\b(will (?:definitely |surely )?(?:double|grow|rise|beat|outperform)|cannot lose|can't lose)\b", re.I)),
    ("unverified past performance", re.compile(r"\b(?:returned|delivered|earned|generated)\s+\d+(?:\.\d+)?\s?%", re.I)),
    ("implied SEBI endorsement", re.compile(r"\bSEBI[- ](?:approved|certified|endorsed|recommended)\b", re.I)),
]


_SIGN_OFF = re.compile(r"\n\s*(?:best|warm|kind)?\s*(?:regards|wishes|sincerely|thanks|thank you|yours[\w ]*)[,!.]?\s*(?:\n.*)?\Z",
                       re.I | re.S)


def without_sign_off(text: str) -> str:
    """Drops a closing "Best regards, [Your Name]": the app shows who the advice is from."""
    return _SIGN_OFF.sub("", text).rstrip()


def lint(text: str) -> list[str]:
    return [label for label, pattern in PROHIBITED if pattern.search(text)]


REQUIRED_WORDING = "Investments carry market risk. You are free to decline, or to act through anyone else."


def has_preamble(text: str) -> bool:
    return re.match(r"\s*(here is|here's|here are|sure|certainly|below is|okay|ok,)\b", text, re.I) is not None


_CLASS_WORDS = {"equity": "equity", "equities": "equity", "stocks": "equity", "shares": "equity", "debt": "debt", "bonds": "debt",
                "bond": "debt", "gold": "alternatives", "alternatives": "alternatives", "alternative": "alternatives", "cash": "cash"}
_CLASS = r"(equity|equities|stocks|shares|debt|bonds?|gold|alternatives?|cash)"
_LOWER = re.compile(r"\b(?:reduc\w*|lower\w*|cut\w*|trim\w*|decreas\w*)\s+(?:your\s+|the\s+|our\s+)?(?:share\s+of\s+|exposure\s+to\s+)?" + _CLASS, re.I)
_RAISE = re.compile(r"\b(?:increas\w*|rais\w*|boost\w*|add\w*\s+to|top\w*\s+up)\s+(?:your\s+|the\s+|our\s+)?(?:share\s+of\s+|exposure\s+to\s+)?" + _CLASS, re.I)


def misstated_classes(text: str, sold: set[str], bought: set[str]) -> list[str]:
    """Asset classes the note says are cut or raised when no trade does that: "sell an equity fund to reduce debt"."""
    wrong = []
    for pattern, moved, verb in ((_LOWER, sold, "reduces"), (_RAISE, bought, "raises")):
        for m in pattern.finditer(text):
            cls = _CLASS_WORDS[m.group(1).lower()]
            if cls not in moved:
                wrong.append(f"says it {verb} {m.group(1).lower()}, but no trade does")
    return wrong


def quality_problems(text: str, first_name: str, amounts: list[float] | None = None,
                     classes: tuple[set[str], set[str]] | None = None) -> list[str]:
    """Reject drafts that are not fit to send, even if they say nothing unlawful."""
    problems = []
    if classes is not None:
        problems += misstated_classes(text, *classes)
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
        # Exactly what will be traded (whole shares for stocks and ETFs, a rupee amount for funds), with each one's asset
        # class, so the note cannot say a sale of an equity fund cuts debt.
        cls = {leg["instrument_id"]: (ins.asset_class if (ins := db.get(Instrument, leg["instrument_id"])) else "")
               for leg in proposal.legs}
        legs = "; ".join(trading.describe(leg) for leg in proposal.legs)
        kinds = "; ".join(f"{leg['name']} is {cls[leg['instrument_id']] or 'of unknown class'}" for leg in proposal.legs)
        sold = {cls[leg["instrument_id"]] for leg in proposal.legs if leg["side"] == "sell"}
        bought = {cls[leg["instrument_id"]] for leg in proposal.legs if leg["side"] == "buy"}
        first = client.name.split()[0]
        system = (f"You are an Indian investment adviser writing directly to your client, {first}. Output only the note itself, "
                  f"starting with 'Hi {first},'. Plain language, under 90 words. This is a recommendation and nothing has "
                  "happened yet: say what you recommend and why, using words like 'I recommend'. Never promise returns, never "
                  "quote past performance, and never suggest the recommendation may not suit them. A sale lowers the asset class "
                  "of what is sold and a purchase raises the class of what is bought; never say a trade moves any other class. "
                  "Do not sign off: the app shows who it is from.")
        draft = ctx.llm_text("explain", system, f"First name: {first}\nReason: {proposal.summary}\nTrades: {legs}\n"
                             f"Asset classes: {kinds}", lambda: fallback)
        draft = without_sign_off(draft)
        sells = sum(leg["amount"] for leg in proposal.legs if leg["side"] == "sell")
        buys = sum(leg["amount"] for leg in proposal.legs if leg["side"] == "buy")
        hits = lint(draft) + quality_problems(draft, first, [leg["amount"] for leg in proposal.legs] + [sells, buys], (sold, bought))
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
