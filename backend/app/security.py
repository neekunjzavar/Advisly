"""Authentication, field encryption and execution-clearance signing."""
import base64
import hashlib
import hmac
import json
import secrets
import time
from datetime import UTC, datetime, timedelta

import jwt
from cryptography.fernet import Fernet
from fastapi import Depends, Header, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import get_settings
from .db import get_db
from .models import ApiKey, Client, User

ALGORITHM = "HS256"
ALL_SCOPES = ("clients:read", "portfolios:read", "proposals:read", "proposals:write", "compliance:read", "agents:run")


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
    return f"scrypt${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        _, salt, digest = stored.split("$")
        candidate = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=2**14, r=8, p=1)
        return hmac.compare_digest(candidate.hex(), digest)
    except ValueError:
        return False


def password_version(user: User) -> str:
    """Changes whenever the password does, so a new password signs out every older session."""
    return hashlib.sha256(user.password_hash.encode()).hexdigest()[:12]


def create_token(user: User) -> str:
    settings = get_settings()
    now = datetime.now(UTC)
    payload = {"sub": user.id, "firm": user.firm_id, "role": user.role, "pwv": password_version(user),
               "iat": now, "exp": now + timedelta(minutes=settings.jwt_ttl_minutes)}
    return jwt.encode(payload, settings.jwt_secret, algorithm=ALGORITHM)


def _fernet() -> Fernet:
    settings = get_settings()
    key = settings.field_encryption_key
    if not key:
        key = base64.urlsafe_b64encode(hashlib.sha256(settings.jwt_secret.encode()).digest()).decode()
    return Fernet(key)


def encrypt_field(value: str) -> str:
    return _fernet().encrypt(value.encode()).decode()


def decrypt_field(value: str) -> str:
    return _fernet().decrypt(value.encode()).decode()


def keyed_hash(value: str) -> str:
    return hmac.new(get_settings().jwt_secret.encode(), value.encode(), hashlib.sha256).hexdigest()


def mask_pan(pan: str) -> str:
    return f"{pan[:2]}XXXXX{pan[-3:]}" if len(pan) == 10 else ""


class Principal:
    """Whoever is calling: a signed-in person, or a partner's API key."""

    def __init__(self, firm_id: str, actor: str, role: str, scopes: tuple[str, ...],
                 user: User | None = None, api_key: ApiKey | None = None):
        self.firm_id = firm_id
        self.actor = actor
        self.role = role
        self.scopes = scopes
        self.user = user
        self.api_key = api_key

    @property
    def client_id(self) -> str | None:
        return self.user.client_id if self.user and self.role == "client" else None


SESSION_COOKIE = "mgl_session"  # before client and staff sessions were separate; now only ever cleared
# A browser can hold a client session and a staff session at once (a demo shows both side by side). Each page says
# which one it means with the X-Magellan-Session header; the cookie must then belong to that kind of account.
SESSION_COOKIES = {"client": "mgl_client_session", "staff": "mgl_staff_session"}
SESSION_HEADER = "x-magellan-session"
CSRF_HEADER = "x-magellan-csrf"


def session_kind(role: str) -> str:
    return "client" if role == "client" else "staff"
SAFE_METHODS = ("GET", "HEAD", "OPTIONS")


def get_principal(
    request: Request,
    authorization: str | None = Header(default=None),
    x_api_key: str | None = Header(default=None),
    db: Session = Depends(get_db),
) -> Principal:
    if x_api_key:
        return _principal_from_key(db, x_api_key)
    kind: str | None = None  # set only for cookie sessions
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:]
    else:
        # The web app keeps its session in an HttpOnly cookie that scripts cannot read. A cookie is sent by the
        # browser automatically, so changes must also carry a custom header, which another site cannot add.
        kind = request.headers.get(SESSION_HEADER)
        if kind in SESSION_COOKIES:
            token = request.cookies.get(SESSION_COOKIES[kind])
        else:
            # No header: only unambiguous when the browser holds exactly one session.
            held = [k for k, name in SESSION_COOKIES.items() if request.cookies.get(name)]
            if len(held) > 1:
                raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Say which session to use with the X-Magellan-Session header.")
            kind = held[0] if held else None
            token = request.cookies.get(SESSION_COOKIES[kind]) if kind else None
        if not token:
            raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Sign in, or send an X-API-Key header.")
        if request.method not in SAFE_METHODS and request.headers.get(CSRF_HEADER) != "1":
            raise HTTPException(status.HTTP_403_FORBIDDEN, "This request did not come from the Advisly app.")
    try:
        claims = jwt.decode(token, get_settings().jwt_secret, algorithms=[ALGORITHM])
    except jwt.PyJWTError as exc:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Session expired or invalid.") from exc
    user = db.get(User, claims["sub"])
    if user is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Account no longer exists.")
    if claims.get("pwv") != password_version(user):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Your password changed. Sign in again.")
    if kind is not None and session_kind(user.role) != kind:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "This session belongs to another kind of account. Sign in again.")
    scopes = ALL_SCOPES if user.role != "client" else ()
    return Principal(user.firm_id, f"user:{user.id}", user.role, scopes, user=user)


