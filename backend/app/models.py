"""Relational model. Every tenant-owned table carries firm_id."""
import uuid
from datetime import UTC, date, datetime

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:16]}"


def utcnow() -> datetime:
    return datetime.now(UTC).replace(tzinfo=None)


class Firm(Base):
    __tablename__ = "firms"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("firm"))
    name: Mapped[str] = mapped_column(String(200))
    sebi_reg_no: Mapped[str] = mapped_column(String(32))
    entity_type: Mapped[str] = mapped_column(String(20), default="non_individual")  # individual | non_individual
    rule_pack: Mapped[str] = mapped_column(String(32), default="SEBI-IA-2025")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class User(Base):
    __tablename__ = "users"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("usr"))
    firm_id: Mapped[str] = mapped_column(ForeignKey("firms.id"), index=True)
    email: Mapped[str] = mapped_column(String(200), unique=True)
    name: Mapped[str] = mapped_column(String(120))
    role: Mapped[str] = mapped_column(String(20))  # admin | adviser | compliance | client
    password_hash: Mapped[str] = mapped_column(String(200))
    client_id: Mapped[str | None] = mapped_column(ForeignKey("clients.id", use_alter=True, name="fk_users_client"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class ApiKey(Base):
    __tablename__ = "api_keys"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("key"))
    firm_id: Mapped[str] = mapped_column(ForeignKey("firms.id"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    prefix: Mapped[str] = mapped_column(String(16))
    key_hash: Mapped[str] = mapped_column(String(64), unique=True)
    scopes: Mapped[list] = mapped_column(JSON, default=list)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class Webhook(Base):
    __tablename__ = "webhooks"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("whk"))
    firm_id: Mapped[str] = mapped_column(ForeignKey("firms.id"), index=True)
    url: Mapped[str] = mapped_column(String(500))
    secret: Mapped[str] = mapped_column(String(64))
    events: Mapped[list] = mapped_column(JSON, default=list)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class Family(Base):
    """SEBI's unit for fee caps and segregation: an individual plus dependent spouse, children, parents."""

    __tablename__ = "families"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("fam"))
    firm_id: Mapped[str] = mapped_column(ForeignKey("firms.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    # Set when any entity in the firm's group sells products to this family. Blocks advisory.
    distribution_relationship: Mapped[str | None] = mapped_column(String(300), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    members: Mapped[list["Client"]] = relationship(back_populates="family")


class Client(Base):
    __tablename__ = "clients"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("cl"))
    firm_id: Mapped[str] = mapped_column(ForeignKey("firms.id"), index=True)
    family_id: Mapped[str] = mapped_column(ForeignKey("families.id"), index=True)
    adviser_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", use_alter=True, name="fk_clients_adviser"), nullable=True)
    name: Mapped[str] = mapped_column(String(200))
    email: Mapped[str] = mapped_column(String(200))
    mobile: Mapped[str] = mapped_column(String(20), default="")
    date_of_birth: Mapped[date | None] = mapped_column(Date, nullable=True)
    category: Mapped[str] = mapped_column(String(20), default="individual")  # individual|huf|non_individual|accredited
    relationship_to_head: Mapped[str] = mapped_column(String(30), default="self")
    # Encrypted PAN, plus a keyed hash for duplicate checks. Plain PAN is never stored.
    pan_encrypted: Mapped[str] = mapped_column(Text, default="")
    pan_hash: Mapped[str] = mapped_column(String(64), default="", index=True)
    pan_masked: Mapped[str] = mapped_column(String(10), default="")
    aadhaar_last4: Mapped[str] = mapped_column(String(4), default="")
    tax_slab_pct: Mapped[float] = mapped_column(Float, default=30.0)
    # Other income for the year, in rupees. With realised gains it sets the surcharge band.
    annual_income: Mapped[float] = mapped_column(Float, default=0.0)
    status: Mapped[str] = mapped_column(String(20), default="onboarding")  # onboarding | active | blocked | exited
    # Opened with the demo switch on: identity checks are simulated and always pass. Gender and address
    # are what the person typed at sign-up, standing in for what UIDAI would return.
    demo: Mapped[bool] = mapped_column(Boolean, default=False)
    gender: Mapped[str] = mapped_column(String(1), default="")
    address: Mapped[str] = mapped_column(String(300), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    family: Mapped[Family] = relationship(back_populates="members")


class WorkflowRun(Base):
    """Durable state of a long-running process. Survives restarts; resumes from the saved step."""

    __tablename__ = "workflow_runs"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("wf"))
    firm_id: Mapped[str] = mapped_column(ForeignKey("firms.id"), index=True)
    kind: Mapped[str] = mapped_column(String(40))
    subject_id: Mapped[str] = mapped_column(String(32), index=True)
    current_step: Mapped[str] = mapped_column(String(40))
    status: Mapped[str] = mapped_column(String(20), default="running")  # running | waiting | completed | failed
    steps: Mapped[list] = mapped_column(JSON, default=list)
    context: Mapped[dict] = mapped_column(JSON, default=dict)
    started_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow)


class KycRecord(Base):
    __tablename__ = "kyc_records"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("kyc"))
    firm_id: Mapped[str] = mapped_column(ForeignKey("firms.id"), index=True)
    client_id: Mapped[str] = mapped_column(ForeignKey("clients.id"), index=True)
    status: Mapped[str] = mapped_column(String(20), default="pending")  # pending | verified | rejected | review
    checks: Mapped[dict] = mapped_column(JSON, default=dict)
    extraction: Mapped[dict] = mapped_column(JSON, default=dict)
    ckyc_number_masked: Mapped[str] = mapped_column(String(20), default="")
    document_sha256: Mapped[str] = mapped_column(String(64), default="")
    verified_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class RiskSession(Base):
    __tablename__ = "risk_sessions"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("rs"))
    firm_id: Mapped[str] = mapped_column(ForeignKey("firms.id"), index=True)
    client_id: Mapped[str] = mapped_column(ForeignKey("clients.id"), index=True)
    transcript: Mapped[list] = mapped_column(JSON, default=list)
    answers: Mapped[dict] = mapped_column(JSON, default=dict)
    status: Mapped[str] = mapped_column(String(20), default="open")  # open | complete
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class RiskProfile(Base):
    __tablename__ = "risk_profiles"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("rp"))
    firm_id: Mapped[str] = mapped_column(ForeignKey("firms.id"), index=True)
    client_id: Mapped[str] = mapped_column(ForeignKey("clients.id"), index=True)
    session_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    capacity_score: Mapped[int] = mapped_column(Integer)
    appetite_score: Mapped[int] = mapped_column(Integer)
    category: Mapped[str] = mapped_column(String(30))
    bands: Mapped[dict] = mapped_column(JSON)
    answers: Mapped[dict] = mapped_column(JSON, default=dict)
    rationale: Mapped[str] = mapped_column(Text, default="")
    signed_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    signature_hash: Mapped[str] = mapped_column(String(64), default="")
    review_due: Mapped[date | None] = mapped_column(Date, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class Agreement(Base):
    __tablename__ = "agreements"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("agr"))
    firm_id: Mapped[str] = mapped_column(ForeignKey("firms.id"), index=True)
    client_id: Mapped[str] = mapped_column(ForeignKey("clients.id"), index=True)
    fee_mode: Mapped[str] = mapped_column(String(10))  # aua | flat
    fee_value: Mapped[float] = mapped_column(Float)  # percent per year, or rupees per year
    advance_months: Mapped[int] = mapped_column(Integer, default=3)
    body: Mapped[str] = mapped_column(Text)
    body_sha256: Mapped[str] = mapped_column(String(64))
    ai_disclosure: Mapped[bool] = mapped_column(Boolean, default=False)
    status: Mapped[str] = mapped_column(String(20), default="draft")  # draft | sent | signed | terminated
    esign_ref: Mapped[str] = mapped_column(String(64), default="")
    signed_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class Instrument(Base):
    __tablename__ = "instruments"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("ins"))
    code: Mapped[str] = mapped_column(String(32), unique=True)
    name: Mapped[str] = mapped_column(String(200))
    kind: Mapped[str] = mapped_column(String(20))  # mutual_fund | equity | bond | aif | gold
    asset_class: Mapped[str] = mapped_column(String(20))  # equity | debt | alternatives | cash
    sub_class: Mapped[str] = mapped_column(String(40))
    tax_class: Mapped[str] = mapped_column(String(20))  # equity | debt_slab | listed_bond | aif | gold_listed
    plan: Mapped[str | None] = mapped_column(String(10), nullable=True)  # direct | regular (funds)
    min_ticket: Mapped[float] = mapped_column(Float, default=0.0)
    exit_load_pct: Mapped[float] = mapped_column(Float, default=0.0)
    risk_score: Mapped[float] = mapped_column(Float, default=50.0)
    research_score: Mapped[float] = mapped_column(Float, default=50.0)
    last_price: Mapped[float] = mapped_column(Float, default=100.0)
    prev_price: Mapped[float] = mapped_column(Float, default=100.0)
    # Where real prices come from: an NSE trading symbol (shares, ETFs) or an AMFI scheme code (mutual funds).
    exchange_symbol: Mapped[str] = mapped_column(String(20), default="")
    amfi_code: Mapped[str] = mapped_column(String(12), default="")
    # nse | amfi once a real price has arrived; simulated until then, and for instruments with no public price.
    price_source: Mapped[str] = mapped_column(String(12), default="simulated")
    price_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class PriceTick(Base):
    __tablename__ = "price_ticks"
    instrument_id: Mapped[str] = mapped_column(ForeignKey("instruments.id"), primary_key=True)
    ts: Mapped[datetime] = mapped_column(DateTime, primary_key=True)
    price: Mapped[float] = mapped_column(Float)


