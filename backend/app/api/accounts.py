"""Sign-in, client sign-up and password management."""
import hashlib
import secrets
import threading
import time
from collections import defaultdict
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import applications, ledger, notify, push
from ..config import get_settings
from ..db import get_db
from ..models import (
    AdviserApplication,
    Client,
    DeviceToken,
    Family,
    Firm,
    LoginThrottle,
    PasswordReset,
    StaffInvitation,
    User,
    utcnow,
)
from ..security import (
    CSRF_HEADER,
    SESSION_HEADER,
    Principal,
    clear_session_cookie,
    create_token,
    get_principal,
    hash_password,
    require_roles,
    set_session_cookie,
    verify_password,
)
from .legal import PRIVACY_VERSION, TERMS_VERSION

router = APIRouter()
DEMO_ROLES = {"adviser": "adviser@northstar.test", "compliance": "compliance@northstar.test", "admin": "admin@northstar.test",
              "client": "priya@northstar.test", "onboarding_client": "kavya@northstar.test", "blocked_client": "rohit@northstar.test"}
# Passwords that meet the character rules but appear at the top of every breach list.
COMMON_PASSWORDS = {"password@123", "password@1", "password#123", "password!123", "p@ssw0rd", "p@ssw0rd1", "p@ssw0rd123",
                    "admin@123", "admin@1234", "welcome@123", "welcome@1", "india@123", "india@1234", "qwerty@123",
                    "qwerty@1", "abc@1234", "abcd@1234", "test@123", "test@1234", "pass@123", "pass@1234", "user@123",
                    "hello@123", "login@123", "letmein@1", "iloveyou@1", "changeme@1", "summer@2026", "winter@2026"}
PASSWORD_MIN, PASSWORD_MAX = 8, 128
# The rules shown to people, in the order they are checked. Sign-up, reset and change all use these.
PASSWORD_RULES = [
    ("length", f"{PASSWORD_MIN} to {PASSWORD_MAX} characters"),
    ("upper", "An uppercase letter (A-Z)"),
    ("lower", "A lowercase letter (a-z)"),
    ("digit", "A number (0-9)"),
    ("symbol", "A symbol, such as ! @ # $ % & *"),
]
RESET_TTL = timedelta(minutes=30)
SIGNUPS_PER_HOUR = 10
_DUMMY_HASH = hash_password(secrets.token_hex(8))
_signups: dict[str, list[float]] = defaultdict(list)
_signups_lock = threading.Lock()


def user_payload(user: User) -> dict:
    return {"id": user.id, "name": user.name, "email": user.email, "role": user.role, "client_id": user.client_id}


def unmet_password_rules(password: str) -> list[str]:
    """The keys of PASSWORD_RULES that a password does not meet."""
    checks = {
        "length": PASSWORD_MIN <= len(password) <= PASSWORD_MAX,
        "upper": any(c.isupper() for c in password),
        "lower": any(c.islower() for c in password),
        "digit": any(c.isdigit() for c in password),
        "symbol": any(not c.isalnum() and not c.isspace() for c in password),
    }
    return [key for key, _ in PASSWORD_RULES if not checks[key]]


def password_problem(password: str, email: str = "") -> str | None:
    if password != password.strip():
        return "Do not start or end the password with a space."
    unmet = unmet_password_rules(password)
    if unmet:
        labels = dict(PASSWORD_RULES)
        needs = [labels[k][0].lower() + labels[k][1:] for k in unmet]
        return "Password needs: " + "; ".join(needs) + "."
    if password.lower() in COMMON_PASSWORDS:
        return "That password is too common."
    local = email.split("@")[0].lower()
    if len(local) >= 4 and local in password.lower():
        return "Do not include your email address in the password."
    return None


STAFF_ROLES = ("admin", "adviser", "compliance")
INVITE_TTL = timedelta(days=7)


