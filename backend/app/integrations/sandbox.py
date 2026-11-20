"""Simulators for regulated external systems.

Real access to these needs licences or memberships. Each function has the same shape a
production adapter would take, so replacing one does not touch the agents. Responses are
deterministic for a given input, which keeps tests and demos repeatable.
"""
import hashlib
import random
from datetime import date, timedelta

SANDBOX_LABEL = "sandbox"


def _seed(value: str) -> int:
    return int(hashlib.sha256(value.encode()).hexdigest()[:8], 16)


# --- Identity -------------------------------------------------------------------------

SAMPLE_DOCUMENTS: dict[str, dict] = {
    "clean": {"document_type": "PAN", "pan": "ABCPK1234F", "name": "Kavya Raman", "date_of_birth": "1988-03-14",
              "aadhaar_last4": "4821"},
    "mismatch": {"document_type": "PAN", "pan": "XYZPS9876K", "name": "Rohan Sethi", "date_of_birth": "1979-11-02",
                 "aadhaar_last4": "7310"},
}


def ckyc_lookup(pan: str) -> dict:
    """Simulated rule: PANs ending in Z have no existing CKYC record."""
    if pan.endswith("Z"):
        return {"found": False, "source": SANDBOX_LABEL}
    kin = str(_seed(pan)).zfill(14)[:14]
    return {"found": True, "kin_masked": f"XXXXXXXXXX{kin[-4:]}", "source": SANDBOX_LABEL}


def digilocker_verify(pan: str, name: str, date_of_birth: str) -> dict:
    """Simulated rule: the second sample identity holds a different name at the issuer."""
    registered = {"XYZPS9876K": ("Rohan Vikram Sehgal", date_of_birth)}.get(pan, (name, date_of_birth))
    return {"registered_name": registered[0], "registered_dob": registered[1], "issuer": "Income Tax Department",
            "source": SANDBOX_LABEL}


def video_ipv(client_id: str) -> dict:
    rng = random.Random(_seed(client_id))
    return {"liveness": round(rng.uniform(0.93, 0.995), 3), "face_match": round(rng.uniform(0.91, 0.99), 3),
            "geo_in_india": True, "source": SANDBOX_LABEL}


def esign_request(agreement_id: str) -> dict:
    ref = "ESIGN-" + hashlib.sha256(agreement_id.encode()).hexdigest()[:12].upper()
    return {"ref": ref, "signing_url": f"/sandbox/esign/{ref}", "source": SANDBOX_LABEL}


# --- Payments -------------------------------------------------------------------------

def collection_link(invoice_number: str, total_paise: int) -> dict:
    ref = "PAY-" + hashlib.sha256(f"{invoice_number}:{total_paise}".encode()).hexdigest()[:12].upper()
    return {"ref": ref, "channels": ["UPI", "netbanking", "CeFCoM"], "source": SANDBOX_LABEL}


# --- SCORES ---------------------------------------------------------------------------

_SCORES_POOL = [
    ("Refund not received after I terminated my advisory agreement two months ago. The fee for the unused "
     "quarter has still not been returned.", "Fee refund"),
    ("My adviser recommended a fund that is far riskier than the conservative profile I agreed to.",
     "Unsuitable advice"),
    ("I was charged more than the agreed fee this quarter and nobody responded to my emails.", "Excess fee"),
    ("The rebalancing order was placed a day late and I lost money on the delay.", "Service delay"),
    ("I received a call promising guaranteed returns of 18 percent if I renewed my subscription.",
     "Misleading communication"),
]


def scores_pull(firm_id: str, cursor: int) -> list[dict]:
    """Return one new complaint per call, cycling through the pool."""
    text, _ = _SCORES_POOL[cursor % len(_SCORES_POOL)]
    return [{"scores_ref": f"SEBIE/SBX/{date.today().year}/{100000 + cursor}", "complainant": "Sandbox Complainant",
             "text": text, "received_on": date.today().isoformat(), "source": SANDBOX_LABEL}]


def scores_file_atr(scores_ref: str, atr: str) -> dict:
    return {"accepted": True, "ack": "ATR-" + hashlib.sha256(f"{scores_ref}{atr}".encode()).hexdigest()[:10].upper(),
            "source": SANDBOX_LABEL}


# --- News -----------------------------------------------------------------------------

NEWS_TEMPLATES = [
    ("SEBI filing", "{name} reports stable quarterly flows and no change to its mandate", 0.2),
    ("Exchange filing", "{name} discloses a rating downgrade of a major underlying holding", -0.7),
    ("Regulatory feed", "Regulator opens a routine review covering the segment of {name}", -0.3),
    ("Company filing", "{name} reports strong earnings growth and improved cash flows", 0.6),
    ("Market wire", "Liquidity tightens in the segment of {name} as redemptions rise", -0.5),
    ("Fund house note", "{name} cuts its expense ratio for direct-plan investors", 0.4),
]


def fetch_news(instruments: list[tuple[str, str]], day_seed: str, count: int = 6) -> list[dict]:
    rng = random.Random(_seed(day_seed))
    picks = rng.sample(instruments, min(count, len(instruments)))
    out = []
    for instrument_id, name in picks:
        source, template, _ = rng.choice(NEWS_TEMPLATES)
        out.append({"instrument_id": instrument_id, "source": source, "headline": template.format(name=name)})
    return out


def next_business_day(d: date) -> date:
    d += timedelta(days=1)
    while d.weekday() >= 5:
        d += timedelta(days=1)
    return d