class Lot(Base):
    """A purchase lot. Tax depends on each lot's own date and cost, so positions are never netted."""

    __tablename__ = "lots"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("lot"))
    firm_id: Mapped[str] = mapped_column(ForeignKey("firms.id"), index=True)
    client_id: Mapped[str] = mapped_column(ForeignKey("clients.id"), index=True)
    instrument_id: Mapped[str] = mapped_column(ForeignKey("instruments.id"), index=True)
    quantity: Mapped[float] = mapped_column(Float)
    unit_cost: Mapped[float] = mapped_column(Float)
    acquired_on: Mapped[date] = mapped_column(Date)
    # manual (declared or imported in Advisly) | angelone (synced from the client's Angel One account, where the
    # purchase date is not known: acquired_on is the sync day until the client confirms it)
    source: Mapped[str] = mapped_column(String(12), default="manual")
    # False while a broker connection supplies the holdings instead: kept on record, not counted.
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    instrument: Mapped[Instrument] = relationship()


class BrokerLink(Base):
    """A client's connection to their broker account. The session token is encrypted; no password is ever held."""

    __tablename__ = "broker_links"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("brk"))
    client_id: Mapped[str] = mapped_column(ForeignKey("clients.id"), index=True)
    broker: Mapped[str] = mapped_column(String(20), default="angelone")
    status: Mapped[str] = mapped_column(String(12), default="pending")  # pending | connected | expired | disconnected
    account_ref: Mapped[str] = mapped_column(String(40), default="")  # the broker's client code, masked
    token: Mapped[str] = mapped_column(Text, default="")  # encrypted session token
    expires_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    state: Mapped[str] = mapped_column(String(64), default="")  # one-time value tying the broker's redirect to this client
    return_to: Mapped[str] = mapped_column(String(300), default="")
    manual_cash: Mapped[float | None] = mapped_column(Float, nullable=True)  # restored on disconnect
    connected_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    last_synced_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    last_error: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class CashBalance(Base):
    __tablename__ = "cash_balances"
    client_id: Mapped[str] = mapped_column(ForeignKey("clients.id"), primary_key=True)
    amount: Mapped[float] = mapped_column(Float, default=0.0)


