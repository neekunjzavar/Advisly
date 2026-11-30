"""Synthetic demo data. Every firm, person, instrument and price here is fictional.

Each scenario exists to exercise something specific:
  Nair     equity drift plus tax losses, with gains to offset
  Mehta    two members on flat fees, whose family total runs into the cap in Q3
  Kapoor   active client whose family gained a distribution link, so the gate must block
  Sethi    onboarding client whose KYC name does not match
  Raman    onboarding client with a clean file, for the live demo
  Shah     cannot start onboarding: the family is already a distribution client
"""
import argparse
import math
import random
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import ledger
from .agents import memory
from .agents.agreement import render
from .compliance import risk
from .compliance.fees import to_paise
from .compliance.rulepack import get_pack, indian_fy
from .config import get_settings
from .db import SessionLocal, init_db, reset_schema
from .ledger import canonical
from .prices import MANUAL_KINDS, REAL_UNIVERSE
from .models import (
    AdvisoryAssignment,
    Agreement,
    CashBalance,
    Client,
    Family,
    Firm,
    Instrument,
    Invoice,
    KycRecord,
    Lot,
    PriceTick,
    Proposal,
    RealisedGain,
    RecommendationVersion,
    RiskProfile,
    User,
    new_id,
    utcnow,
)
from .security import encrypt_field, hash_password, keyed_hash, mask_pan
from .workflows import onboarding

# code -> (NSE symbol, AMFI scheme code), from the real universe in app.prices
REAL_SOURCES = {code: (symbol, scheme) for code, _, symbol, scheme in REAL_UNIVERSE.values()}

INSTRUMENTS = [
    # code, name, kind, class, sub-class, tax class, plan, price, exit load, min ticket
    # Real funds, shares and ETFs (their prices come from AMFI and NSE once those are configured; the prices here are
    # the 18-19 Nov 2026 closes used until then). Exit loads, risk scores and sub-classes are sandbox values, not the
    # schemes' official figures. The AIF is fictional: AIFs have no public price, so its NAV is declared, never simulated.
    ("MIR-LC-D", "Mirae Asset Large Cap Fund Direct Growth", "mutual_fund", "equity", "large_cap", "equity", "direct", 133.215, 1.0, 0),
    ("MIR-LC-R", "Mirae Asset Large Cap Fund Regular Growth", "mutual_fund", "equity", "large_cap", "equity", "regular", 116.677, 1.0, 0),
    ("UTI-N50-D", "UTI Nifty 50 Index Fund Direct Growth", "mutual_fund", "equity", "large_cap", "equity", "direct", 177.7464, 0.0, 0),
    ("PP-FX-D", "Parag Parikh Flexi Cap Fund Direct Growth", "mutual_fund", "equity", "flexi_cap", "equity", "direct", 94.1452, 1.0, 0),
    ("HDF-FX-D", "HDFC Flexi Cap Fund Direct Growth", "mutual_fund", "equity", "flexi_cap", "equity", "direct", 2366.216, 0.0, 0),
    ("KOT-MC-D", "Kotak Mid Cap Fund Direct Growth", "mutual_fund", "equity", "mid_cap", "equity", "direct", 164.029, 1.0, 0),
    ("HDF-MC-D", "HDFC Mid Cap Fund Direct Growth", "mutual_fund", "equity", "mid_cap", "equity", "direct", 228.631, 0.0, 0),
    ("NIP-SC-D", "Nippon India Small Cap Fund Direct Growth", "mutual_fund", "equity", "small_cap", "equity", "direct", 201.5371, 1.0, 0),
    ("LT", "Larsen & Toubro Ltd", "equity", "equity", "stock_industrials", "equity", None, 4193.9, 0.0, 0),
    ("HINDUNILVR", "Hindustan Unilever Ltd", "equity", "equity", "stock_consumer", "equity", None, 2063.5, 0.0, 0),
    ("INFY", "Infosys Ltd", "equity", "equity", "stock_technology", "equity", None, 1082.7, 0.0, 0),
    ("HDF-ST-D", "HDFC Short Term Fund Direct Growth", "mutual_fund", "debt", "short_duration", "debt_slab", "direct", 35.5582, 0.0, 0),
    ("ICI-CB-D", "ICICI Prudential Corporate Bond Fund Direct Growth", "mutual_fund", "debt", "corporate_bond", "debt_slab", "direct", 33.6547, 0.0, 0),
    ("ABS-CB-D", "Aditya Birla Sun Life Corporate Bond Fund Direct Growth", "mutual_fund", "debt", "corporate_bond", "debt_slab", "direct", 122.0463, 0.0, 0),
    ("SBI-GL-D", "SBI Gilt Fund Direct Growth", "mutual_fund", "debt", "gilt", "debt_slab", "direct", 73.3437, 0.0, 0),
    ("EBBETF0431", "Bharat Bond ETF April 2031", "bond", "debt", "target_maturity", "debt_slab", None, 1440.85, 0.0, 0),
    ("EBBETF0430", "Bharat Bond ETF April 2030", "bond", "debt", "target_maturity", "debt_slab", None, 1609.89, 0.0, 0),
    ("GOLDBEES", "Nippon India ETF Gold BeES", "gold", "alternatives", "gold", "gold_listed", None, 106.55, 0.0, 0),
    ("HDFCGOLD", "HDFC Gold ETF", "gold", "alternatives", "gold", "gold_listed", None, 110.19, 0.0, 0),
    ("HIM-AIF", "Himalaya Private Credit AIF Category II", "aif", "alternatives", "private_credit", "aif", None, 1085.0, 0.0, 10_000_000),
]

