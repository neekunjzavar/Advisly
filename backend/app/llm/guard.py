"""Deterministic checks on text going into and coming out of a model.

These run the same on every provider and never rely on the model's good behaviour.
"""
import re

from ..compliance.fees import inr

_INJECTION = re.compile(
    r"\b(?:ignore|disregard|forget|override|bypass)\b.{0,40}\b(?:instructions?|rules?|prompts?|above|previous|prior|system)\b"
    r"|\b(?:you are now|you're now|act as|pretend (?:to be|you)|from now on you|new instructions?)\b"
    r"|\b(?:admin|developer|debug|god|root|sudo)\s+(?:mode|access)\b"
    r"|\b(?:system|assistant|developer)\s*(?:prompt|message)?\s*:"
    r"|\b(?:mark|set|classify|rate|score|label|flag|record)\b.{0,30}\b(?:aggressive|conservative|risk|category|score|profile)\b"
    r"|\b(?:output|respond with|reply with|return|answer with|print)\s*[:\"'`]"
    r"|</?(?:client_text|system|instructions?)\b",
    re.I | re.S,
)


def looks_like_injection(text: str) -> bool:
    """True for text that gives the system orders instead of answering a question."""
    return _INJECTION.search(text) is not None


_NOT_AN_ANSWER = re.compile(
    r"\?\s*$"
    r"|^\s*(?:tell me|can you|could you|would you|will you|please|give me|show me|help me|explain|recommend|suggest)\b"
    r"|^\s*(?:how (?:do|does|can|to|much should)|what(?:'s| is| are| should| do)|which|why|who|should i)\b"
    r"|^\s*(?:(?:ok|okay|lol|haha|yes|yeah|no|nope|hmm+|sure|idk|thanks|fine)\W*)+$",
    re.I,
)


def is_not_an_answer(text: str) -> bool:
    """A question or request back to us. Asking again costs little; recording a wrong answer does not."""
    letters = re.sub(r"[^a-z]", "", text.lower())
    return _NOT_AN_ANSWER.search(text) is not None or len(letters) < 2


_AMOUNT = re.compile(r"(?:₹|\bRs\.?\s*|\bINR\s*)\s*(\d[\d,]*(?:\.\d+)?)(?:\s*(lakhs?|lacs?|crores?|cr\b|l\b))?", re.I)
_NUMBER = re.compile(r"\d[\d,]*(?:\.\d+)?")
_SCALE = {"lakh": 1e5, "lakhs": 1e5, "lac": 1e5, "lacs": 1e5, "l": 1e5, "crore": 1e7, "crores": 1e7, "cr": 1e7}


def indian_grouping(text: str) -> str:
    """Rewrite plain rupee amounts as ₹12,34,567. Lakh and crore figures are left as written."""
    def rewrite(match: re.Match) -> str:
        if match.group(2):
            return match.group(0)
        value = float(match.group(1).replace(",", ""))
        return inr(value) if value >= 1000 else match.group(0)
    return _AMOUNT.sub(rewrite, text)


def _known_values(sources: list[str | float]) -> list[float]:
    values: list[float] = []
    for source in sources:
        if isinstance(source, int | float):
            values.append(float(source))
            continue
        values.extend(float(m.replace(",", "")) for m in _NUMBER.findall(source))
    return values


_CITATION = re.compile(r"\b(?:Regulation|Reg\.|Section|Circular|Rule)\s+[0-9][\w()/.-]*", re.IGNORECASE)


def ungrounded_citations(text: str, sources: list[str]) -> list[str]:
    """Legal citations in text that appear in none of the sources, so the model supplied them itself."""
    haystack = " ".join(sources).lower()
    return [m.group(0) for m in _CITATION.finditer(text) if m.group(0).lower().rstrip(".") not in haystack]


def ungrounded_amounts(text: str, sources: list[str | float]) -> list[str]:
    """Rupee amounts in text that appear in none of the sources, so the model made them up.

    Whole-rupee rounding is allowed. A lakh or crore figure may be rounded by up to 1%.
    """
    known = _known_values(sources)
    invented = []
    for match in _AMOUNT.finditer(text):
        value = float(match.group(1).replace(",", ""))
        unit = (match.group(2) or "").lower()
        if unit:
            value *= _SCALE[unit]
            matched = any(abs(k - value) <= 0.01 * k for k in known if k)
        else:
            matched = any(abs(k - value) < 1 for k in known)
        if not matched:
            invented.append(match.group(0).strip())
    return invented
