"""A client's own Angel One account: connect (on Angel One's sign-in page), sync, disconnect."""
from urllib.parse import urlencode

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..brokers import angelone, link
from ..config import get_settings
from ..db import get_db
from ..models import Client
from ..security import Principal, require_roles

router = APIRouter()
client_only = require_roles("client")

# Where Angel One sends the client back to, after our callback has stored the session. A fixed list: never a
# URL taken from the request, so the callback cannot be used to redirect anyone elsewhere.
RETURN_TO = {"web": "/portal/investments/", "mobile": "magellan://holdings"}


def _client(p: Principal, db: Session) -> Client:
    client = db.get(Client, p.client_id)
    if client is None:
        raise HTTPException(404, "Client not found.")
    if client.status == "onboarding":
        raise HTTPException(409, "Finish setting up your account first. You can connect Angel One once your agreement is signed.")
    return client


@router.get("/me/broker", tags=["Brokers"], summary="Your Angel One connection, if any")
def status(p: Principal = Depends(client_only), db: Session = Depends(get_db)):
    return link.payload(db, db.get(Client, p.client_id))


class StartBody(BaseModel):
    app: str = Field(default="web", pattern="^(web|mobile)$", description="Where to come back to after signing in")


@router.post("/me/broker/angelone/start", tags=["Brokers"],
             summary="Begin connecting: returns Angel One's own sign-in page. Advisly never sees your MPIN or OTP")
def start(body: StartBody, p: Principal = Depends(client_only), db: Session = Depends(get_db)):
    return {"url": link.start(db, _client(p, db), body.app)}


@router.get("/broker/angelone/callback", tags=["Brokers"], include_in_schema=False)
def callback(state: str = "", auth_token: str = "", feed_token: str = "", db: Session = Depends(get_db)):
    """Angel One's redirect after the client signs in. Tied to the client by the one-time state value."""
    pending = link.by_state(db, state)
    target = RETURN_TO.get(pending.return_to if pending else "web", RETURN_TO["web"])
    if target.startswith("/"):
        target = get_settings().app_url.rstrip("/") + target
    try:
        link.complete(db, state, auth_token)
        outcome = {"broker": "connected"}
    except (HTTPException, angelone.AngelOneError) as exc:
        db.rollback()
        outcome = {"broker": "failed", "reason": getattr(exc, "detail", None) or str(exc)}
    return RedirectResponse(f"{target}?{urlencode(outcome)}", status_code=302)


@router.post("/me/broker/sync", tags=["Brokers"], summary="Bring in what your Angel One account holds right now")
def sync(p: Principal = Depends(client_only), db: Session = Depends(get_db)):
    client = _client(p, db)
    result = link.sync(db, client)
    return {**result, **link.payload(db, client)}


@router.delete("/me/broker", tags=["Brokers"], summary="Disconnect Angel One and bring back the holdings you entered here")
def disconnect(p: Principal = Depends(client_only), db: Session = Depends(get_db)):
    client = _client(p, db)
    link.disconnect(db, client)
    return link.payload(db, client)