MODERATE = {"horizon": "7_to_10_years", "income_stability": "stable", "emergency_fund": "6_to_12_months",
            "liabilities": "20_to_40_pct", "dependents": "two", "loss_reaction": "hold", "return_vs_risk": "balance",
            "experience": "2_to_5_years"}
AGGRESSIVE = {"horizon": "over_10_years", "income_stability": "very_stable", "emergency_fund": "over_12_months",
              "liabilities": "none", "dependents": "none", "loss_reaction": "buy_more", "return_vs_risk": "maximise_growth",
              "experience": "over_10_years"}
CONSERVATIVE = {"horizon": "3_to_5_years", "income_stability": "somewhat_stable", "emergency_fund": "3_to_6_months",
                "liabilities": "20_to_40_pct", "dependents": "two", "loss_reaction": "sell_everything",
                "return_vs_risk": "protect_capital", "experience": "under_2_years"}

# (code, value in rupees, months held, cost as a share of today's price)
BOOKS = {
    "nair": [("MIR-LC-D", 2_600_000, 30, 0.72), ("PP-FX-D", 1_500_000, 20, 0.84), ("KOT-MC-D", 1_100_000, 7, 1.22),
             ("NIP-SC-D", 650_000, 5, 1.16), ("ICI-CB-D", 1_200_000, 26, 0.93), ("GOLDBEES", 450_000, 15, 0.88)],
    "mehta_a": [("UTI-N50-D", 1_900_000, 40, 0.70), ("ICI-CB-D", 1_500_000, 18, 0.94), ("GOLDBEES", 350_000, 16, 0.9)],
    "mehta_n": [("PP-FX-D", 1_000_000, 22, 0.8), ("HDF-ST-D", 800_000, 12, 0.96), ("HDFCGOLD", 160_000, 10, 0.97)],
    "kapoor": [("MIR-LC-R", 2_400_000, 34, 0.76), ("HINDUNILVR", 900_000, 18, 0.85), ("SBI-GL-D", 500_000, 9, 0.98)],
    "bose": [("INFY", 2_100_000, 28, 0.66), ("LT", 1_700_000, 16, 0.78), ("HDF-MC-D", 1_600_000, 14, 0.82),
             ("EBBETF0431", 500_000, 11, 0.99), ("HDFCGOLD", 600_000, 9, 0.94)],
    "reddy": [("UTI-N50-D", 700_000, 26, 0.8), ("ICI-CB-D", 1_700_000, 30, 0.9), ("EBBETF0430", 600_000, 20, 0.97),
              ("GOLDBEES", 150_000, 12, 0.95)],
    "zenith": [("UTI-N50-D", 12_000_000, 24, 0.82), ("ABS-CB-D", 9_000_000, 18, 0.95), ("HIM-AIF", 12_000_000, 20, 0.91)],
}