def _session(user: User, request: Request | None = None, response: Response | None = None) -> dict:
    """The web app gets an HttpOnly cookie and no token in the body; the phone app keeps the token in secure storage."""
    token = create_token(user)
    if response is not None and request is not None and request.headers.get(CSRF_HEADER) == "1":
        set_session_cookie(response, token, user.role)
        return {"session": "cookie", "user": user_payload(user)}
    return {"token": token, "user": user_payload(user)}


# --- Sign-in ------------------------------------------------------------------------------

class Login(BaseModel):
    email: str = Field(max_length=200)
    password: str = Field(max_length=200)
    portal: str = Field(default="", pattern="^(|client|advisor)$",
                        description="Which sign-in page was used. A client account cannot use the adviser sign-in, and the reverse")


@router.post("/auth/login", tags=["Auth"], summary="Sign in with email and password")
def login(body: Login, request: Request, response: Response, db: Session = Depends(get_db)):
    settings = get_settings()
    email = body.email.strip().lower()
    now = utcnow()
    throttle = db.get(LoginThrottle, email)
    if throttle and throttle.locked_until and throttle.locked_until > now:
        minutes = max(1, round((throttle.locked_until - now).total_seconds() / 60))
        raise HTTPException(429, f"Too many failed attempts. Try again in {minutes} minute{'s' if minutes != 1 else ''}.")
    user = db.scalar(select(User).where(User.email == email))
    if user is None and (application := applications.latest_for_email(db, email)) is not None \
            and verify_password(body.password, application.password_hash):
        applications.settle(db, application)
        db.commit()
        if application.status == "approved":
            user = db.scalar(select(User).where(User.email == email))
        elif application.status == "pending":
            raise HTTPException(403, "Your application to join as an adviser is waiting for the firm's approval.")
        else:
            raise HTTPException(403, "Your application to join as an adviser was not approved.")
    # Hash even for unknown emails, so response time does not reveal which accounts exist.
    ok = verify_password(body.password, user.password_hash if user else _DUMMY_HASH) and user is not None
    if not ok:
        throttle = throttle or LoginThrottle(email=email, failures=0)
        throttle.failures += 1
        if throttle.failures >= settings.login_max_failures:
            throttle.failures = 0
            throttle.locked_until = now + timedelta(minutes=settings.login_lock_minutes)
        db.add(throttle)
        if user is not None:
            ledger.append(db, user.firm_id, f"user:{user.id}", "auth.failed", subject=user.id,
                          payload={"locked": throttle.locked_until is not None and throttle.locked_until > now})
        db.commit()
        raise HTTPException(401, "Email or password is incorrect.")
    # The right password on the wrong page: say which page to use, without signing in.
    if body.portal == "advisor" and user.role == "client":
        raise HTTPException(403, "This is a client account. Use Client sign in.")
    if body.portal == "client" and user.role in STAFF_ROLES:
        raise HTTPException(403, "This is a staff account. Use Advisor sign in.")
    if throttle:
        db.delete(throttle)
    ledger.append(db, user.firm_id, f"user:{user.id}", "auth.signed_in", subject=user.id, payload={"portal": body.portal})
    db.commit()
    return _session(user, request, response)


@router.post("/auth/logout", tags=["Auth"], summary="Sign out of this browser")
def logout(request: Request, response: Response):
    # Signing out of the client tab leaves an adviser tab in the same browser signed in, and the reverse.
    kind = request.headers.get(SESSION_HEADER)
    clear_session_cookie(response, kind if kind in ("client", "staff") else None)
    return {"signed_out": True}


class DemoLogin(BaseModel):
    role: str
    access_code: str = ""


@router.post("/auth/demo-login", tags=["Auth"], summary="One-click demo sign-in, when DEMO_LOGIN is on")
def demo_login(body: DemoLogin, request: Request, response: Response, db: Session = Depends(get_db)):
    settings = get_settings()
    if not settings.demo_login:
        raise HTTPException(404, "Not found.")
    if settings.demo_access_code and not secrets.compare_digest(body.access_code, settings.demo_access_code):
        raise HTTPException(403, "That access code is not valid.")
    user = db.scalar(select(User).where(User.email == DEMO_ROLES.get(body.role, "")))
    if user is None:
        raise HTTPException(400, f"Unknown demo role. Use one of: {', '.join(DEMO_ROLES)}.")
    return _session(user, request, response)


