"""Reads a photographed ID card with Tesseract OCR, then parses it with fixed rules.

The OCR engine runs on this server, so the image never leaves it. Parsing is plain code:
a model does not decide what the PAN or date of birth is.
"""
import logging
import re
import shutil
import struct
import subprocess
import tempfile
from datetime import date
from difflib import SequenceMatcher
from pathlib import Path

from ..config import get_settings

log = logging.getLogger(__name__)

_LETTER_FIX = str.maketrans({"0": "O", "1": "I", "2": "Z", "5": "S", "8": "B", "6": "G"})
_DIGIT_FIX = str.maketrans({"O": "0", "D": "0", "Q": "0", "I": "1", "L": "1", "Z": "2", "S": "5", "B": "8", "G": "6"})
_DATE = re.compile(r"(\d{2})\s*[/\-.]\s*(\d{2})\s*[/\-.]\s*(\d{4})")
_PAN = re.compile(r"^[A-Z]{5}[0-9]{4}[A-Z]$")


def _binary() -> str | None:
    configured = get_settings().tesseract_cmd
    if configured:
        return configured if Path(configured).exists() else None
    return shutil.which("tesseract")


def available() -> bool:
    return _binary() is not None


def read_text(image: bytes, suffix: str = ".png", psm: int = 6) -> str | None:
    """Text on the image, or None when OCR is not installed or fails.

    psm 6 reads the card as one block of text, which keeps lines in order. psm 11 looks for scattered text anywhere,
    which finds a line the block reading skipped (a number set apart from the rest, say) but loses the order."""
    binary = _binary()
    if binary is None:
        return None
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / f"doc{suffix}"
        path.write_bytes(image)
        try:
            done = subprocess.run([binary, str(path), "stdout", "-l", "eng", "--psm", str(psm)],  # noqa: S603
                                  capture_output=True, timeout=30, check=False)
        except (OSError, subprocess.TimeoutExpired):
            log.exception("OCR failed")
            return None
    if done.returncode != 0:
        log.warning("OCR exited %s: %s", done.returncode, done.stderr[:200])
        return None
    return done.stdout.decode("utf-8", "replace")


def _as_pan(token: str) -> str:
    if len(token) != 10:
        return ""
    fixed = token[:5].translate(_LETTER_FIX) + token[5:9].translate(_DIGIT_FIX) + token[9].translate(_LETTER_FIX)
    return fixed if _PAN.match(fixed) else ""


def find_pan(text: str, expected: str = "") -> str:
    """A PAN on the card once common OCR confusions are undone: O/0, I/1, S/5 and the like, a closing J read as a
    bracket, and one stray character (a D read as DO). Dropping a stray character can leave more than one reading, so
    the one equal to `expected` (the PAN the person entered) wins when it is among them. Callers still compare the
    result with that PAN, so a loose reading can confirm the right PAN but never pass a wrong one."""
    candidates: list[str] = []
    for raw in re.split(r"\s+", text.upper()):
        raw = re.sub(r"[)\]}]$", "J", raw.replace("|", "I"))
        token = re.sub(r"[^A-Z0-9]", "", raw)
        if found := _as_pan(token):
            candidates.append(found)
        elif len(token) == 11:
            candidates += [found for i in range(11) if (found := _as_pan(token[:i] + token[i + 1:]))]
    if expected and expected in candidates:
        return expected
    return candidates[0] if candidates else ""


def _mask_group(token: str) -> bool:
    """A masked group like XXXX, allowing a misread or extra character (XXXXK, XXX*)."""
    return 3 <= len(token) <= 5 and sum(c in "Xx*" for c in token) >= 3


def find_aadhaar(text: str) -> tuple[str, bool]:
    """Last four digits of an Aadhaar number printed on the card, and whether all twelve were visible."""
    for line in text.splitlines():
        tokens = re.findall(r"[0-9A-Za-z*]+", line)
        for i in range(2, len(tokens)):
            last, a, b = tokens[i], tokens[i - 2], tokens[i - 1]
            if not re.fullmatch(r"\d{4}", last):
                continue
            if re.fullmatch(r"[2-9]\d{3}", a) and re.fullmatch(r"\d{4}", b):
                return last, True
            if _mask_group(a) and _mask_group(b):
                return last, False
    return "", False


def find_dates(text: str) -> list[str]:
    found = []
    for d, m, y in _DATE.findall(text):
        try:
            found.append(date(int(y), int(m), int(d)).isoformat())
        except ValueError:
            continue
    return found


def name_on_document(name: str, text: str) -> bool:
    """Every part of the name appears on the card, allowing one or two misread letters."""
    def norm(word: str) -> str:
        # OCR confuses l, I and 1, and O and 0; fold them the same way on both sides.
        return re.sub(r"[^a-z]", "", word.lower().replace("1", "i").replace("l", "i").replace("0", "o"))

    words = [norm(w) for w in text.split()]
    words = [w for w in words if w]
    parts = [norm(p) for p in name.split()]
    parts = [p for p in parts if p]
    if not parts or not words:
        return False
    return all(any(SequenceMatcher(None, p, w).ratio() >= 0.8 for w in words) for p in parts)


def image_size(data: bytes) -> tuple[int, int] | None:
    """Width and height of a PNG or JPEG, read from its header. None if unrecognised."""
    if data[:8] == b"\x89PNG\r\n\x1a\n" and len(data) >= 24:
        return struct.unpack(">II", data[16:24])
    if data[:2] == b"\xff\xd8":
        i = 2
        while i + 9 < len(data):
            if data[i] != 0xFF:
                i += 1
                continue
            marker = data[i + 1]
            if marker in (0xC0, 0xC1, 0xC2):
                h, w = struct.unpack(">HH", data[i + 5:i + 9])
                return w, h
            if marker in (0xD8, 0x01) or 0xD0 <= marker <= 0xD7:
                i += 2
                continue
            i += 2 + struct.unpack(">H", data[i + 2:i + 4])[0]
        return None
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return (0, 0)
    return None
