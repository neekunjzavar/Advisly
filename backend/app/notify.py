"""Outgoing email and SMS.

Email goes out through Brevo's HTTPS API when BREVO_API_KEY is set, else over SMTP when SMTP_HOST is set. The
HTTPS route matters on hosts that block outgoing SMTP ports, as Render's free tier does. Every message is also
kept in the outbox table.

With no email service configured, outside production and with SANDBOX_DELIVERY on, callers may show the message on
screen, so a laptop install can still complete reset and invitation flows. Production never does this: a reset link
shown on screen would let anyone who types an address take over that account.
"""
import html
import logging
import smtplib
from email.message import EmailMessage
from email.utils import formataddr, parseaddr

import httpx
from sqlalchemy.orm import Session

from .config import get_settings
from .models import OutboxMessage

log = logging.getLogger(__name__)


def _sender() -> tuple[str, str]:
    s = get_settings()
    name, address = parseaddr(s.mail_from or s.smtp_from)
    return name or "Advisly", address


def _reply_to() -> str:
    s = get_settings()
    return parseaddr(s.mail_reply_to)[1] if s.mail_reply_to else _sender()[1]


def render_html(paragraphs: list[str], button: tuple[str, str] | None = None, footer: str = "") -> str:
    """A plain, branded email body that reads well in Gmail, Outlook and phone mail apps. Text is escaped."""
    body = "".join(f'<p style="margin:0 0 16px;font-size:15px;line-height:1.55;color:#1f2a3d">{html.escape(p)}</p>'
                   for p in paragraphs)
    if button:
        label, url = button
        body += (f'<p style="margin:24px 0"><a href="{html.escape(url, quote=True)}" style="display:inline-block;'
                 f'background:#1d4ed8;color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:12px 22px;'
                 f'border-radius:8px">{html.escape(label)}</a></p>'
                 f'<p style="margin:0 0 16px;font-size:13px;line-height:1.5;color:#5b6678">If the button does not work, '
                 f'copy this link into your browser:<br><span style="word-break:break-all">{html.escape(url)}</span></p>')
    if footer:
        body += f'<p style="margin:24px 0 0;font-size:12px;line-height:1.5;color:#7b8494">{html.escape(footer)}</p>'
    return ('<!doctype html><html><body style="margin:0;padding:0;background:#f3f5f9">'
            '<div style="max-width:520px;margin:0 auto;padding:32px 20px;font-family:Segoe UI,Helvetica,Arial,sans-serif">'
            '<div style="font-size:18px;font-weight:700;color:#0b1b36;margin-bottom:20px">Advisly</div>'
            f'<div style="background:#ffffff;border-radius:12px;padding:28px 24px;border:1px solid #e3e7ef">{body}</div>'
            '</div></body></html>')


def _brevo_send(to: str, subject: str, text: str, html_body: str | None) -> bool:
    s = get_settings()
    name, address = _sender()
    payload: dict = {"sender": {"name": name, "email": address}, "to": [{"email": to}], "subject": subject,
                     "textContent": text, "replyTo": {"email": _reply_to()}}
    if html_body:
        payload["htmlContent"] = html_body
    try:
        r = httpx.post(s.brevo_api_url, json=payload, timeout=15,
                       headers={"api-key": s.brevo_api_key, "accept": "application/json"})
    except httpx.HTTPError as exc:
        log.error("Brevo delivery failed: %s", type(exc).__name__)
        return False
    if r.status_code >= 300:
        # Brevo's error body names the problem (unverified sender, bad key) and never echoes the key.
        log.error("Brevo refused the email (HTTP %s): %s", r.status_code, r.text[:300])
        return False
    return True


def _smtp_send(to: str, subject: str, text: str, html_body: str | None) -> bool:
    s = get_settings()
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = formataddr(_sender()), to, subject
    msg["Reply-To"] = _reply_to()
    msg.set_content(text)
    if html_body:
        msg.add_alternative(html_body, subtype="html")
    try:
        with smtplib.SMTP(s.smtp_host, s.smtp_port, timeout=15) as smtp:
            smtp.starttls()
            if s.smtp_user:
                smtp.login(s.smtp_user, s.smtp_password)
            smtp.send_message(msg)
        return True
    except (OSError, smtplib.SMTPException):
        log.exception("SMTP delivery failed")
        return False


def sandbox_allowed() -> bool:
    """Whether a message that could not be emailed may be shown on screen instead."""
    s = get_settings()
    return s.email_provider == "none" and s.sandbox_delivery and s.env != "production"


# Domains reserved for testing and documentation (RFC 2606, RFC 6761). Mail to them can never arrive, and every
# attempt counts as a bounce against the sender's reputation, so it is not sent. The seeded fictional firm uses .test.
RESERVED_DOMAINS = (".test", ".example", ".invalid", ".localhost", ".local", "example.com", "example.net", "example.org")


def deliverable(address: str) -> bool:
    domain = address.rsplit("@", 1)[-1].lower()
    return not any(domain == d.lstrip(".") or domain.endswith(d if d.startswith(".") else "." + d) for d in RESERVED_DOMAINS)


def send_email(db: Session, to: str, subject: str, body: str, html_body: str | None = None) -> dict | None:
    """Send, and return the message for on-screen display only when no email service is set up (never in production)."""
    provider = get_settings().email_provider
    if provider != "none" and not deliverable(to):
        log.info("Not emailing %s: a reserved test domain cannot receive mail", to.rsplit("@", 1)[-1])
        provider = "none (test address)"
    delivered = (provider == "brevo" and _brevo_send(to, subject, body, html_body)) or \
                (provider == "smtp" and _smtp_send(to, subject, body, html_body))
    # A message may hold a sign-in link, so once it has gone out its body is not kept.
    kept = body if provider == "none" else f"({'sent' if delivered else 'delivery failed'} through {provider}; body not kept)"
    db.add(OutboxMessage(channel="email", to=to, subject=subject, delivered=bool(delivered), body=kept))
    if delivered or not sandbox_allowed():
        return None
    return {"channel": "email", "to": to, "subject": subject, "body": body}


def record_sms(db: Session, to_masked: str, body: str, stored: str | None = None) -> dict | None:
    """SMS here only ever comes from simulated providers, so it is never really sent.

    stored is what the outbox keeps instead of body, for messages that carry a one-time code."""
    db.add(OutboxMessage(channel="sms", to=to_masked, body=body if stored is None else stored, delivered=False))
    if not get_settings().sandbox_delivery:
        return None
    return {"channel": "sms", "to": to_masked, "body": body}