@router.get("/auth/config", tags=["Auth"], summary="Which sign-in options this server offers")
def auth_config():
    s = get_settings()
    return {"demo_login": s.demo_login, "access_code_required": bool(s.demo_access_code), "public_signup": s.public_signup,
            "password_rules": [{"key": k, "label": label} for k, label in PASSWORD_RULES],
            "sandbox_delivery": s.sandbox_delivery and not s.smtp_host, "demo_mode": s.demo_login,
            "demo_signup": s.demo_signup, "adviser_applications": s.adviser_applications}


@router.get("/auth/demo-config", tags=["Auth"], include_in_schema=False)
def demo_config():
    return auth_config()


# --- Client sign-up -----------------------------------------------------------------------

class Signup(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    mobile: str = Field(pattern=r"^[6-9]\d{9}$", description="Ten-digit Indian mobile number")
    password: str = Field(max_length=128)
    category: str = Field(default="individual", pattern="^(individual|huf)$")
    accept_terms: bool
    terms_version: str | None = Field(default=None, max_length=32, description="The Terms version the person read")
    privacy_version: str | None = Field(default=None, max_length=32, description="The Privacy Notice version the person read")
    demo: bool = Field(default=False, description="Demo mode: identity checks are simulated and always pass")
    gender: str = Field(default="", pattern="^(F|M|O)?$", description="F, M or O. The sandbox UIDAI returns it as on file")
    address: str = Field(default="", max_length=300, description="The sandbox UIDAI returns it as on file")


def _signup_allowed(ip: str) -> bool:
    now = time.monotonic()
    with _signups_lock:
        window = [t for t in _signups[ip] if now - t < 3600]
        allowed = len(window) < SIGNUPS_PER_HOUR
        if allowed:
            window.append(now)
        _signups[ip] = window
    return allowed


@router.post("/auth/signup", tags=["Auth"], status_code=201, summary="Open a client account and start onboarding")
def signup(body: Signup, request: Request, response: Response, db: Session = Depends(get_db)):
    if not get_settings().public_signup:
        raise HTTPException(403, "Accounts are opened by invitation from your adviser.")
    if not body.accept_terms:
        raise HTTPException(422, "Accept the terms and privacy notice to continue.")
    if (body.terms_version or TERMS_VERSION) != TERMS_VERSION or (body.privacy_version or PRIVACY_VERSION) != PRIVACY_VERSION:
        raise HTTPException(409, "The Terms of Service or Privacy Notice changed while you were signing up. "
                                 "Reload the page, read the new version and try again.")
    if not _signup_allowed(request.client.host if request.client else "unknown"):
        raise HTTPException(429, "Too many new accounts from this network. Try again later.")
    address = " ".join(body.address.split())
    if body.demo:
        if not get_settings().demo_signup:
            raise HTTPException(403, "Demo mode is switched off on this server.")
        if not body.gender or len(address) < 5:
            raise HTTPException(422, "Demo mode needs your gender and address.")
    email = str(body.email).lower()
    if problem := password_problem(body.password, email):
        raise HTTPException(422, problem)
    if db.scalar(select(User.id).where(User.email == email)):
        raise HTTPException(409, "An account with this email already exists. Sign in instead.")
    firm = db.scalar(select(Firm).order_by(Firm.created_at).limit(1))
    if firm is None:
        raise HTTPException(503, "This adviser is not accepting clients yet.")
    name = " ".join(body.name.split())
    family = Family(firm_id=firm.id, name=name.split()[-1])
    db.add(family)
    db.flush()
    # No adviser yet: the client chooses one and asks; the adviser accepts or declines.
    client = Client(firm_id=firm.id, family_id=family.id, adviser_id=None, name=name,
                    email=email, mobile=body.mobile, category=body.category, demo=body.demo,
                    gender=body.gender, address=address)
    db.add(client)
    db.flush()
    user = User(firm_id=firm.id, email=email, name=name, role="client", password_hash=hash_password(body.password),
                client_id=client.id)
    db.add(user)
    db.flush()
    ledger.append(db, firm.id, f"user:{user.id}", "client.signed_up", subject=client.id,
                  payload={"category": body.category, "demo": body.demo})
    # The consent record: which wording was accepted, and when (the ledger entry carries the time).
    ledger.append(db, firm.id, f"user:{user.id}", "consent.accepted", subject=client.id,
                  payload={"terms_version": TERMS_VERSION, "privacy_version": PRIVACY_VERSION,
                           "purposes": ["investment_advice", "kyc", "account_messages_email_sms"]})
    db.commit()
    return _session(user, request, response)


# --- Devices for push notifications --------------------------------------------------------

class Device(BaseModel):
    token: str = Field(max_length=200, description="Expo push token, like ExponentPushToken[...]")
    platform: str = Field(default="", max_length=20)


@router.post("/me/devices", tags=["Auth"], status_code=201, summary="Register this phone for push notifications")
def register_device(body: Device, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    if p.user is None:
        raise HTTPException(403, "API keys do not receive notifications.")
    if not push.valid_token(body.token):
        raise HTTPException(422, "That is not an Expo push token.")
    device = db.scalar(select(DeviceToken).where(DeviceToken.token == body.token))
    if device is None:
        db.add(DeviceToken(user_id=p.user.id, token=body.token, platform=body.platform))
    else:  # the same phone, now signed in as someone else
        device.user_id, device.platform = p.user.id, body.platform
    db.commit()
    return {"registered": True}


@router.delete("/me/devices/{token}", tags=["Auth"], summary="Stop push notifications to this phone")
def remove_device(token: str, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    device = db.scalar(select(DeviceToken).where(DeviceToken.token == token))
    if device is not None and p.user is not None and device.user_id == p.user.id:
        db.delete(device)
        db.commit()
    return {"removed": True}


# --- Passwords ----------------------------------------------------------------------------

class Forgot(BaseModel):
    email: str = Field(max_length=200)


RESETS_PER_EMAIL_PER_HOUR = 3
RESETS_PER_IP_PER_HOUR = 20
_forgot_ips: dict[str, list[float]] = defaultdict(list)
_FORGOT_SENT = "If an account uses that email, we have sent a link to reset your password. It works for 30 minutes."


def _forgot_allowed(ip: str) -> bool:
    now = time.monotonic()
    with _signups_lock:
        window = [t for t in _forgot_ips[ip] if now - t < 3600]
        allowed = len(window) < RESETS_PER_IP_PER_HOUR
        if allowed:
            window.append(now)
        _forgot_ips[ip] = window
    return allowed


def _first_name(user: User) -> str:
    return (user.name or "").split(" ")[0] or "there"


@router.post("/auth/password/forgot", tags=["Auth"], summary="Email a password reset link")
def forgot(body: Forgot, request: Request, db: Session = Depends(get_db)):
    """The answer is the same whether or not the email has an account, so the form cannot be used to find accounts."""
    if not _forgot_allowed(request.client.host if request.client else "unknown"):
        raise HTTPException(429, "Too many reset requests from this network. Try again in an hour.")
    out: dict = {"message": _FORGOT_SENT}
    user = db.scalar(select(User).where(User.email == body.email.strip().lower()))
    if user is None:
        return out
    now = utcnow()
    recent = db.scalars(select(PasswordReset).where(PasswordReset.user_id == user.id,
                                                    PasswordReset.created_at > now - timedelta(hours=1))).all()
    if len(recent) >= RESETS_PER_EMAIL_PER_HOUR:
        # Quietly: a different answer here would tell a stranger that the account exists.
        return out
    # Only the newest link works, so an older email lying in an inbox cannot be used.
    for older in db.scalars(select(PasswordReset).where(PasswordReset.user_id == user.id, PasswordReset.used_at.is_(None))):
        older.used_at = now
    token = secrets.token_urlsafe(32)
    db.add(PasswordReset(user_id=user.id, token_hash=hashlib.sha256(token.encode()).hexdigest(), expires_at=now + RESET_TTL))
    link = f"{get_settings().app_url.rstrip('/')}/reset-password/?token={token}"
    ignore = "If you did not ask for this, you can ignore this email. Your password stays the same."
    delivery = notify.send_email(
        db, user.email, "Reset your Advisly password",
        f"Hello {_first_name(user)},\n\nWe received a request to reset the password for your Advisly account.\n\n"
        f"Open this link within 30 minutes to choose a new password:\n{link}\n\n"
        f"The link works once. {ignore}\n\nAdvisly",
        notify.render_html([f"Hello {_first_name(user)},",
                            "We received a request to reset the password for your Advisly account. "
                            "Use the button below within 30 minutes to choose a new password. The link works once."],
                           button=("Reset password", link), footer=ignore))
    ledger.append(db, user.firm_id, f"user:{user.id}", "auth.reset_requested", subject=user.id)
    db.commit()
    if delivery:
        out["sandbox_message"] = delivery
    return out


def _reset_row(db: Session, token: str) -> PasswordReset | None:
    row = db.scalar(select(PasswordReset).where(PasswordReset.token_hash == hashlib.sha256(token.encode()).hexdigest()))
    if row is None or row.used_at is not None or row.expires_at < utcnow():
        return None
    return row


class ResetCheck(BaseModel):
    token: str = Field(max_length=200)


@router.post("/auth/password/reset/check", tags=["Auth"], summary="Whether a reset link can still be used")
def reset_check(body: ResetCheck, db: Session = Depends(get_db)):
    """Lets the reset page say straight away that a link has expired, before anyone types a new password."""
    return {"valid": _reset_row(db, body.token) is not None}


class Reset(BaseModel):
    token: str = Field(min_length=20, max_length=200)
    password: str = Field(max_length=128)


@router.post("/auth/password/reset", tags=["Auth"], summary="Choose a new password with a reset link")
def reset(body: Reset, db: Session = Depends(get_db)):
    """Sets the new password and signs out every session on the account. It does not sign in: the person signs in
    again with the new password, which also proves they know it."""
    row = _reset_row(db, body.token)
    if row is None:
        raise HTTPException(400, "This reset link has expired or was already used. Ask for a new one.")
    user = db.get(User, row.user_id)
    if problem := password_problem(body.password, user.email):
        raise HTTPException(422, problem)
    if verify_password(body.password, user.password_hash):
        raise HTTPException(422, "Choose a password different from your current one.")
    # A new hash changes the password version in every session token, so all of them stop working.
    user.password_hash = hash_password(body.password)
    for other in db.scalars(select(PasswordReset).where(PasswordReset.user_id == user.id, PasswordReset.used_at.is_(None))):
        other.used_at = utcnow()
    throttle = db.get(LoginThrottle, user.email)
    if throttle:
        db.delete(throttle)
    login = f"{get_settings().app_url.rstrip('/')}/login/" + ("" if user.role == "client" else "?as=advisor")
    warning = ("If you did not do this, reset your password straight away from the sign-in page and contact "
               f"{get_settings().grievance_email}.")
    notify.send_email(
        db, user.email, "Your Advisly password was changed",
        f"Hello {_first_name(user)},\n\nThe password for your Advisly account was just changed, and every device "
        f"that was signed in has been signed out.\n\nSign in with your new password: {login}\n\n{warning}\n\nAdvisly",
        notify.render_html([f"Hello {_first_name(user)},",
                            "The password for your Advisly account was just changed, and every device that was "
                            "signed in has been signed out."], button=("Sign in", login), footer=warning))
    ledger.append(db, user.firm_id, f"user:{user.id}", "auth.password_reset", subject=user.id)
    db.commit()
    return {"message": "Your password has been changed. Sign in with your new password.",
            "portal": "client" if user.role == "client" else "advisor", "email": user.email}


class ChangePassword(BaseModel):
    current_password: str = Field(max_length=200)
    new_password: str = Field(max_length=128)


@router.post("/auth/password/change", tags=["Auth"], summary="Change your password. Other sessions are signed out")
def change_password(body: ChangePassword, request: Request, response: Response, p: Principal = Depends(get_principal),
                    db: Session = Depends(get_db)):
    if p.user is None:
        raise HTTPException(403, "API keys do not have passwords.")
    user = db.get(User, p.user.id)
    if not verify_password(body.current_password, user.password_hash):
        raise HTTPException(400, "Your current password is not right.")
    if body.new_password == body.current_password:
        raise HTTPException(422, "Choose a password different from your current one.")
    if problem := password_problem(body.new_password, user.email):
        raise HTTPException(422, problem)
    user.password_hash = hash_password(body.new_password)
    ledger.append(db, user.firm_id, f"user:{user.id}", "auth.password_changed", subject=user.id)
    db.commit()
    return _session(user, request, response)


# --- Staff invitations ----------------------------------------------------------------------
# Advisers and compliance staff join only by an administrator's invitation. Public sign-up creates clients only.

class Invite(BaseModel):
    email: EmailStr
    name: str = Field(min_length=2, max_length=120)
    role: str = Field(pattern="^(adviser|compliance)$")


def _invite_payload(inv: StaffInvitation) -> dict:
    now = utcnow()
    state = "accepted" if inv.accepted_at else "revoked" if inv.revoked_at else "expired" if inv.expires_at < now else "pending"
    return {"id": inv.id, "email": inv.email, "name": inv.name, "role": inv.role, "status": state,
            "expires_at": inv.expires_at.isoformat() + "Z", "created_at": inv.created_at.isoformat() + "Z"}


@router.post("/firm/invitations", tags=["Auth"], status_code=201, summary="Invite an adviser or compliance officer (admin)")
def invite_staff(body: Invite, p: Principal = Depends(require_roles("admin")), db: Session = Depends(get_db)):
    email = str(body.email).lower()
    if db.scalar(select(User.id).where(User.email == email)):
        raise HTTPException(409, "Someone already has an account with this email.")
    for old in db.scalars(select(StaffInvitation).where(StaffInvitation.email == email, StaffInvitation.firm_id == p.firm_id,
                                                        StaffInvitation.accepted_at.is_(None), StaffInvitation.revoked_at.is_(None))):
        old.revoked_at = utcnow()
    token = secrets.token_urlsafe(32)
    inv = StaffInvitation(firm_id=p.firm_id, email=email, name=" ".join(body.name.split()), role=body.role,
                          token_hash=hashlib.sha256(token.encode()).hexdigest(), invited_by=p.user.id,
                          expires_at=utcnow() + INVITE_TTL)
    db.add(inv)
    db.flush()
    firm = db.get(Firm, p.firm_id)
    link = f"{get_settings().app_url.rstrip('/')}/advisors/invite/?token={token}"
    role = "an adviser" if body.role == "adviser" else "a compliance officer"
    delivery = notify.send_email(db, email, f"You are invited to join {firm.name} on Advisly",
                                 f"Hello {inv.name},\n\n{p.user.name} has invited you to join {firm.name} as {role}.\n"
                                 f"Use this link within 7 days to choose your password:\n{link}\n\n"
                                 "If you were not expecting this, ignore this email.")
    ledger.append(db, p.firm_id, p.actor, "staff.invited", subject=inv.id,
                  payload={"role": body.role, "email_sha256": hashlib.sha256(email.encode()).hexdigest()})
    db.commit()
    out = _invite_payload(inv)
    if delivery:
        out["sandbox_message"] = delivery
    return out


@router.get("/firm/invitations", tags=["Auth"], summary="Staff invitations (admin)")
def list_invitations(p: Principal = Depends(require_roles("admin")), db: Session = Depends(get_db)):
    rows = db.scalars(select(StaffInvitation).where(StaffInvitation.firm_id == p.firm_id).order_by(StaffInvitation.created_at.desc()))
    return [_invite_payload(r) for r in rows]


@router.delete("/firm/invitations/{invitation_id}", tags=["Auth"], summary="Revoke an invitation that has not been accepted (admin)")
def revoke_invitation(invitation_id: str, p: Principal = Depends(require_roles("admin")), db: Session = Depends(get_db)):
    inv = db.get(StaffInvitation, invitation_id)
    if inv is None or inv.firm_id != p.firm_id:
        raise HTTPException(404, "Invitation not found.")
    if inv.accepted_at:
        raise HTTPException(409, "This invitation was already accepted.")
    inv.revoked_at = inv.revoked_at or utcnow()
    ledger.append(db, p.firm_id, p.actor, "staff.invitation_revoked", subject=inv.id)
    db.commit()
    return _invite_payload(inv)


def _open_invitation(db: Session, token: str) -> StaffInvitation:
    inv = db.scalar(select(StaffInvitation).where(StaffInvitation.token_hash == hashlib.sha256(token.encode()).hexdigest()))
    if inv is None or inv.revoked_at or inv.accepted_at or inv.expires_at < utcnow():
        raise HTTPException(400, "This invitation has expired or was already used. Ask your firm's administrator for a new one.")
    return inv


@router.get("/auth/invitations/{token}", tags=["Auth"], summary="Who an invitation is for, before accepting it")
def read_invitation(token: str, db: Session = Depends(get_db)):
    inv = _open_invitation(db, token)
    firm = db.get(Firm, inv.firm_id)
    return {"name": inv.name, "email": inv.email, "role": inv.role, "firm": firm.name, "expires_at": inv.expires_at.isoformat() + "Z"}


class AcceptInvite(BaseModel):
    token: str = Field(min_length=20, max_length=200)
    password: str = Field(max_length=128)


@router.post("/auth/invitations/accept", tags=["Auth"], status_code=201, summary="Accept a staff invitation and choose a password")
def accept_invitation(body: AcceptInvite, request: Request, response: Response, db: Session = Depends(get_db)):
    inv = _open_invitation(db, body.token)
    if db.scalar(select(User.id).where(User.email == inv.email)):
        raise HTTPException(409, "An account with this email already exists. Sign in instead.")
    if problem := password_problem(body.password, inv.email):
        raise HTTPException(422, problem)
    user = User(firm_id=inv.firm_id, email=inv.email, name=inv.name, role=inv.role, password_hash=hash_password(body.password))
    db.add(user)
    inv.accepted_at = utcnow()
    db.flush()
    ledger.append(db, inv.firm_id, f"user:{user.id}", "staff.joined", subject=user.id, payload={"invitation": inv.id, "role": inv.role})
    db.commit()
    return _session(user, request, response)


# --- Advisers applying to join --------------------------------------------------------------
# An application gives no access. The firm approves it (in the demo, automatically after a few seconds and
# recorded as simulated); only then can the adviser sign in. Public client sign-up never creates staff.

CERTIFICATE = r"^[A-Za-z0-9][A-Za-z0-9/-]{5,39}$"


class AdviserApply(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    mobile: str = Field(pattern=r"^[6-9]\d{9}$", description="Ten-digit Indian mobile number")
    password: str = Field(max_length=128)
    nism_xa: str = Field(pattern=CERTIFICATE, description="NISM Series X-A certificate number")
    nism_xb: str = Field(pattern=CERTIFICATE, description="NISM Series X-B certificate number")
    experience_years: int = Field(default=0, ge=0, le=60)
    accept_terms: bool


@router.post("/auth/adviser-applications", tags=["Auth"], status_code=201, summary="Apply to join the firm as an adviser")
def apply_as_adviser(body: AdviserApply, request: Request, db: Session = Depends(get_db)):
    if not get_settings().adviser_applications:
        raise HTTPException(403, "This firm is not taking applications. Ask its administrator for an invitation.")
    if not body.accept_terms:
        raise HTTPException(422, "Accept the terms and privacy notice to continue.")
    if not _signup_allowed(request.client.host if request.client else "unknown"):
        raise HTTPException(429, "Too many applications from this network. Try again later.")
    email = str(body.email).lower()
    if problem := password_problem(body.password, email):
        raise HTTPException(422, problem)
    if body.nism_xa.strip().upper() == body.nism_xb.strip().upper():
        raise HTTPException(422, "The X-A and X-B certificates have different numbers.")
    if db.scalar(select(User.id).where(User.email == email)):
        raise HTTPException(409, "An account with this email already exists. Sign in instead.")
    if db.scalar(select(AdviserApplication.id).where(AdviserApplication.email == email, AdviserApplication.status == "pending")):
        raise HTTPException(409, "An application with this email is already waiting for approval.")
    firm = db.scalar(select(Firm).order_by(Firm.created_at).limit(1))
    if firm is None:
        raise HTTPException(503, "This firm is not set up yet.")
    token = secrets.token_urlsafe(24)
    a = AdviserApplication(firm_id=firm.id, name=" ".join(body.name.split()), email=email, mobile=body.mobile,
                           password_hash=hash_password(body.password), nism_xa=body.nism_xa.strip().upper(),
                           nism_xb=body.nism_xb.strip().upper(), experience_years=body.experience_years,
                           status_token_hash=hashlib.sha256(token.encode()).hexdigest())
    db.add(a)
    db.flush()
    ledger.append(db, firm.id, f"applicant:{a.id}", "staff.applied", subject=a.id,
                  payload={"email_sha256": hashlib.sha256(email.encode()).hexdigest(), "terms_version": TERMS_VERSION})
    db.commit()
    # The status token lets this browser or phone follow the application without signing in. It is not a password.
    return {"application": {**applications.payload(a), "firm": firm.name}, "status_token": token}


@router.get("/auth/adviser-applications/status", tags=["Auth"], summary="Follow an application with its status token")
def application_status(token: str, db: Session = Depends(get_db)):
    a = db.scalar(select(AdviserApplication).where(AdviserApplication.status_token_hash == hashlib.sha256(token.encode()).hexdigest()))
    if a is None:
        raise HTTPException(404, "Application not found.")
    applications.settle(db, a)
    db.commit()
    return {**applications.payload(a), "firm": db.get(Firm, a.firm_id).name}


@router.get("/firm/adviser-applications", tags=["Auth"], summary="Adviser applications (admin)")
def list_applications(p: Principal = Depends(require_roles("admin")), db: Session = Depends(get_db)):
    rows = db.scalars(select(AdviserApplication).where(AdviserApplication.firm_id == p.firm_id)
                      .order_by(AdviserApplication.created_at.desc())).all()
    for a in rows:
        applications.settle(db, a)
    db.commit()
    return [applications.payload(a) for a in rows]


def _application(db: Session, application_id: str, p: Principal) -> AdviserApplication:
    a = db.get(AdviserApplication, application_id)
    if a is None or a.firm_id != p.firm_id:
        raise HTTPException(404, "Application not found.")
    return a


class Decision(BaseModel):
    note: str = Field(default="", max_length=500)


@router.post("/firm/adviser-applications/{application_id}/approve", tags=["Auth"], summary="Approve an adviser (admin)")
def approve_application(application_id: str, body: Decision, p: Principal = Depends(require_roles("admin")),
                        db: Session = Depends(get_db)):
    a = _application(db, application_id, p)
    applications.approve(db, a, p.actor, body.note)
    db.commit()
    return applications.payload(a)


@router.post("/firm/adviser-applications/{application_id}/reject", tags=["Auth"], summary="Turn down an adviser (admin)")
def reject_application(application_id: str, body: Decision, p: Principal = Depends(require_roles("admin")),
                       db: Session = Depends(get_db)):
    a = _application(db, application_id, p)
    if len(body.note.strip()) < 3:
        raise HTTPException(422, "Say why, so the applicant can be told.")
    applications.reject(db, a, p.actor, body.note)
    db.commit()
    return applications.payload(a)
