"""Step-by-step e-KYC, as the client sees it.

    details  ->  Aadhaar OTP  ->  DigiLocker  ->  PAN card upload  ->  CKYC  ->  video IPV  ->  review

Each step adds checks. Code decides every check; a failed or unclear check sends the file
to a person instead of rejecting it. Only the last four Aadhaar digits are kept, the PAN is
encrypted, and uploaded images and camera frames are hashed and discarded.
"""
import hashlib
import json
import re
import secrets
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import ledger, notify
from ..config import get_settings
from ..integrations import identity, ocr, vision
from ..models import Client, KycRecord, KycSession, utcnow
from ..security import decrypt_field, encrypt_field, keyed_hash, mask_pan
from . import memory
from .base import run_agent
from .ekyc import NAME_MATCH_THRESHOLD, check_pan_format, name_similarity

STEPS = ["otp", "digilocker", "document", "ckyc", "photo", "ipv", "review"]
STEP_LABELS = {"details": "Your details", "otp": "Aadhaar OTP", "digilocker": "DigiLocker", "document": "ID cards",
               "ckyc": "CKYC registry", "photo": "Your photo", "ipv": "Video verification", "review": "Review"}
OTP_TTL = timedelta(minutes=10)
RESEND_AFTER = timedelta(seconds=30)
MAX_RESENDS = 3
OTP_ATTEMPTS = 5
MAX_DOCUMENT_ATTEMPTS = 3
MIN_IMAGE_SIDE = 300