class ClientFinances(Base):
    """What a client has told us about their monthly money and their goals."""

    __tablename__ = "client_finances"
    client_id: Mapped[str] = mapped_column(ForeignKey("clients.id"), primary_key=True)
    monthly_income: Mapped[float] = mapped_column(Float, default=0.0)
    monthly_expenses: Mapped[float] = mapped_column(Float, default=0.0)
    monthly_emi: Mapped[float] = mapped_column(Float, default=0.0)
    emergency_fund: Mapped[float] = mapped_column(Float, default=0.0)
    goals: Mapped[list] = mapped_column(JSON, default=list)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class RealisedGain(Base):
    __tablename__ = "realised_gains"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("rg"))
    firm_id: Mapped[str] = mapped_column(ForeignKey("firms.id"), index=True)
    client_id: Mapped[str] = mapped_column(ForeignKey("clients.id"), index=True)
    instrument_id: Mapped[str] = mapped_column(ForeignKey("instruments.id"))
    tax_year: Mapped[str] = mapped_column(String(9))  # e.g. 2026-27
    term: Mapped[str] = mapped_column(String(5))  # short | long
    tax_class: Mapped[str] = mapped_column(String(20))
    amount: Mapped[float] = mapped_column(Float)  # negative for a loss
    realised_on: Mapped[date] = mapped_column(Date)


