"""Auth, dashboard, client and portfolio endpoints."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import ledger
from ..agents.base import ROSTER
from ..agents.gatekeeper import segregation_issue
from ..agents.risk_profiler import readback
from ..compliance.fees import rupees
from ..compliance.rulepack import get_pack
from ..config import get_settings
from ..db import get_db
from ..integrations import sebi_feed
from ..llm.gateway import get_gateway
from ..models import (
    AgentRun,
    Agreement,
    Client,
    ComplianceAlert,
    Family,
    Firm,
    Grievance,
    Instrument,
    Invoice,
    KycRecord,
    PriceTick,
    Proposal,
    RegulatoryUpdate,
    ResearchItem,
    RiskProfile,
)
from ..portfolio import drift_report, latest_profile, valuation
from ..security import (
    Principal,
    get_client_scoped,
    get_principal,
    require_roles,
)
from ..workflows import onboarding
from .accounts import user_payload

router = APIRouter()
STAFF = ("admin", "adviser", "compliance")


@router.get("/me", tags=["Auth"], summary="The signed-in user and firm")
def me(p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    firm = db.get(Firm, p.firm_id)
    user = user_payload(p.user) if p.user else None
    if user and p.client_id:
        # The apps show a client only the set-up screens until onboarding is done.
        client = db.get(Client, p.client_id)
        user["client_status"] = client.status if client else None
    return {"user": user, "actor": p.actor, "role": p.role, "scopes": p.scopes,
            "firm": {"id": firm.id, "name": firm.name, "sebi_reg_no": firm.sebi_reg_no, "rule_pack": firm.rule_pack}}


@router.get("/system", tags=["Auth"], summary="Active LLM mode and integrations")
def system_status(_: Principal = Depends(get_principal)):
    gw = get_gateway()
    settings = get_settings()
    from .. import anchor, market
    from ..agents import memory
    from ..integrations import ocr, vision
    from ..workflows import durable

    from .legal import ai_processing

    return {"llm_provider": gw.provider, "llm_model": gw.model, "llm_available": gw.available(),
            "llm_host": ai_processing()["provider"],
            "router": "go" if settings.router_url else "in-process",
            "workflows": "temporal" if durable.bridge.enabled else "database",
            "audit_anchor": anchor.backend() or "none",
            "embeddings": memory.remote_embedder() or memory.HASH_EMBEDDER,
            "market_feed": market.status() if settings.market_feed else None,
            "ocr": ocr.available(), "face_recognition": vision.available(),
            "integrations": "sandbox", "data": "synthetic"}


@router.get("/dashboard", tags=["Dashboard"], summary="Firm-level overview")
def dashboard(p: Principal = Depends(require_roles(*STAFF)), db: Session = Depends(get_db)):
    from ..advisory import assigned_client_ids

    mine = assigned_client_ids(db, p.user.id) if p.role == "adviser" else None
    q = select(Client).where(Client.firm_id == p.firm_id, Client.status == "active")
    clients = db.scalars(q if mine is None else q.where(Client.id.in_(mine))).all()
    rows, total, breached = [], 0.0, 0
    for c in clients:
        val = valuation(db, c.id)
        profile = latest_profile(db, c.id)
        drift = drift_report(val["weights"], profile.bands) if profile else None
        total += val["total_value"]
        breached += bool(drift and drift["breached"])
        rows.append({"id": c.id, "name": c.name, "value": round(val["total_value"], 2),
                     "category": profile.category if profile else None,
                     "breached": bool(drift and drift["breached"]), "max_drift": drift["max_abs_drift"] if drift else 0})
    aggregate = {k: 0.0 for k in ("equity", "debt", "alternatives", "cash")}
    for c in clients:
        for k, v in valuation(db, c.id)["by_class"].items():
            aggregate[k] += v

    def count(model, *where) -> int:
        q = select(func.count()).select_from(model).where(model.firm_id == p.firm_id, *where)
        if mine is not None and hasattr(model, "client_id"):
            q = q.where(model.client_id.in_(mine))
        elif mine is not None and model is Client:
            q = q.where(Client.id.in_(mine))
        return db.scalar(q) or 0

    runs = db.scalars(select(AgentRun).where(AgentRun.firm_id == p.firm_id).order_by(AgentRun.started_at.desc()).limit(8)).all()
    return {
        "aua": round(total, 2), "active_clients": len(clients),
        "onboarding_clients": count(Client, Client.status == "onboarding"),
        "pending_approval": count(Proposal, Proposal.status == "proposed"),
        "awaiting_client": count(Proposal, Proposal.status == "adviser_approved"),
        "breached_clients": breached,
        "open_alerts": count(ComplianceAlert, ComplianceAlert.status == "open"),
        "open_grievances": count(Grievance, Grievance.status.in_(("open", "atr_drafted"))),
        "agent_runs": count(AgentRun),
        "agents": len(ROSTER),
        "allocation": {k: round(v, 2) for k, v in aggregate.items()},
        "clients": sorted(rows, key=lambda r: -r["max_drift"]),
        "recent_runs": [run_summary(r) for r in runs],
    }


def run_summary(r: AgentRun) -> dict:
    return {"id": r.id, "agent": r.agent, "trigger": r.trigger, "status": r.status, "llm_mode": r.llm_mode,
            "duration_ms": r.duration_ms, "started_at": r.started_at.isoformat() + "Z", "subject_id": r.subject_id,
            "steps": len(r.steps), "output": r.output}


class NewClient(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    email: EmailStr
    category: str = Field(default="individual", pattern="^(individual|huf|non_individual|accredited)$")
    family_id: str | None = None
    family_name: str | None = None
    relationship_to_head: str = Field(default="self", pattern="^(self|dependent_spouse|dependent_child|dependent_parent)$")


def client_row(db: Session, c: Client) -> dict:
    val = valuation(db, c.id)
    profile = latest_profile(db, c.id)
    return {"id": c.id, "name": c.name, "email": c.email, "category": c.category, "status": c.status, "family_id": c.family_id,
            "family": c.family.name, "value": round(val["total_value"], 2), "risk_category": profile.category if profile else None}


@router.get("/clients", tags=["Clients"], summary="List clients")
def list_clients(p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    if p.role == "client":
        raise HTTPException(403, "Clients can view only their own record.")
    q = select(Client).where(Client.firm_id == p.firm_id).order_by(Client.name)
    if p.role == "adviser":
        from ..advisory import assigned_client_ids

        q = q.where(Client.id.in_(assigned_client_ids(db, p.user.id)))
    rows = db.scalars(q).all()
    return [client_row(db, c) for c in rows]


@router.post("/clients", tags=["Clients"], status_code=201, summary="Add a client and start onboarding")
def create_client(body: NewClient, p: Principal = Depends(require_roles("admin", "adviser")), db: Session = Depends(get_db)):
    if body.family_id:
        family = db.get(Family, body.family_id)
        if family is None or family.firm_id != p.firm_id:
            raise HTTPException(404, "Family not found.")
    else:
        family = Family(firm_id=p.firm_id, name=body.family_name or body.name.split()[-1])
        db.add(family)
        db.flush()
    adviser_id = p.user.id if p.user and p.role == "adviser" else None
    client = Client(firm_id=p.firm_id, family_id=family.id, adviser_id=adviser_id, name=body.name,
                    email=body.email, category=body.category, relationship_to_head=body.relationship_to_head)
    db.add(client)
    db.flush()
    ledger.append(db, p.firm_id, p.actor, "client.created", subject=client.id, payload={"category": body.category})
    if adviser_id:
        # An adviser adding a client they are onboarding in person serves that client from the start.
        from ..models import AdvisoryAssignment, utcnow

        row = AdvisoryAssignment(firm_id=p.firm_id, client_id=client.id, adviser_id=adviser_id, status="active",
                                 message="Added in person by the adviser.", responded_at=utcnow())
        db.add(row)
        db.flush()
        ledger.append(db, p.firm_id, p.actor, "assignment.created_in_person", subject=client.id, payload={"assignment": row.id})
    db.commit()
    return client_row(db, client)


@router.get("/clients/{client_id}", tags=["Clients"], summary="Full client view")
def client_detail(client_id: str, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    c = get_client_scoped(client_id, db, p)
    firm = db.get(Firm, p.firm_id)
    val = valuation(db, c.id)
    signed = latest_profile(db, c.id)
    latest_any = latest_profile(db, c.id, signed_only=False)
    kyc = db.scalar(select(KycRecord).where(KycRecord.client_id == c.id).order_by(KycRecord.created_at.desc()).limit(1))
    agreement = db.scalar(select(Agreement).where(Agreement.client_id == c.id).order_by(Agreement.created_at.desc()).limit(1))
    run = onboarding.get_run(db, c.id)
    from ..advisory import kyc_summary, visible_to_client

    q = select(Proposal).where(Proposal.client_id == c.id).order_by(Proposal.created_at.desc())
    proposals = db.scalars(visible_to_client(q) if p.role == "client" else q).all()
    invoices = db.scalars(select(Invoice).where(Invoice.client_id == c.id).order_by(Invoice.created_at.desc())).all()
    return {
        "client": {"id": c.id, "name": c.name, "email": c.email, "category": c.category, "status": c.status,
                   "pan_masked": c.pan_masked, "aadhaar_last4": c.aadhaar_last4, "family": c.family.name, "family_id": c.family_id,
                   "relationship": c.relationship_to_head, "tax_slab_pct": c.tax_slab_pct, "demo": c.demo, "gender": c.gender, "address": c.address},
        "segregation_issue": segregation_issue(firm, c.family),
        "valuation": val,
        "drift": drift_report(val["weights"], signed.bands) if signed else None,
        "risk_profile": profile_payload(latest_any),
        # Advisers see the verification status and open checks, not identity documents; compliance sees the file.
        "kyc": kyc_payload(kyc) if p.role in ("compliance", "admin", "client") else kyc_summary(kyc),
        "agreement": agreement_payload(agreement),
        "onboarding": workflow_payload(run),
        "proposals": [proposal_summary(x, for_client=p.role == "client") for x in proposals],
        "invoices": [invoice_payload(i) for i in invoices],
    }


def profile_payload(r: RiskProfile | None) -> dict | None:
    if r is None:
        return None
    return {"id": r.id, "category": r.category, "capacity_score": r.capacity_score, "appetite_score": r.appetite_score,
            "bands": r.bands, "rationale": r.rationale, "answers": readback(r.answers),
            "signed_at": r.signed_at.isoformat() if r.signed_at else None,
            "signature_hash": r.signature_hash, "review_due": str(r.review_due) if r.review_due else None}


def kyc_payload(k: KycRecord | None) -> dict | None:
    if k is None:
        return None
    return {"id": k.id, "status": k.status, "checks": k.checks, "extraction": k.extraction, "ckyc": k.ckyc_number_masked,
            "verified_at": k.verified_at.isoformat() if k.verified_at else None}


def agreement_payload(a: Agreement | None) -> dict | None:
    if a is None:
        return None
    return {"id": a.id, "fee_mode": a.fee_mode, "fee_value": a.fee_value, "advance_months": a.advance_months, "body": a.body,
            "sha256": a.body_sha256, "ai_disclosure": a.ai_disclosure, "status": a.status, "esign_ref": a.esign_ref,
            "signed_at": a.signed_at.isoformat() if a.signed_at else None}


def workflow_payload(run) -> dict | None:
    if run is None:
        return None
    return {"id": run.id, "status": run.status, "current_step": run.current_step, "steps": run.steps,
            "blocked_reason": run.context.get("blocked_reason"), "started_at": run.started_at.isoformat()}


def proposal_summary(x: Proposal, for_client: bool = False) -> dict:
    out = {"id": x.id, "client_id": x.client_id, "client_name": x.client.name, "kind": x.kind, "status": x.status,
           "summary": x.summary, "client_note": x.client_note, "legs": x.legs, "analysis": x.analysis,
           "gate_result": x.gate_result, "created_at": x.created_at.isoformat() + "Z",
           "origin": x.origin, "rationale": x.rationale, "risks": x.risks, "assumptions": x.assumptions,
           "version": x.version, "published_at": x.published_at.isoformat() + "Z" if x.published_at else None,
           "client_response": x.client_response}
    if for_client and x.status == "proposed":
        # Back with the adviser for revision: the client keeps seeing what was published, not the working draft.
        out["status"] = "being_revised"
    return out


def invoice_payload(i: Invoice) -> dict:
    return {"id": i.id, "number": i.number, "client_id": i.client_id, "client_name": i.client.name, "period": i.period,
            "financial_year": i.financial_year, "requested_fee": rupees(i.requested_fee_paise), "fee": rupees(i.fee_paise),
            "gst": rupees(i.gst_paise), "total": rupees(i.total_paise), "capped": i.capped, "status": i.status,
            "collection_ref": i.collection_ref, "notes": i.notes}


@router.get("/instruments", tags=["Research"], summary="Instrument universe with research scores")
def instruments(_: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    rows = db.scalars(select(Instrument).order_by(Instrument.asset_class, Instrument.name)).all()
    return [{"id": i.id, "code": i.code, "name": i.name, "kind": i.kind, "asset_class": i.asset_class, "sub_class": i.sub_class,
             "plan": i.plan, "price": i.last_price, "change_pct": round((i.last_price / i.prev_price - 1) * 100, 2) if i.prev_price else 0,
             "research_score": i.research_score, "risk_score": i.risk_score, "source": i.price_source,
             "symbol": i.exchange_symbol or None, "price_at": i.price_at.isoformat() + "Z" if i.price_at else None} for i in rows]


@router.get("/instruments/{instrument_id}/prices", tags=["Research"], summary="Price history")
def prices(instrument_id: str, days: int = 180, _: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    rows = db.execute(select(PriceTick.ts, PriceTick.price).where(PriceTick.instrument_id == instrument_id)
                      .order_by(PriceTick.ts.desc()).limit(min(days, 365))).all()
    return [{"ts": r.ts.isoformat(), "price": r.price} for r in reversed(rows)]


@router.get("/research/news", tags=["Research"], summary="Processed news and filings")
def news(_: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    rows = db.scalars(select(ResearchItem).where(ResearchItem.processed.is_(True)).order_by(ResearchItem.published_at.desc()).limit(30)).all()
    return [{"id": r.id, "source": r.source, "headline": r.headline, "sentiment": r.sentiment, "materiality": r.materiality,
             "summary": r.summary, "instrument": r.instrument.name, "published_at": r.published_at.isoformat() + "Z"} for r in rows]


@router.get("/research/regulatory", tags=["Research"], summary="Live SEBI circulars, regulations and notices")
def regulatory(relevant_only: bool = False, _: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    # Adviser-relevant items, then circulars and other rule-making, then enforcement orders, newest first in each.
    query = select(RegulatoryUpdate).order_by(RegulatoryUpdate.relevant.desc(), (RegulatoryUpdate.category == "Enforcement order").asc(),
                                              RegulatoryUpdate.published_at.desc().nulls_last(), RegulatoryUpdate.fetched_at.desc())
    if relevant_only:
        query = query.where(RegulatoryUpdate.relevant.is_(True))
    rows = db.scalars(query.limit(40)).all()
    last = db.scalar(select(func.max(RegulatoryUpdate.fetched_at)))
    return {"source": sebi_feed.SOURCE, "enabled": bool(get_settings().sebi_feed_url),
            "last_fetched": last.isoformat() + "Z" if last else None,
            "items": [{"id": r.id, "title": r.title, "link": r.link, "category": r.category, "relevant": r.relevant,
                       "published_at": r.published_at.date().isoformat() if r.published_at else None} for r in rows]}


@router.post("/research/regulatory/refresh", tags=["Research"], summary="Fetch SEBI's feed now")
def refresh_regulatory(p: Principal = Depends(require_roles("admin", "adviser", "compliance")), db: Session = Depends(get_db)):
    url = get_settings().sebi_feed_url
    if not url:
        raise HTTPException(409, "The SEBI feed is switched off on this server (SEBI_FEED_URL is blank).")
    try:
        result = sebi_feed.refresh(db, url)
    except Exception as exc:
        raise HTTPException(502, f"Could not reach sebi.gov.in: {type(exc).__name__}. Try again later.") from exc
    ledger.append(db, p.firm_id, p.actor, "research.sebi_feed_refreshed", payload=result)
    db.commit()
    return result


@router.get("/rule-packs/current", tags=["Compliance"], summary="Regulatory parameters in force")
def rule_pack(p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    pack = get_pack(db.get(Firm, p.firm_id).rule_pack)
    return {"id": pack.id, "title": pack.title, "effective_from": pack.effective_from, "flat_cap_rupees": pack.fee_flat_cap_rupees,
            "aua_cap_pct": float(pack.fee_aua_cap_pct), "cap_applies_to": pack.fee_cap_categories,
            "advance_fee_max_months": pack.advance_fee_max_months, "retention_years": pack.record_retention_years,
            "atr_days": pack.grievance_atr_days, "citations": pack.citations}