def set_session_cookie(response, token: str, role: str) -> None:
    """A client's session and a staff session use different cookies, so both can be open in one browser."""
    settings = get_settings()
    response.set_cookie(SESSION_COOKIES[session_kind(role)], token, max_age=settings.jwt_ttl_minutes * 60, httponly=True,
                        secure=settings.env == "production", samesite="lax", path="/")
    response.delete_cookie(SESSION_COOKIE, path="/")


def clear_session_cookie(response, kind: str | None = None) -> None:
    """Sign out of one kind of session, or of both when kind is not given."""
    for k, name in SESSION_COOKIES.items():
        if kind is None or k == kind:
            response.delete_cookie(name, path="/")
    response.delete_cookie(SESSION_COOKIE, path="/")


def _principal_from_key(db: Session, raw: str) -> Principal:
    key = db.scalar(select(ApiKey).where(ApiKey.key_hash == hashlib.sha256(raw.encode()).hexdigest()))
    if key is None or key.revoked_at is not None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Unknown or revoked API key.")
    key.last_used_at = datetime.now(UTC).replace(tzinfo=None)
    db.commit()
    return Principal(key.firm_id, f"apikey:{key.id}", "integration", tuple(key.scopes), api_key=key)


def require_roles(*roles: str):
    def check(p: Principal = Depends(get_principal)) -> Principal:
        if p.role not in roles:
            raise HTTPException(status.HTTP_403_FORBIDDEN, f"Requires one of: {', '.join(roles)}.")
        return p
    return check


def require_scope(scope: str, *roles: str):
    """Staff with a permitted role pass. API keys need the scope. Clients are refused."""
    def check(p: Principal = Depends(get_principal)) -> Principal:
        if p.api_key is not None:
            if scope not in p.scopes:
                raise HTTPException(status.HTTP_403_FORBIDDEN, f"API key lacks scope '{scope}'.")
            return p
        allowed = roles or ("admin", "adviser", "compliance")
        if p.role not in allowed:
            raise HTTPException(status.HTTP_403_FORBIDDEN, f"Requires one of: {', '.join(allowed)}.")
        return p
    return check


def get_client_scoped(client_id: str, db: Session, p: Principal) -> Client:
    """Load a client only if this caller may see them. Other firms' records look like a 404."""
    client = db.get(Client, client_id)
    if client is None or client.firm_id != p.firm_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Client not found.")
    if p.role == "client" and p.client_id != client.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Client not found.")
    if p.role == "adviser":
        from .advisory import adviser_serves

        if not adviser_serves(db, p.user.id, client.id):
            raise HTTPException(status.HTTP_403_FORBIDDEN,
                                "You are not this client's adviser. Clients choose their adviser; you see a client once you accept their request.")
    return client


def legs_digest(legs: list[dict]) -> str:
    """Stable digest of a basket. The Go router computes the same value independently."""
    lines = [f"{leg['leg_id']}|{leg['side']}|{leg['code']}|{round(leg['amount'] * 100)}" for leg in legs]
    return hashlib.sha256("\n".join(lines).encode()).hexdigest()


def sign_clearance(basket_id: str, client_id: str, legs: list[dict], ttl_seconds: int = 300) -> str:
    payload = {"basket_id": basket_id, "client_id": client_id, "legs_sha256": legs_digest(legs),
               "exp": int(time.time()) + ttl_seconds}
    body = base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode()).decode().rstrip("=")
    signature = hmac.new(get_settings().clearance_secret.encode(), body.encode(), hashlib.sha256).hexdigest()
    return f"{body}.{signature}"


def verify_clearance(token: str, basket_id: str, legs: list[dict]) -> tuple[bool, str]:
    try:
        body, signature = token.split(".")
    except (ValueError, AttributeError):
        return False, "malformed clearance"
    expected = hmac.new(get_settings().clearance_secret.encode(), body.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, signature):
        return False, "bad signature"
    payload = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))
    if payload["exp"] < time.time():
        return False, "clearance expired"
    if payload["basket_id"] != basket_id:
        return False, "clearance is for another basket"
    if payload["legs_sha256"] != legs_digest(legs):
        return False, "basket changed after clearance"
    return True, "ok"
