"""Portfolio read model shared by agents and the API."""
from collections import defaultdict

from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from .models import CashBalance, Client, Lot, RiskProfile

ASSET_CLASSES = ("equity", "debt", "alternatives", "cash")


def client_lots(db: Session, client_id: str) -> list[Lot]:
    """The holdings that count: set-aside lots (while a broker account supplies the holdings) are left out."""
    return list(db.scalars(select(Lot).options(joinedload(Lot.instrument)).where(Lot.client_id == client_id,
                                                                                  Lot.active.is_(True))))


def client_cash(db: Session, client_id: str) -> float:
    row = db.get(CashBalance, client_id)
    return row.amount if row else 0.0


def adjust_cash(db: Session, client_id: str, delta: float) -> None:
    row = db.get(CashBalance, client_id)
    if row is None:
        db.add(CashBalance(client_id=client_id, amount=delta))
    else:
        row.amount += delta


def valuation(db: Session, client_id: str) -> dict:
    lots = client_lots(db, client_id)
    cash = client_cash(db, client_id)
    positions: dict[str, dict] = {}
    totals: dict[str, float] = defaultdict(float)
    for lot in lots:
        ins = lot.instrument
        value = lot.quantity * ins.last_price
        totals[ins.asset_class] += value
        p = positions.setdefault(ins.id, {
            "instrument_id": ins.id, "code": ins.code, "name": ins.name, "kind": ins.kind,
            "asset_class": ins.asset_class, "sub_class": ins.sub_class, "plan": ins.plan, "price": ins.last_price,
            "research_score": ins.research_score, "risk_score": ins.risk_score,
            "quantity": 0.0, "cost": 0.0, "value": 0.0,
        })
        p["quantity"] += lot.quantity
        p["cost"] += lot.quantity * lot.unit_cost
        p["value"] += value
    totals["cash"] += cash
    total = sum(totals.values())
    weights = {k: (totals[k] / total * 100 if total else 0.0) for k in ASSET_CLASSES}
    for p in positions.values():
        p["gain"] = p["value"] - p["cost"]
        p["weight"] = p["value"] / total * 100 if total else 0.0
    return {
        "total_value": total, "cash": cash, "invested_value": total - cash,
        "cost_basis": sum(p["cost"] for p in positions.values()),
        "by_class": {k: totals[k] for k in ASSET_CLASSES}, "weights": weights,
        "positions": sorted(positions.values(), key=lambda p: -p["value"]),
    }


def family_aua(db: Session, family_id: str) -> float:
    ids = db.scalars(select(Client.id).where(Client.family_id == family_id, Client.status == "active")).all()
    return sum(valuation(db, cid)["total_value"] for cid in ids)


def latest_profile(db: Session, client_id: str, signed_only: bool = True) -> RiskProfile | None:
    q = select(RiskProfile).where(RiskProfile.client_id == client_id)
    if signed_only:
        q = q.where(RiskProfile.signed_at.is_not(None))
    return db.scalar(q.order_by(RiskProfile.created_at.desc()).limit(1))


def drift_report(weights: dict[str, float], bands: dict[str, dict]) -> dict:
    rows = []
    for name in ASSET_CLASSES:
        band = bands[name]
        weight = weights[name]
        rows.append({
            "asset_class": name, "weight": round(weight, 2), "target": band["target"], "low": band["low"],
            "high": band["high"], "drift": round(weight - band["target"], 2),
            "breach": weight < band["low"] or weight > band["high"],
        })
    return {"rows": rows, "breached": any(r["breach"] for r in rows),
            "max_abs_drift": max(abs(r["drift"]) for r in rows)}