class Proposal(Base):
    """A basket moving through the non-discretionary path: agent -> adviser -> client -> gate -> router."""

    __tablename__ = "proposals"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("prp"))
    firm_id: Mapped[str] = mapped_column(ForeignKey("firms.id"), index=True)
    client_id: Mapped[str] = mapped_column(ForeignKey("clients.id"), index=True)
    kind: Mapped[str] = mapped_column(String(20))  # rebalance | tax_harvest
    # proposed | adviser_approved | client_confirmed | blocked | executed | rejected
    status: Mapped[str] = mapped_column(String(20), default="proposed")
    summary: Mapped[str] = mapped_column(Text, default="")
    client_note: Mapped[str] = mapped_column(Text, default="")
    analysis: Mapped[dict] = mapped_column(JSON, default=dict)
    legs: Mapped[list] = mapped_column(JSON, default=list)
    gate_result: Mapped[dict] = mapped_column(JSON, default=dict)
    adviser_approved_by: Mapped[str | None] = mapped_column(String(32), nullable=True)
    client_confirmed_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    # A recommendation is a proposal an adviser reviewed and published. Drafts ("proposed") stay private.
    origin: Mapped[str] = mapped_column(String(10), default="system")  # system | adviser
    created_by: Mapped[str | None] = mapped_column(String(32), nullable=True)
    rationale: Mapped[str] = mapped_column(Text, default="")
    risks: Mapped[str] = mapped_column(Text, default="")
    assumptions: Mapped[str] = mapped_column(Text, default="")
    version: Mapped[int] = mapped_column(Integer, default=0)  # the latest published version; 0 = never published
    published_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    client_response: Mapped[str] = mapped_column(String(12), default="")  # approved | declined | question
    client: Mapped[Client] = relationship()


class RecommendationVersion(Base):
    """An immutable copy of what the client was shown, one row per publication."""

    __tablename__ = "recommendation_versions"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("rcv"))
    firm_id: Mapped[str] = mapped_column(ForeignKey("firms.id"), index=True)
    proposal_id: Mapped[str] = mapped_column(ForeignKey("proposals.id"), index=True)
    version: Mapped[int] = mapped_column(Integer)
    legs: Mapped[list] = mapped_column(JSON, default=list)
    summary: Mapped[str] = mapped_column(Text, default="")
    rationale: Mapped[str] = mapped_column(Text, default="")
    risks: Mapped[str] = mapped_column(Text, default="")
    assumptions: Mapped[str] = mapped_column(Text, default="")
    client_note: Mapped[str] = mapped_column(Text, default="")
    impact: Mapped[dict] = mapped_column(JSON, default=dict)
    content_sha256: Mapped[str] = mapped_column(String(64))
    published_by: Mapped[str] = mapped_column(ForeignKey("users.id"))
    published_by_name: Mapped[str] = mapped_column(String(120))
    published_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    __table_args__ = (UniqueConstraint("proposal_id", "version", name="uq_recommendation_version"),)