def seed_prices(db: Session, instruments: list[Instrument]) -> None:
    today = utcnow().replace(hour=10, minute=0, second=0, microsecond=0)
    vols = {"equity": 0.012, "debt": 0.0015, "alternatives": 0.006, "cash": 0.0003}
    ticks = []
    for ins in instruments:
        rng = random.Random(ins.code)
        price = ins.last_price
        day = today
        series = []
        # A declared NAV (the AIF) does not wander; real instruments swap this for real history once a feed answers.
        vol = 0.0 if ins.price_source == "manual" else vols[ins.asset_class]
        for _ in range(260):
            series.append((day, round(price, 4)))
            price /= math.exp(rng.gauss(0.0004 if vol else 0.0, vol)) if vol else 1.0
            day -= timedelta(days=1)
        ins.prev_price = series[1][1]
        ticks.extend(PriceTick(instrument_id=ins.id, ts=d, price=p) for d, p in series)
    db.add_all(ticks)


def _units(ins: Instrument, value: float) -> float:
    """Shares and ETFs trade in whole units; fund units go to four decimals."""
    return max(1.0, float(round(value / ins.last_price))) if ins.kind in ("equity", "gold") else round(value / ins.last_price, 4)


def add_book(db: Session, client: Client, name: str, prices: dict[str, Instrument], cash: float) -> None:
    today = date.today()
    for code, value, months, cost_ratio in BOOKS[name]:
        ins = prices[code]
        db.add(Lot(firm_id=client.firm_id, client_id=client.id, instrument_id=ins.id, quantity=_units(ins, value),
                   unit_cost=round(ins.last_price * cost_ratio, 4), acquired_on=today - timedelta(days=months * 30)))
    db.add(CashBalance(client_id=client.id, amount=cash))


def active_client(db: Session, firm: Firm, family: Family, adviser: User, name: str, pan: str, *, answers: dict,
                  mode: str, value: float, category: str = "individual", relation: str = "self", slab: float = 30.0,
                  income: float = 0.0) -> Client:
    client = Client(firm_id=firm.id, family_id=family.id, adviser_id=adviser.id, name=name, category=category,
                    email=f"{name.split()[0].lower()}@example.test", mobile="", relationship_to_head=relation,
                    date_of_birth=date(1980, 1, 1), pan_encrypted=encrypt_field(pan), pan_hash=keyed_hash(pan),
                    pan_masked=mask_pan(pan), aadhaar_last4="0000", tax_slab_pct=slab, annual_income=income, status="active")
    db.add(client)
    db.flush()
    run = onboarding.start(db, client)
    db.add(KycRecord(firm_id=firm.id, client_id=client.id, status="verified", verified_at=utcnow(),
                     checks={"seeded": {"pass": True, "detail": "Synthetic record", "source": "sandbox"}},
                     extraction={"name": name, "pan_masked": client.pan_masked}))
    scored = risk.score_profile(answers)
    now = utcnow()
    profile = RiskProfile(
        firm_id=firm.id, client_id=client.id, capacity_score=scored["capacity_score"], appetite_score=scored["appetite_score"],
        category=scored["category"], bands=scored["bands"], answers=answers, rationale="Seeded demo profile.",
        signed_at=now, signature_hash=keyed_hash(canonical([client.id, scored["category"]])), review_due=date.today() + timedelta(days=300),
    )
    db.add(profile)
    pack = get_pack(firm.rule_pack)
    body = render(firm, client, profile, mode, value, 3, pack)
    db.add(Agreement(firm_id=firm.id, client_id=client.id, fee_mode=mode, fee_value=value, advance_months=3, body=body,
                     body_sha256=keyed_hash(body), ai_disclosure=True, status="signed", esign_ref="ESIGN-SEEDED", signed_at=now))
    fee = f"{value}% of assets a year" if mode == "aua" else f"₹{value:,.0f} a year"
    memory.remember(db, client.id, f"Risk profile signed: {scored['category']}",
                    f"{name} signed a {scored['category']} risk profile.", f"Risk profile signed {now.date()}")
    memory.remember(db, client.id, "Advisory agreement signed",
                    f"Fee: {fee}, up to 3 months in advance. AI use disclosed: yes.", f"Agreement ESIGN-SEEDED, signed {now.date()}")
    db.flush()
    for step in onboarding.STEP_KEYS:
        onboarding.complete_step(db, run, step, "Seeded")
    return client