_D = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
      [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
      [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
      [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]]
_P = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
      [8, 9, 1, 6, 0, 4, 3, 5, 2, 7], [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
      [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8]]


class KycError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


def aadhaar_valid(number: str) -> bool:
    """Twelve digits, not starting with 0 or 1, with a correct Verhoeff check digit."""
    if not re.fullmatch(r"[2-9]\d{11}", number):
        return False
    c = 0
    for i, digit in enumerate(reversed(number)):
        c = _D[c][_P[i % 8][int(digit)]]
    return c == 0


# Checks that run on this server's own face models, with nothing to license. Demo mode never waves these through:
# a person really has to be in front of the camera, and it has to be the person in the photo they uploaded.
FACE_CHECKS = {"photo_face", "video_ipv", "ipv_face_present", "ipv_face_match", "ipv_card_match", "ipv_liveness"}


def _check(session: KycSession, key: str, passed: bool | None, detail: str, step: str, source: str = "code") -> None:
    if session.data.get("demo") and passed is not True and key not in FACE_CHECKS:
        # Demo mode: no check may stop a sign-up, so one that did not pass is accepted and labelled.
        passed, source, detail = True, "demo", f"Demo mode, not really checked: {detail}"
    session.checks = {**session.checks, key: {"pass": passed, "detail": detail, "step": step, "source": source}}


def _audit(db: Session, session: KycSession, actor: str, action: str, **payload) -> None:
    ledger.append(db, session.firm_id, actor, action, agent="ekyc", subject=session.client_id, payload=payload)


def _require(session: KycSession, step: str) -> None:
    if session.status != "in_progress":
        raise KycError(409, "This verification is closed. Start again.")
    if session.step != step:
        raise KycError(409, f"Finish the {STEP_LABELS[session.step]} step first.")


def _advance(session: KycSession) -> None:
    session.step = STEPS[STEPS.index(session.step) + 1]
    if session.step == "ipv":
        session.data = {**session.data, "ipv_code": f"{secrets.randbelow(10_000):04d}"}


def current(db: Session, client: Client) -> KycSession | None:
    return db.scalar(select(KycSession).where(KycSession.client_id == client.id)
                     .order_by(KycSession.created_at.desc()).limit(1))


def enable_demo(db: Session, client: Client, actor: str, gender: str = "", address: str = "") -> None:
    """Move an account that is still being verified into demo mode, and let it start the checks again."""
    client.demo = True
    client.gender = client.gender or gender
    client.address = client.address or address
    # Anything unfinished or waiting for a person is set aside, so the wizard opens at the first step.
    for old in db.scalars(select(KycSession).where(KycSession.client_id == client.id,
                                                   KycSession.status.in_(("in_progress", "submitted", "failed")))).all():
        old.status = "abandoned"
    ledger.append(db, client.firm_id, actor, "kyc.demo_enabled", agent="ekyc", subject=client.id)


# --- 1. Details, then UIDAI sends an OTP ------------------------------------------------

def _send_otp(db: Session, session: KycSession) -> dict | None:
    otp = f"{secrets.randbelow(1_000_000):06d}"
    now = utcnow()
    session.otp_hash = keyed_hash(f"{session.id}:{otp}")
    session.otp_expires_at = now + OTP_TTL
    session.otp_sent_at = now
    session.otp_attempts_left = OTP_ATTEMPTS
    # Only a keyed hash of the code is kept. The code itself goes out once, in this response, and is never stored:
    # not in the session, the outbox or a log. After a refresh the person asks for a new code.
    session.data = {k: v for k, v in session.data.items() if k != "demo_otp"}
    text = f"{otp} is your Aadhaar OTP for e-KYC with Advisly. Valid for 10 minutes. Do not share it."
    delivery = notify.record_sms(db, session.data["mobile_masked"], text, stored=text.replace(otp, "XXXXXX"))
    if session.data.get("demo"):  # shown on screen, so the demo never depends on message delivery
        delivery = {**(delivery or {}), "demo_otp": otp}
    return delivery


def start(db: Session, client: Client, actor: str, *, name: str, date_of_birth: str, pan: str, aadhaar: str,
          consent: bool) -> tuple[KycSession, dict | None]:
    if not consent:
        raise KycError(422, "Aadhaar e-KYC needs your consent.")
    name = " ".join(name.split())
    pan = pan.strip().upper()
    aadhaar = re.sub(r"\D", "", aadhaar)
    if not re.fullmatch(r"[A-Za-z][A-Za-z .']{1,118}", name):
        raise KycError(422, "Enter your name as printed on your PAN card, using letters only.")
    try:
        dob = date.fromisoformat(date_of_birth)
    except ValueError as exc:
        raise KycError(422, "Enter a valid date of birth.") from exc
    today = date.today()
    age = today.year - dob.year - ((today.month, today.day) < (dob.month, dob.day))
    if age < 18:
        raise KycError(422, "Online e-KYC is for adults. A guardian must onboard a minor with the adviser.")
    if age > 120:
        raise KycError(422, "Enter a valid date of birth.")
    if not check_pan_format(pan, client.category):
        kind = "the fourth letter must be H for a HUF" if client.category == "huf" else "the fourth letter must be P for a person"
        raise KycError(422, f"That PAN is not valid: 10 characters like ABCPE1234F, and {kind}.")
    if not aadhaar_valid(aadhaar):
        raise KycError(422, "That Aadhaar number is not valid. Check all 12 digits.")
    taken = db.scalar(select(Client.id).where(Client.firm_id == client.firm_id, Client.pan_hash == keyed_hash(pan),
                                              Client.id != client.id))
    if taken:
        raise KycError(409, "This PAN is already registered with another client. Contact your adviser.")

    # Demo mode: the providers hold exactly what the person typed, whatever numbers they used.
    demo = client.demo and get_settings().demo_signup
    made = None
    if demo or (get_settings().sandbox_any_identity and not any(t.aadhaar == aadhaar for t in identity.TEST_IDENTITIES)):
        made = identity.made_up(name=name, date_of_birth=dob.isoformat(), pan=pan, aadhaar=aadhaar, mobile=client.mobile or "",
                                gender=client.gender, address=client.address)
    uidai = identity.aadhaar_send_otp("" if demo else aadhaar, made)
    if not uidai["found"]:
        raise KycError(422, "UIDAI has no record of that Aadhaar number. This sandbox knows only its test identities.")

    for old in db.scalars(select(KycSession).where(KycSession.client_id == client.id,
                                                   KycSession.status == "in_progress")).all():
        old.status = "abandoned"
    session = KycSession(firm_id=client.firm_id, client_id=client.id, step="otp", data={
        "name": name, "date_of_birth": dob.isoformat(), "pan_encrypted": encrypt_field(pan), "pan_masked": mask_pan(pan),
        "aadhaar_last4": aadhaar[-4:], "txn": uidai["txn"], "mobile_masked": uidai["mobile_masked"],
        "consent_at": utcnow().isoformat(timespec="seconds"),
        **({"made_up": identity.to_dict(made)} if made else {}),
        **({"demo": True} if demo else {}),
    })
    db.add(session)
    db.flush()
    _check(session, "pan_format", True, "PAN structure and holder type are valid", "details")
    _check(session, "aadhaar_checksum", True, "Aadhaar number passes the Verhoeff check", "details")
    _check(session, "no_duplicate", True, "PAN is not held by another client", "details")
    if made:
        _check(session, "sandbox_made_up", True, "Made-up details: the sandbox UIDAI and DigiLocker accept them as on file",
               "details", identity.SOURCE)
    delivery = _send_otp(db, session)
    _audit(db, session, actor, "kyc.started", pan=mask_pan(pan), aadhaar_last4=aadhaar[-4:], consent=True)
    return session, delivery


def resend_otp(db: Session, session: KycSession, actor: str) -> dict | None:
    _require(session, "otp")
    if session.otp_resends >= MAX_RESENDS:
        raise KycError(429, "No more resends. Start again to get a new OTP.")
    if session.otp_sent_at and utcnow() - session.otp_sent_at < RESEND_AFTER:
        raise KycError(429, "Wait 30 seconds before asking for another OTP.")
    session.otp_resends += 1
    delivery = _send_otp(db, session)
    _audit(db, session, actor, "kyc.otp_resent")
    return delivery


def verify_otp(db: Session, session: KycSession, actor: str, otp: str) -> None:
    _require(session, "otp")
    if session.otp_expires_at is None or utcnow() > session.otp_expires_at:
        raise KycError(410, "That OTP has expired. Ask for a new one.")
    if not secrets.compare_digest(keyed_hash(f"{session.id}:{otp.strip()}"), session.otp_hash):
        session.otp_attempts_left -= 1
        if session.otp_attempts_left <= 0:
            session.status = "failed"
            _audit(db, session, actor, "kyc.otp_locked")
            raise KycError(423, "Too many wrong OTPs. Start the verification again.")
        raise KycError(422, f"That OTP is not right. {session.otp_attempts_left} tries left.")
    session.otp_hash = ""
    demo = session.data.get("demo")
    record = identity.aadhaar_ekyc("" if demo else session.data["txn"], identity.from_dict(session.data.get("made_up")))
    entered = session.data
    similarity = name_similarity(entered["name"], record["name"])
    address = record["address"]
    session.data = {**session.data, "uidai": {"name": record["name"], "date_of_birth": record["date_of_birth"],
                                              "gender": record["gender"],
                                              "address": address if demo else ", ".join(address.split(", ")[-2:])}}
    _check(session, "aadhaar_otp", True, f"OTP confirmed on the mobile linked to Aadhaar ({entered['mobile_masked']})",
           "otp", record["source"])
    _check(session, "aadhaar_name", similarity >= NAME_MATCH_THRESHOLD,
           f"Name matches the Aadhaar record ({similarity:.0%})", "otp", record["source"])
    _check(session, "aadhaar_dob", record["date_of_birth"] == entered["date_of_birth"],
           "Date of birth matches the Aadhaar record", "otp", record["source"])
    _advance(session)
    _audit(db, session, actor, "kyc.aadhaar_verified", name_match=round(similarity, 3))


# --- 3. DigiLocker ------------------------------------------------------------------------

def digilocker(db: Session, session: KycSession, actor: str, allow: bool) -> None:
    _require(session, "digilocker")
    if not allow:
        _check(session, "digilocker", None, "Client declined DigiLocker, so a person must check the PAN record",
               "digilocker")
        _advance(session)
        _audit(db, session, actor, "kyc.digilocker_declined")
        return
    pan = decrypt_field(session.data["pan_encrypted"])
    demo = session.data.get("demo")
    fetched = identity.digilocker_fetch("" if demo else session.data["txn"], "" if demo else pan,
                                        identity.from_dict(session.data.get("made_up")))
    doc = next((d for d in fetched["documents"] if d["type"] == "PAN Verification Record"), None)
    if doc is None:
        _check(session, "digilocker_pan", False, "No PAN record in DigiLocker", "digilocker", fetched["source"])
    else:
        similarity = name_similarity(session.data["name"], doc["name"])
        _check(session, "digilocker_pan", doc["pan"] == pan, "PAN matches the Income Tax Department record",
               "digilocker", fetched["source"])
        _check(session, "digilocker_name", similarity >= NAME_MATCH_THRESHOLD,
               f"Name matches the PAN record ({similarity:.0%})", "digilocker", fetched["source"])
        _check(session, "digilocker_dob", doc["date_of_birth"] == session.data["date_of_birth"],
               "Date of birth matches the PAN record", "digilocker", fetched["source"])
        session.data = {**session.data, "digilocker": [{"type": d["type"], "issuer": d["issuer"], "status": d["status"],
                                                        "name": d["name"], "pan_masked": mask_pan(d["pan"])}
                                                       for d in fetched["documents"]]}
    _advance(session)
    _audit(db, session, actor, "kyc.digilocker_fetched", documents=len(fetched["documents"]))


# --- 4. ID card images ----------------------------------------------------------------------

DOC_KINDS = ("pan", "aadhaar")
DOC_LABELS = {"pan": "PAN card", "aadhaar": "Aadhaar card"}


def _tries_left(n: int) -> str:
    left = MAX_DOCUMENT_ATTEMPTS - n
    return f"{left} {'try' if left == 1 else 'tries'} left"


def document(db: Session, session: KycSession, actor: str, image: bytes, media_type: str, kind: str = "pan") -> None:
    """Read one card by OCR and look for the holder's photo. The step ends once both cards are read."""
    _require(session, "document")
    if kind not in DOC_KINDS:
        raise KycError(422, "Upload a PAN card or an Aadhaar card.")
    done = list(session.data.get("documents_done", []))
    if kind in done:
        raise KycError(409, f"Your {DOC_LABELS[kind]} is already read.")
    demo = session.data.get("demo")
    size = ocr.image_size(image)
    if size is None:
        raise KycError(415, "That file is not a readable JPEG, PNG or WebP image.")
    if size != (0, 0) and min(size) < MIN_IMAGE_SIDE and not demo:
        raise KycError(422, f"That image is too small ({size[0]}x{size[1]}). Upload a sharper photo.")
    digest = hashlib.sha256(image).hexdigest()
    attempts = {**session.data.get("attempts", {})}
    attempts[kind] = attempts.get(kind, 0) + 1
    session.document_attempts += 1
    session.data = {**session.data, "attempts": attempts}
    suffix = {"image/png": ".png", "image/webp": ".webp"}.get(media_type, ".jpg")
    text = ocr.read_text(image, suffix)
    data = session.data
    if text is None:
        _check(session, f"{kind}_read", None,
               f"OCR is not available on this server, so a person must compare the {DOC_LABELS[kind]}", "document", "ocr")
    elif kind == "pan":
        entered = decrypt_field(data["pan_encrypted"])
        found_pan = ocr.find_pan(text, entered)
        if found_pan != entered:
            # The block reading sometimes skips or garbles the number line; a scattered-text reading of the same image
            # often gets it. Keep whichever reading found the entered PAN, else the first that found any PAN.
            second = ocr.find_pan(ocr.read_text(image, suffix, psm=11) or "", entered)
            found_pan = second if second == entered or not found_pan else found_pan
        if not found_pan and attempts[kind] < MAX_DOCUMENT_ATTEMPTS and not demo:
            raise KycError(422, "We could not find a PAN on that image. Upload a clear, flat photo of the front of "
                                f"the card. {_tries_left(attempts[kind])}.")
        dates = ocr.find_dates(text)
        _check(session, "document_pan", found_pan == decrypt_field(data["pan_encrypted"]),
               "PAN on the card matches" if found_pan else "No PAN could be read from the card", "document", "ocr")
        _check(session, "document_name", ocr.name_on_document(data["name"], text),
               "Name on the PAN card matches", "document", "ocr")
        _check(session, "document_dob", data["date_of_birth"] in dates,
               "Date of birth on the PAN card matches", "document", "ocr")
        session.data = {**session.data, "document": {"pan_masked": mask_pan(found_pan), "dates": dates}}
    else:
        last4, full_visible = ocr.find_aadhaar(text)
        if not last4 and attempts[kind] < MAX_DOCUMENT_ATTEMPTS and not demo:
            raise KycError(422, "We could not find an Aadhaar number on that image. Upload a clear photo of the front "
                                f"of the card; a masked Aadhaar is fine. {_tries_left(attempts[kind])}.")
        _check(session, "aadhaar_card_number", last4 == data["aadhaar_last4"],
               "Aadhaar number on the card matches" if last4 else "No Aadhaar number could be read from the card",
               "document", "ocr")
        _check(session, "aadhaar_card_name", ocr.name_on_document(data["name"], text),
               "Name on the Aadhaar card matches", "document", "ocr")
        _check(session, "aadhaar_card_dob", data["date_of_birth"] in ocr.find_dates(text),
               "Date of birth on the Aadhaar card matches", "document", "ocr")
        session.data = {**session.data, "aadhaar_card": {"last4": last4, "full_number_visible": full_visible}}

    photos = {**session.data.get("card_photos", {})}
    if vision.available() and not demo:
        face = vision.feature(image)
        photos[kind] = face is not None
        if face is not None and "card_face" not in session.data:
            # Kept encrypted only until the video check, then deleted.
            session.data = {**session.data, "card_face": encrypt_field(json.dumps(face)), "card_face_from": kind}
    hashes = {**session.data.get("document_hashes", {}), kind: digest}
    done.append(kind)
    session.data = {**session.data, "card_photos": photos, "document_hashes": hashes, "documents_done": done,
                    "document_sha256": hashes.get("pan", digest)}
    if all(k in done for k in DOC_KINDS):
        _advance(session)
    _audit(db, session, actor, "kyc.document_read", kind=kind, sha256=digest, ocr=text is not None,
           photo_found=photos.get(kind))


# --- 5. CKYC --------------------------------------------------------------------------------

def ckyc(db: Session, session: KycSession, actor: str) -> None:
    _require(session, "ckyc")
    found = identity.ckyc_search(decrypt_field(session.data["pan_encrypted"]))
    if found["found"]:
        _check(session, "ckyc", True, f"CKYC record found (KIN {found['kin_masked']})", "ckyc", found["source"])
        session.data = {**session.data, "ckyc": {"found": True, "kin_masked": found["kin_masked"]}}
    else:
        _check(session, "ckyc", True, "No CKYC record yet. A new record will be uploaded once verified",
               "ckyc", found["source"])
        session.data = {**session.data, "ckyc": {"found": False, "kin_masked": ""}}
    _advance(session)
    _audit(db, session, actor, "kyc.ckyc_searched", found=found["found"])


# --- 6. A photo of the person ------------------------------------------------------------------

def photo(db: Session, session: KycSession, actor: str, image: bytes) -> None:
    """A recent photo of the person's face, which the video check compares with the live camera.

    Separate from the ID cards: in the sandbox the cards are specimens, while this photo must be a real face, in
    demo mode too. Only the face's feature numbers are kept, encrypted, until the video check; the image is not
    kept. With real UIDAI access the Aadhaar photo would also serve as the reference; here the person's own photo
    does, which proves the camera shows the same person as the photo, not who that person is."""
    _require(session, "photo")
    size = ocr.image_size(image)
    if size is None:
        raise KycError(415, "That file is not a readable JPEG, PNG or WebP image.")
    if size != (0, 0) and min(size) < MIN_IMAGE_SIDE:
        raise KycError(422, f"That photo is too small ({size[0]}x{size[1]}). Upload a sharper photo.")
    found = False
    if vision.available():  # without the face models, the video check is the simulated provider's, as before
        faces = [f for f in vision.detect(image) if f["share"] >= vision.MIN_FACE_SHARE]
        if not faces:
            raise KycError(422, "We could not find a face in that photo. Upload a clear, recent photo of your face, "
                                "looking at the camera in good light.")
        if len(faces) > 1:
            raise KycError(422, "More than one face is in that photo. Upload a photo of only you.")
        face = vision.feature(image)
        if face is None:
            raise KycError(422, "We could not read the face in that photo. Try a sharper, front-facing photo.")
        session.data = {**session.data, "self_face": encrypt_field(json.dumps(face))}
        _check(session, "photo_face", True, f"One face clearly visible in your photo ({faces[0]['score']:.0%} confidence)",
               "photo", "vision")
        found = True
    digest = hashlib.sha256(image).hexdigest()
    session.data = {**session.data, "own_photo": {"face_found": found, "sha256": digest}}
    _advance(session)
    _audit(db, session, actor, "kyc.photo_read", sha256=digest, face_found=found)


# --- 7. Video in-person verification ------------------------------------------------------

LIVENESS_ATTEMPTS = 3


def _failed_try(db: Session, session: KycSession, actor: str, counter: str, reason: str) -> bool:
    """Counts a failed try. Raises with the tries left while some remain; returns True once they are used up."""
    tries = session.data.get(counter, 0) + 1
    session.data = {**session.data, counter: tries}
    if tries < LIVENESS_ATTEMPTS:
        _audit(db, session, actor, f"kyc.{counter.removesuffix('_attempts')}_retry", reason=reason, attempt=tries)
        db.flush()
        raise KycError(422, f"{reason} ({LIVENESS_ATTEMPTS - tries} {'try' if LIVENESS_ATTEMPTS - tries == 1 else 'tries'} left)")
    return True


def ipv(db: Session, session: KycSession, actor: str, client: Client, frames: list[bytes] | None) -> None:
    """Face presence, head-turn liveness and face match run on this server's OpenCV models, in demo mode too:
    someone has to be in front of the camera, turn their head, and be the person in the photo they uploaded.
    Only a server without the models falls back to the simulated provider. Location stays with the provider."""
    _require(session, "ipv")
    frames = frames or None
    if frames and len(frames) > vision.LIVENESS_MAX_FRAMES:
        raise KycError(422, f"Send at most {vision.LIVENESS_MAX_FRAMES} frames.")
    use_vision = vision.available()
    if use_vision and frames and len(frames) < vision.LIVENESS_MIN_FRAMES:
        raise KycError(422, "Use the head-turn check: look straight at the camera, then turn your head left and right.")
    live_check = None
    if use_vision and frames:
        # Nobody in view at all is not an attempt; it is a camera pointed at an empty room.
        if not any(f["share"] >= vision.MIN_FACE_SHARE for frame in frames for f in vision.detect(frame)):
            raise KycError(422, "We can't see anyone in front of the camera. Sit facing the camera, close enough that "
                                "your face fills about a third of the picture, in good light, and start the check again.")
        live_check = vision.liveness(frames)
        if not live_check["passed"]:
            _failed_try(db, session, actor, "liveness_attempts", live_check["reason"])
    frame = None
    if frames:
        frame = frames[live_check["frontal"]] if live_check and "frontal" in live_check else frames[len(frames) // 2]
    if frame is None:
        _check(session, "video_ipv", None, "No camera was used, so a person must hold a video call", "ipv")
        session.data = {**session.data, "ipv": {"camera": False}}
    else:
        size = ocr.image_size(frame)
        if size is None or len(frame) < 2_000:
            raise KycError(422, "The camera picture did not come through. Try again.")
        result = identity.video_ipv(client.id)
        method = "simulated"
        if use_vision:
            faces = [f for f in vision.detect(frame) if f["share"] >= vision.MIN_FACE_SHARE]
            if not faces:
                raise KycError(422, "We could not see your face. Face the camera in good light and try again.")
            if len(faces) > 1:
                raise KycError(422, "More than one face is in view. Make sure you are alone and try again.")
            live = vision.feature(frame)
            own, card = session.data.get("self_face"), session.data.get("card_face")
            own_score = vision.similarity(json.loads(decrypt_field(own)), live) if own and live else None
            if own_score is not None and own_score < vision.SAME_PERSON:
                _failed_try(db, session, actor, "match_attempts",
                            "The person on camera does not look like the photo you uploaded. Face the camera directly, "
                            "in good light, without glasses or a mask")
            _check(session, "ipv_face_present", True, f"One face clearly in view ({faces[0]['score']:.0%} confidence)",
                   "ipv", "vision")
            if own_score is not None:
                _check(session, "ipv_face_match", own_score >= vision.SAME_PERSON,
                       f"Face on camera matches the photo you uploaded (similarity {own_score:.2f}, needs {vision.SAME_PERSON})",
                       "ipv", "vision")
            if card:
                score = vision.similarity(json.loads(decrypt_field(card)), live) if live else 0.0
                where = DOC_LABELS[session.data.get("card_face_from", "pan")]
                _check(session, "ipv_card_match", score >= vision.SAME_PERSON,
                       f"Face matches the photo on the {where} (similarity {score:.2f}, needs {vision.SAME_PERSON})",
                       "ipv", "vision")
            if own_score is None and not card:
                _check(session, "ipv_face_match", None,
                       "There was no photo to compare with, so a person will compare the video check with your documents",
                       "ipv", "vision")
            method = "face_recognition"
        if method == "simulated":
            _check(session, "ipv_face_match", result["face_match"] >= 0.9,
                   f"Face matches the Aadhaar photo ({result['face_match']:.0%})", "ipv", result["source"])
        if live_check is not None:
            detail = (f"Head turned left and right across {live_check.get('frames', len(frames))} frames, same person throughout"
                      if live_check["passed"] else f"Liveness not shown after {LIVENESS_ATTEMPTS} tries: {live_check['reason']}")
            _check(session, "ipv_liveness", live_check["passed"], detail, "ipv", "vision")
        else:
            _check(session, "ipv_liveness", result["liveness"] >= 0.9, f"Liveness {result['liveness']:.0%}", "ipv",
                   result["source"])
        _check(session, "ipv_location", result["geo_in_india"], "Location is in India", "ipv", result["source"])
        session.data = {**session.data, "ipv": {"camera": True, "face_match": method,
                                                "liveness": "head_turn" if live_check is not None else "simulated",
                                                "frames_sha256": [hashlib.sha256(f).hexdigest() for f in frames]}}
    # The face references were only for this check.
    session.data = {k: v for k, v in session.data.items() if k not in ("card_face", "self_face")}
    _advance(session)
    _audit(db, session, actor, "kyc.ipv_done", camera=frame is not None)


# --- 8. Submit -----------------------------------------------------------------------------

def submit(db: Session, session: KycSession, actor: str, client: Client) -> KycRecord:
    _require(session, "review")
    _audit(db, session, actor, "kyc.submitted")
    with run_agent(db, client.firm_id, "ekyc", "client", client.id) as ctx:
        for key, check in session.checks.items():
            outcome = "pass" if check["pass"] else "needs a person" if check["pass"] is None else "fail"
            ctx.step(key, f"{check['detail']}: {outcome}")
        passed = all(c["pass"] is True for c in session.checks.values())
        status = "verified" if passed else "review"
        data = session.data
        pan = decrypt_field(data["pan_encrypted"])
        record = KycRecord(
            firm_id=client.firm_id, client_id=client.id, status=status, checks=session.checks,
            extraction={"name": data["name"], "date_of_birth": data["date_of_birth"], "pan_masked": data["pan_masked"],
                        "aadhaar_last4": data["aadhaar_last4"], "gender": data.get("uidai", {}).get("gender", ""),
                        "address": data.get("uidai", {}).get("address", ""), "method": "aadhaar_otp_digilocker",
                        "session_id": session.id, **({"demo": True} if data.get("demo") else {})},
            ckyc_number_masked=data.get("ckyc", {}).get("kin_masked", ""),
            document_sha256=data.get("document_sha256", ""),
            verified_at=utcnow() if passed else None,
        )
        db.add(record)
        client.pan_encrypted = encrypt_field(pan)
        client.pan_hash = keyed_hash(pan)
        client.pan_masked = mask_pan(pan)
        client.aadhaar_last4 = data["aadhaar_last4"]
        if passed:
            client.date_of_birth = date.fromisoformat(data["date_of_birth"])
        db.flush()
        session.status = "submitted"
        session.step = "submitted"
        session.record_id = record.id
        failed = [k for k, v in session.checks.items() if v["pass"] is not True]
        ctx.audit("kyc.decided", client.id, status=status, checks={k: v["pass"] for k, v in session.checks.items()})
        ctx.output = {"status": status, "needs_review": failed}
        memory.remember(db, client.id, f"Identity verification: {status}",
                        "All e-KYC checks passed." if passed else
                        "Needed a person for: " + "; ".join(session.checks[k]["detail"] for k in failed) + ".",
                        f"e-KYC submitted {utcnow().date()}")
        if not passed:
            ctx.status = "blocked"
    return record


def decide(db: Session, record: KycRecord, client: Client, reviewer_actor: str, reviewer_name: str,
           approve: bool, note: str) -> KycRecord:
    if record.status != "review":
        raise KycError(409, "Only files waiting for review can be decided.")
    record.checks = {**record.checks, "manual_review": {
        "pass": approve, "step": "review", "source": "person",
        "detail": f"{'Approved' if approve else 'Rejected'} by {reviewer_name}: {note}"}}
    record.status = "verified" if approve else "rejected"
    if approve:
        record.verified_at = utcnow()
        dob = record.extraction.get("date_of_birth")
        if dob:
            client.date_of_birth = date.fromisoformat(dob)
    ledger.append(db, record.firm_id, reviewer_actor, "kyc.reviewed", agent="ekyc", subject=client.id,
                  payload={"record": record.id, "approved": approve, "note": note})
    return record


def payload(session: KycSession | None) -> dict | None:
    if session is None:
        return None
    data = session.data
    return {
        "id": session.id, "step": session.step, "status": session.status, "steps": STEPS,
        "labels": STEP_LABELS,
        "checks": [{"key": k, **v} for k, v in session.checks.items()],
        "name": data.get("name"), "date_of_birth": data.get("date_of_birth"), "pan_masked": data.get("pan_masked"),
        "aadhaar_last4": data.get("aadhaar_last4"), "mobile_masked": data.get("mobile_masked"),
        "uidai": data.get("uidai"), "digilocker": data.get("digilocker"), "ckyc": data.get("ckyc"),
        "document": data.get("document"), "ipv_code": data.get("ipv_code") if session.step == "ipv" else None,
        "otp_attempts_left": session.otp_attempts_left, "otp_resends_left": MAX_RESENDS - session.otp_resends,
        "otp_expires_at": session.otp_expires_at.isoformat() + "Z" if session.otp_expires_at else None,
        "otp_resend_at": (session.otp_sent_at + RESEND_AFTER).isoformat() + "Z" if session.otp_sent_at else None,
        "document_attempts_left": {k: MAX_DOCUMENT_ATTEMPTS - data.get("attempts", {}).get(k, 0) for k in DOC_KINDS},
        "documents_done": data.get("documents_done", []), "card_photos": data.get("card_photos", {}),
        "own_photo": bool(data.get("own_photo")),
        "aadhaar_card": data.get("aadhaar_card"), "face_recognition": vision.available(),
        "record_id": session.record_id, "ocr_available": ocr.available(),
        "demo": bool(data.get("demo")), "demo_otp": None,  # filled in only on the response that sent the code
    }