class RecommendationMessage(Base):
    """A question from the client about a recommendation, or the adviser's answer."""

    __tablename__ = "recommendation_messages"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("msg"))
    firm_id: Mapped[str] = mapped_column(ForeignKey("firms.id"), index=True)
    proposal_id: Mapped[str] = mapped_column(ForeignKey("proposals.id"), index=True)
    author_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    author_role: Mapped[str] = mapped_column(String(20))
    author_name: Mapped[str] = mapped_column(String(120))
    body: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class AdvisoryAssignment(Base):
    """Which adviser serves which client, by the client's consent. The database allows one active row per client."""

    __tablename__ = "advisory_assignments"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("asg"))
    firm_id: Mapped[str] = mapped_column(ForeignKey("firms.id"), index=True)
    client_id: Mapped[str] = mapped_column(ForeignKey("clients.id"), index=True)
    adviser_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    # requested | active | declined | withdrawn | ended
    status: Mapped[str] = mapped_column(String(12), default="requested")
    message: Mapped[str] = mapped_column(Text, default="")
    requested_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    responded_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    ended_by: Mapped[str] = mapped_column(String(64), default="")
    end_reason: Mapped[str] = mapped_column(Text, default="")
    adviser: Mapped["User"] = relationship(foreign_keys=[adviser_id])
    client: Mapped[Client] = relationship()
    __table_args__ = (
        Index("uq_assignment_active", "client_id", unique=True,
              sqlite_where=text("status = 'active'"), postgresql_where=text("status = 'active'")),
        Index("uq_assignment_open_request", "client_id", "adviser_id", unique=True,
              sqlite_where=text("status = 'requested'"), postgresql_where=text("status = 'requested'")),
    )


class AdviserApplication(Base):
    """Someone asking to join the firm as an adviser. They get no access until the firm approves.

    The password is stored hashed from the start, so approval does not need the applicant to come back."""

    __tablename__ = "adviser_applications"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("apl"))
    firm_id: Mapped[str] = mapped_column(ForeignKey("firms.id"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    email: Mapped[str] = mapped_column(String(200), index=True)
    mobile: Mapped[str] = mapped_column(String(15))
    password_hash: Mapped[str] = mapped_column(String(200))
    nism_xa: Mapped[str] = mapped_column(String(40))  # NISM Series X-A certificate number, as entered
    nism_xb: Mapped[str] = mapped_column(String(40))  # NISM Series X-B certificate number, as entered
    experience_years: Mapped[int] = mapped_column(Integer, default=0)
    status_token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    status: Mapped[str] = mapped_column(String(12), default="pending")  # pending | approved | rejected
    decided_by: Mapped[str] = mapped_column(String(64), default="")
    decision_note: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    user_id: Mapped[str | None] = mapped_column(String(32), nullable=True)


class StaffInvitation(Base):
    """How advisers and compliance staff join a firm. Public sign-up only ever creates clients."""

    __tablename__ = "staff_invitations"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("inv"))
    firm_id: Mapped[str] = mapped_column(ForeignKey("firms.id"), index=True)
    email: Mapped[str] = mapped_column(String(200))
    name: Mapped[str] = mapped_column(String(120))
    role: Mapped[str] = mapped_column(String(20))  # adviser | compliance
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    invited_by: Mapped[str] = mapped_column(ForeignKey("users.id"))
    expires_at: Mapped[datetime] = mapped_column(DateTime)
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class Draft(Base):
    """Unfinished work saved as it is typed. Private to its author and scoped to one client record."""

    __tablename__ = "drafts"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("drf"))
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    client_id: Mapped[str] = mapped_column(ForeignKey("clients.id"), index=True)
    kind: Mapped[str] = mapped_column(String(30))  # recommendation | client_note
    ref_id: Mapped[str] = mapped_column(String(32))  # the proposal, or "new"
    section: Mapped[str] = mapped_column(String(40), default="")
    payload: Mapped[dict] = mapped_column(JSON, default=dict)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    __table_args__ = (UniqueConstraint("user_id", "kind", "ref_id", name="uq_draft_owner"),)