def seed(db: Session) -> bool:
    if db.scalar(select(Firm).limit(1)) is not None:
        return False

    firm = Firm(name="Northstar Sandbox Advisors LLP", sebi_reg_no="INA000000000 (sandbox)", entity_type="non_individual")
    db.add(firm)
    db.flush()
    pw = hash_password(get_settings().demo_password)
    admin = User(firm_id=firm.id, email="admin@northstar.test", name="Ira Menon", role="admin", password_hash=pw)
    adviser = User(firm_id=firm.id, email="adviser@northstar.test", name="Asha Rao", role="adviser", password_hash=pw)
    officer = User(firm_id=firm.id, email="compliance@northstar.test", name="Dev Banerjee", role="compliance", password_hash=pw)
    db.add_all([admin, adviser, officer])
    db.flush()
    ledger.append(db, firm.id, "system", "platform.seeded", payload={"note": "Synthetic demo data"})

    instruments = [
        Instrument(code=c, name=n, kind=k, asset_class=ac, sub_class=sc, tax_class=tc, plan=pl, last_price=pr, prev_price=pr,
                   exit_load_pct=el, min_ticket=mt, exchange_symbol=REAL_SOURCES.get(c, ("", ""))[0],
                   amfi_code=REAL_SOURCES.get(c, ("", ""))[1], price_source="manual" if k in MANUAL_KINDS else "simulated")
        for c, n, k, ac, sc, tc, pl, pr, el, mt in INSTRUMENTS
    ]
    db.add_all(instruments)
    db.flush()
    seed_prices(db, instruments)
    by_code = {i.code: i for i in instruments}
    memory.seed_rulebook(db)

    def family(name: str, distribution: str | None = None) -> Family:
        f = Family(firm_id=firm.id, name=name, distribution_relationship=distribution)
        db.add(f)
        db.flush()
        return f

    fy = indian_fy(date.today())
    nair = active_client(db, firm, family("Nair"), adviser, "Priya Nair", "AABPN1111A", answers=MODERATE, mode="aua", value=1.0,
                          income=3_600_000)
    add_book(db, nair, "nair", by_code, 90_000)
    db.add(RealisedGain(firm_id=firm.id, client_id=nair.id, instrument_id=by_code["KOT-MC-D"].id, tax_year=fy, term="short",
                        tax_class="equity", amount=420_000, realised_on=date.today() - timedelta(days=90)))
    db.add(RealisedGain(firm_id=firm.id, client_id=nair.id, instrument_id=by_code["MIR-LC-D"].id, tax_year=fy, term="long",
                        tax_class="equity", amount=310_000, realised_on=date.today() - timedelta(days=60)))

    mehta = family("Mehta")
    arjun = active_client(db, firm, mehta, adviser, "Arjun Mehta", "AABPM2222B", answers=MODERATE, mode="flat", value=120_000)
    neha = active_client(db, firm, mehta, adviser, "Neha Mehta", "AABPM3333C", answers=MODERATE, mode="flat", value=120_000,
                         relation="dependent_spouse")
    add_book(db, arjun, "mehta_a", by_code, 200_000)
    add_book(db, neha, "mehta_n", by_code, 80_000)
    # Two quarters already billed: ₹1,20,000 of the ₹1,51,000 family limit is used.
    for member in (arjun, neha):
        for quarter, number in (("Q1", 1), ("Q2", 2)):
            suffix = f"{member.name[0]}{number}"
            db.add(Invoice(firm_id=firm.id, client_id=member.id, family_id=mehta.id, number=f"INV/SEED/{suffix}", financial_year=fy,
                           period=f"{quarter} FY{fy}", requested_fee_paise=to_paise(30_000), fee_paise=to_paise(30_000),
                           gst_paise=to_paise(5_400), total_paise=to_paise(35_400), status="paid", notes="Seeded"))

    kapoor = active_client(db, firm, family("Kapoor"), adviser, "Rohit Kapoor", "AABPK4444D", answers=MODERATE, mode="aua", value=1.5)
    add_book(db, kapoor, "kapoor", by_code, 150_000)

    bose = active_client(db, firm, family("Bose"), adviser, "Ananya Bose", "AABPB5555E", answers=AGGRESSIVE, mode="aua", value=1.2,
                          income=7_200_000)
    add_book(db, bose, "bose", by_code, 180_000)
    reddy = active_client(db, firm, family("Reddy HUF"), adviser, "Sunil Reddy HUF", "AAAHR6666F", answers=CONSERVATIVE, mode="flat",
                          value=60_000, category="huf", slab=20.0)
    add_book(db, reddy, "reddy", by_code, 250_000)
    zenith = active_client(db, firm, family("Zenith Holdings"), adviser, "Zenith Holdings Pvt Ltd", "AAACZ7777G", answers=MODERATE,
                           mode="aua", value=3.0, category="non_individual")
    add_book(db, zenith, "zenith", by_code, 2_000_000)

    # An approved basket for Kapoor. After the proposal, the family gained a distribution link.
    legs = [{"leg_id": new_id("leg"), "instrument_id": by_code["MIR-LC-R"].id, "code": "MIR-LC-R", "name": by_code["MIR-LC-R"].name,
             "kind": "mutual_fund", "asset_class": "equity", "plan": "regular", "side": "sell", "amount": 300_000.0,
             "quantity": round(300_000 / by_code["MIR-LC-R"].last_price, 4), "reason": "Move from regular plan to direct plan"},
            {"leg_id": new_id("leg"), "instrument_id": by_code["MIR-LC-D"].id, "code": "MIR-LC-D", "name": by_code["MIR-LC-D"].name,
             "kind": "mutual_fund", "asset_class": "equity", "plan": "direct", "side": "buy", "amount": 300_000.0,
             "quantity": round(300_000 / by_code["MIR-LC-D"].last_price, 4), "reason": "Direct plan of the same fund"}]
    switch = Proposal(firm_id=firm.id, client_id=kapoor.id, kind="rebalance", status="adviser_approved", legs=legs,
                      summary="Move from the regular plan to the direct plan.", adviser_approved_by=adviser.id,
                      rationale="The direct plan holds the same portfolio at a lower expense ratio, with no distributor commission.",
                      risks="Selling units held under a year may attract an exit load and short-term tax.",
                      assumptions="Today's prices; no change in the fund's portfolio.", version=1, published_at=utcnow(),
                      analysis={"note": "Seeded to demonstrate the segregation gate"})
    db.add(switch)
    db.flush()
    from .advisory import estimate_impact
    impact = estimate_impact(db, kapoor, legs)
    switch.analysis = {**switch.analysis, "impact": impact}
    db.add(RecommendationVersion(firm_id=firm.id, proposal_id=switch.id, version=1, legs=legs, summary=switch.summary,
                                 rationale=switch.rationale, risks=switch.risks, assumptions=switch.assumptions, client_note="",
                                 impact=impact, content_sha256="seeded", published_by=adviser.id, published_by_name=adviser.name))
    db.get(Family, kapoor.family_id).distribution_relationship = "Group company sold insurance-linked products to this family"
    ledger.append(db, firm.id, "user:" + officer.id, "family.distribution_flagged", subject=kapoor.family_id,
                  payload={"note": "Group CRM reports distribution revenue from this family"})

    client_user = User(firm_id=firm.id, email="priya@northstar.test", name="Priya Nair", role="client", password_hash=pw, client_id=nair.id)
    kapoor_user = User(firm_id=firm.id, email="rohit@northstar.test", name="Rohit Kapoor", role="client", password_hash=pw, client_id=kapoor.id)
    db.add_all([client_user, kapoor_user])

    # Onboarding pipeline
    # Onboarding clients have no adviser yet: they choose one from the firm's advisers.
    kavya = Client(firm_id=firm.id, family_id=family("Raman").id, name="Kavya Raman", email="kavya@example.test")
    rohan = Client(firm_id=firm.id, family_id=family("Sethi").id, name="Rohan Sethi", email="rohan@example.test")
    vikram = Client(firm_id=firm.id, family_id=family("Shah", "Group company distributes mutual funds to this family").id,
                    name="Vikram Shah", email="vikram@example.test")
    db.add_all([kavya, rohan, vikram])
    db.flush()
    db.add(User(firm_id=firm.id, email="kavya@northstar.test", name="Kavya Raman", role="client", password_hash=pw, client_id=kavya.id))
    for c in (nair, arjun, neha, kapoor, bose, reddy, zenith):
        db.add(AdvisoryAssignment(firm_id=firm.id, client_id=c.id, adviser_id=adviser.id, status="active",
                                  message="Seeded relationship", responded_at=utcnow()))
    dev_accounts(db)

    # No news is seeded: every instrument but the AIF is real, and headlines about real companies must be real.
    db.flush()
    db.commit()
    return True


