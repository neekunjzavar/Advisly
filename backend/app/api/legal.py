"""Facts the Terms of Service and Privacy Notice quote, served from the same settings and rule pack the platform
enforces, so the published documents cannot drift from what the software actually does."""
from urllib.parse import urlparse

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..compliance.rulepack import get_pack
from ..config import get_settings
from ..db import get_db
from ..models import Firm

router = APIRouter()

# Bump a version whenever the wording changes in a way people must agree to again.
TERMS_VERSION = "2026-11-09"
PRIVACY_VERSION = "2026-11-09"
EFFECTIVE_DATE = "9 November 2026"


def ai_processing() -> dict:
    """Where personal data goes when an AI model is asked about it."""
    provider = get_settings().resolved_llm_provider
    if provider == "anthropic":
        return {"provider": "anthropic", "where": "Anthropic PBC, United States",
                "cross_border": True,
                "summary": "Requests to the AI model go to Anthropic PBC in the United States. Anthropic does not "
                           "train its models on this data under its commercial terms."}
    if provider == "vllm" and (urlparse(get_settings().vllm_base_url).hostname or "").endswith(".googleapis.com"):
        return {"provider": "google", "where": "Google LLC (Gemini API), United States", "cross_border": True,
                "summary": "Requests to the AI model go to Google's Gemini API, run by Google LLC in the United States. "
                           "On Google's free tier Google may use this data to improve its products, so this deployment "
                           "runs on fictional data only."}
    if provider == "vllm":
        return {"provider": "self_hosted", "where": "The adviser's own servers", "cross_border": False,
                "summary": "The AI model runs on the adviser's own servers. Nothing is sent to an outside AI company."}
    return {"provider": "none", "where": "Not used", "cross_border": False,
            "summary": "No AI model is connected. Fixed rules do all the work."}


@router.get("/legal", tags=["Auth"], summary="Versions and facts behind the Terms of Service and Privacy Notice")
def legal(db: Session = Depends(get_db)):
    s = get_settings()
    firm = db.scalar(select(Firm).order_by(Firm.created_at).limit(1))
    pack = get_pack(firm.rule_pack if firm else None)
    return {
        "terms_version": TERMS_VERSION,
        "privacy_version": PRIVACY_VERSION,
        "effective_date": EFFECTIVE_DATE,
        "sandbox": True,
        "firm": {"name": firm.name if firm else "The adviser", "sebi_reg_no": firm.sebi_reg_no if firm else "",
                 "grievance_email": s.grievance_email, "privacy_email": s.privacy_email},
        "rules": {"pack": pack.id, "fee_flat_cap_rupees": pack.fee_flat_cap_rupees,
                  "fee_aua_cap_pct": float(pack.fee_aua_cap_pct), "grievance_days": pack.grievance_atr_days,
                  "record_retention_years": pack.record_retention_years, "risk_review_months": pack.risk_review_months},
        "ai": ai_processing(),
        "data_region": s.data_region,
        "email_delivery": "smtp" if s.smtp_host else "sandbox",
    }