class Order(Base):
    __tablename__ = "orders"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("ord"))
    firm_id: Mapped[str] = mapped_column(ForeignKey("firms.id"), index=True)
    client_id: Mapped[str] = mapped_column(ForeignKey("clients.id"), index=True)
    proposal_id: Mapped[str] = mapped_column(ForeignKey("proposals.id"), index=True)
    instrument_id: Mapped[str] = mapped_column(ForeignKey("instruments.id"))
    side: Mapped[str] = mapped_column(String(4))  # buy | sell
    amount: Mapped[float] = mapped_column(Float)
    quantity: Mapped[float] = mapped_column(Float)
    venue: Mapped[str] = mapped_column(String(20), default="")
    venue_ref: Mapped[str] = mapped_column(String(64), default="")
    status: Mapped[str] = mapped_column(String(20), default="queued")
    latency_ms: Mapped[float] = mapped_column(Float, default=0.0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    instrument: Mapped[Instrument] = relationship()


class Invoice(Base):
    """Money in paise, so that cap comparisons and GST never hit float rounding."""

    __tablename__ = "invoices"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("inv"))
    firm_id: Mapped[str] = mapped_column(ForeignKey("firms.id"), index=True)
    client_id: Mapped[str] = mapped_column(ForeignKey("clients.id"), index=True)
    family_id: Mapped[str] = mapped_column(ForeignKey("families.id"), index=True)
    number: Mapped[str] = mapped_column(String(32), unique=True)
    financial_year: Mapped[str] = mapped_column(String(9))
    period: Mapped[str] = mapped_column(String(40))
    aua_paise: Mapped[int] = mapped_column(BigInteger, default=0)
    requested_fee_paise: Mapped[int] = mapped_column(BigInteger)
    fee_paise: Mapped[int] = mapped_column(BigInteger)
    gst_paise: Mapped[int] = mapped_column(BigInteger)
    total_paise: Mapped[int] = mapped_column(BigInteger)
    capped: Mapped[bool] = mapped_column(Boolean, default=False)
    status: Mapped[str] = mapped_column(String(20), default="issued")  # issued | paid | void
    collection_ref: Mapped[str] = mapped_column(String(64), default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    client: Mapped[Client] = relationship()


class Grievance(Base):
    __tablename__ = "grievances"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("grv"))
    firm_id: Mapped[str] = mapped_column(ForeignKey("firms.id"), index=True)
    client_id: Mapped[str | None] = mapped_column(ForeignKey("clients.id"), nullable=True)
    scores_ref: Mapped[str] = mapped_column(String(40), default="", index=True)
    source: Mapped[str] = mapped_column(String(20), default="scores")
    complainant: Mapped[str] = mapped_column(String(200), default="")
    text: Mapped[str] = mapped_column(Text)
    category: Mapped[str] = mapped_column(String(40), default="")
    severity: Mapped[str] = mapped_column(String(10), default="")
    route_to: Mapped[str] = mapped_column(String(40), default="")
    status: Mapped[str] = mapped_column(String(20), default="open")  # open | atr_drafted | atr_filed | closed
    draft_atr: Mapped[str] = mapped_column(Text, default="")
    received_on: Mapped[date] = mapped_column(Date)
    due_on: Mapped[date] = mapped_column(Date)
    filed_on: Mapped[date | None] = mapped_column(Date, nullable=True)