def dev_accounts(db: Session) -> None:
    """Sandbox accounts for trying the adviser side: a second adviser in the same firm, an adviser at another firm
    (to show that firms cannot see each other's clients), and clients with no adviser yet. Created only alongside the
    synthetic demo data (DEMO_MODE), never on a database with real clients, and not in automated tests."""
    s = get_settings()
    if not s.demo_mode or s.env == "test":
        return
    firm = db.scalar(select(Firm).order_by(Firm.created_at).limit(1))
    if firm is None:
        return
    pw = hash_password(get_settings().demo_password)
    if db.scalar(select(User.id).where(User.email == "rahul@northstar.test")) is None:
        db.add(User(firm_id=firm.id, email="rahul@northstar.test", name="Rahul Iyer", role="adviser", password_hash=pw))
    if db.scalar(select(User.id).where(User.email == "adviser@meridian.test")) is None:
        other = Firm(name="Meridian Sandbox Wealth LLP", sebi_reg_no="INA000000001 (sandbox)", entity_type="non_individual")
        db.add(other)
        db.flush()
        db.add(User(firm_id=other.id, email="adviser@meridian.test", name="Kiran Das", role="adviser", password_hash=pw))
    for name, email, login in (("Meera Pillai", "meera@northstar.test", True), ("Arnav Desai", "arnav@example.test", False)):
        if db.scalar(select(Client.id).where(Client.email == email)) is None:
            fam = Family(firm_id=firm.id, name=name.split()[-1])
            db.add(fam)
            db.flush()
            client = Client(firm_id=firm.id, family_id=fam.id, name=name, email=email)
            db.add(client)
            db.flush()
            if login:
                db.add(User(firm_id=firm.id, email=email, name=name, role="client", password_hash=pw, client_id=client.id))
    db.flush()


def carry_over_assignments(db: Session) -> int:
    """Databases from before assignments were recorded: each client's existing adviser becomes an active assignment."""
    from sqlalchemy import exists

    has_row = exists().where(AdvisoryAssignment.client_id == Client.id)
    rows = db.scalars(select(Client).where(Client.adviser_id.is_not(None), ~has_row)).all()
    for c in rows:
        db.add(AdvisoryAssignment(firm_id=c.firm_id, client_id=c.id, adviser_id=c.adviser_id, status="active",
                                  message="Carried over from before assignments were recorded", responded_at=utcnow()))
        ledger.append(db, c.firm_id, "system", "assignment.carried_over", subject=c.id, payload={"adviser": c.adviser_id})
    return len(rows)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Create or reset the local demo database")
    parser.add_argument("--reset", action="store_true", help="Drop all tables first. Refuses to run on production.")
    args = parser.parse_args()

    if args.reset:
        if get_settings().env == "production":
            raise SystemExit("Refusing to reset a production database.")
        reset_schema()
    init_db()
    with SessionLocal() as session:
        print("seeded" if seed(session) else "already seeded")