class ResearchItem(Base):
    __tablename__ = "research_items"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("res"))
    instrument_id: Mapped[str] = mapped_column(ForeignKey("instruments.id"), index=True)
    source: Mapped[str] = mapped_column(String(40))
    headline: Mapped[str] = mapped_column(String(400))
    body: Mapped[str] = mapped_column(Text, default="")
    published_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    sentiment: Mapped[float | None] = mapped_column(Float, nullable=True)  # -1..1
    materiality: Mapped[float | None] = mapped_column(Float, nullable=True)  # 0..1
    summary: Mapped[str] = mapped_column(Text, default="")
    processed: Mapped[bool] = mapped_column(Boolean, default=False)
    instrument: Mapped[Instrument] = relationship()


class MemoryChunk(Base):
    """Long-term retrieval memory: rulebook passages the agents can cite."""

    __tablename__ = "memory_chunks"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("mem"))
    namespace: Mapped[str] = mapped_column(String(40), index=True)
    title: Mapped[str] = mapped_column(String(200))
    text: Mapped[str] = mapped_column(Text)
    source: Mapped[str] = mapped_column(String(300), default="")
    embedding: Mapped[list] = mapped_column(JSON)


class AgentRun(Base):
    __tablename__ = "agent_runs"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("run"))
    firm_id: Mapped[str] = mapped_column(ForeignKey("firms.id"), index=True)
    agent: Mapped[str] = mapped_column(String(40), index=True)
    trigger: Mapped[str] = mapped_column(String(40), default="manual")
    subject_id: Mapped[str] = mapped_column(String(32), default="")
    status: Mapped[str] = mapped_column(String(20), default="running")  # running | succeeded | blocked | failed
    llm_mode: Mapped[str] = mapped_column(String(20), default="deterministic")
    steps: Mapped[list] = mapped_column(JSON, default=list)
    output: Mapped[dict] = mapped_column(JSON, default=dict)
    input_tokens: Mapped[int] = mapped_column(Integer, default=0)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0)
    duration_ms: Mapped[int] = mapped_column(Integer, default=0)
    started_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)


class ComplianceAlert(Base):
    __tablename__ = "compliance_alerts"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("alt"))
    firm_id: Mapped[str] = mapped_column(ForeignKey("firms.id"), index=True)
    client_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    code: Mapped[str] = mapped_column(String(40))
    severity: Mapped[str] = mapped_column(String(10))
    message: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(10), default="open")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    __table_args__ = (UniqueConstraint("firm_id", "client_id", "code", "status", name="uq_alert_open"),)


class DeviceToken(Base):
    """A phone that receives push notifications for a user, through Expo's push service."""

    __tablename__ = "device_tokens"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("dev"))
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    token: Mapped[str] = mapped_column(String(200), unique=True)
    platform: Mapped[str] = mapped_column(String(20), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class RegulatoryUpdate(Base):
    """An item from SEBI's public RSS feed. Shared by every firm on the platform."""

    __tablename__ = "regulatory_updates"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("reg"))
    link: Mapped[str] = mapped_column(String(500), unique=True)
    title: Mapped[str] = mapped_column(Text)
    category: Mapped[str] = mapped_column(String(40))
    relevant: Mapped[bool] = mapped_column(Boolean, default=False)
    published_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    source: Mapped[str] = mapped_column(String(60))
    fetched_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class AuditEvent(Base):
    """Append-only. Database triggers reject UPDATE and DELETE (see db.py)."""

    __tablename__ = "audit_events"
    id: Mapped[int] = mapped_column(BigInteger().with_variant(Integer, "sqlite"), primary_key=True, autoincrement=True)
    firm_id: Mapped[str] = mapped_column(String(32))
    seq: Mapped[int] = mapped_column(BigInteger)
    ts: Mapped[str] = mapped_column(String(32))
    actor: Mapped[str] = mapped_column(String(80))
    agent: Mapped[str] = mapped_column(String(40), default="")
    action: Mapped[str] = mapped_column(String(80))
    subject: Mapped[str] = mapped_column(String(80), default="")
    payload: Mapped[str] = mapped_column(Text)  # canonical JSON, exactly the bytes that were hashed
    prev_hash: Mapped[str] = mapped_column(String(64))
    hash: Mapped[str] = mapped_column(String(64))
    __table_args__ = (
        UniqueConstraint("firm_id", "seq", name="uq_audit_firm_seq"),
        Index("ix_audit_firm_action", "firm_id", "action"),
    )


class AuditCheckpoint(Base):
    __tablename__ = "audit_checkpoints"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("ckp"))
    firm_id: Mapped[str] = mapped_column(String(32), index=True)
    from_seq: Mapped[int] = mapped_column(BigInteger)
    to_seq: Mapped[int] = mapped_column(BigInteger)
    merkle_root: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class KycSession(Base):
    """One client's pass through the e-KYC steps. Full Aadhaar numbers and images are never stored."""

    __tablename__ = "kyc_sessions"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("kys"))
    firm_id: Mapped[str] = mapped_column(ForeignKey("firms.id"), index=True)
    client_id: Mapped[str] = mapped_column(ForeignKey("clients.id"), index=True)
    # details | otp | digilocker | document | ckyc | ipv | review | submitted
    step: Mapped[str] = mapped_column(String(20), default="otp")
    status: Mapped[str] = mapped_column(String(20), default="in_progress")  # in_progress | submitted | failed | abandoned
    data: Mapped[dict] = mapped_column(JSON, default=dict)
    checks: Mapped[dict] = mapped_column(JSON, default=dict)
    otp_hash: Mapped[str] = mapped_column(String(64), default="")
    otp_expires_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    otp_sent_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    otp_attempts_left: Mapped[int] = mapped_column(Integer, default=5)
    otp_resends: Mapped[int] = mapped_column(Integer, default=0)
    document_attempts: Mapped[int] = mapped_column(Integer, default=0)
    record_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow)


class LoginThrottle(Base):
    """Failed sign-ins per email. Five in a row lock the account for a while."""

    __tablename__ = "login_throttle"
    email: Mapped[str] = mapped_column(String(200), primary_key=True)
    failures: Mapped[int] = mapped_column(Integer, default=0)
    locked_until: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow)


class PasswordReset(Base):
    __tablename__ = "password_resets"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("pwr"))
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime)
    used_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class OutboxMessage(Base):
    """Email and SMS that would be sent. Delivered by SMTP when configured; otherwise kept here."""

    __tablename__ = "outbox"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("msg"))
    channel: Mapped[str] = mapped_column(String(10))  # email | sms
    to: Mapped[str] = mapped_column(String(200))
    subject: Mapped[str] = mapped_column(String(200), default="")
    body: Mapped[str] = mapped_column(Text)
    delivered: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class MarketTick(Base):
    """Intraday trades for exchange-traded instruments. A TimescaleDB hypertable on PostgreSQL."""

    __tablename__ = "market_ticks"
    instrument_id: Mapped[str] = mapped_column(ForeignKey("instruments.id"), primary_key=True)
    ts: Mapped[datetime] = mapped_column(DateTime, primary_key=True)
    price: Mapped[float] = mapped_column(Float)


class MemoryVector(Base):
    """An embedding of one memory chunk by one embedding model. On PostgreSQL a pgvector column
    `vec` is added beside the JSON copy and used for nearest-neighbour search."""

    __tablename__ = "memory_vectors"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("vec"))
    chunk_id: Mapped[str] = mapped_column(ForeignKey("memory_chunks.id", ondelete="CASCADE"), index=True)
    embedder: Mapped[str] = mapped_column(String(80), index=True)
    embedding: Mapped[list] = mapped_column(JSON)
    __table_args__ = (UniqueConstraint("chunk_id", "embedder", name="uq_vector_chunk_embedder"),)


class CheckpointReceipt(Base):
    """Proof that a checkpoint root was recorded outside this database."""

    __tablename__ = "checkpoint_receipts"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id("rcp"))
    checkpoint_id: Mapped[str] = mapped_column(String(32), index=True)
    firm_id: Mapped[str] = mapped_column(String(32), index=True)
    backend: Mapped[str] = mapped_column(String(20))  # witness | s3
    reference: Mapped[str] = mapped_column(String(300))
    receipt: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
