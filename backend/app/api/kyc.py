"""Step-by-step e-KYC endpoints, and the compliance review of files that need a person."""
import base64
import binascii

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import push
from ..agents import ekyc_flow
from ..agents.ekyc_flow import KycError
from ..config import get_settings
from ..db import get_db
from ..integrations import identity, ocr, specimens, vision
from ..models import Client, KycRecord, KycSession
from ..security import (
    Principal,
    decrypt_field,
    get_client_scoped,
    get_principal,
    require_roles,
)
from ..workflows import onboarding
from .core import kyc_payload

router = APIRouter()
MAX_UPLOAD_BYTES = 8 * 1024 * 1024
ALLOWED_IMAGES = {"image/jpeg", "image/png", "image/webp"}


def _person(client_id: str, db: Session, p: Principal) -> Client:
    if p.user is None:
        raise HTTPException(403, "e-KYC is completed by a signed-in person, not an API key.")
    return get_client_scoped(client_id, db, p)


def _latest_record(db: Session, client: Client) -> KycRecord | None:
    return db.scalar(select(KycRecord).where(KycRecord.client_id == client.id).order_by(KycRecord.created_at.desc()).limit(1))


def _open_session(db: Session, client: Client) -> KycSession:
    session = ekyc_flow.current(db, client)
    if session is None or session.status != "in_progress":
        raise HTTPException(409, "Start the verification first.")
    return session


def _state(db: Session, client: Client, delivery: dict | None = None) -> dict:
    out = {"session": ekyc_flow.payload(ekyc_flow.current(db, client)), "record": kyc_payload(_latest_record(db, client))}
    delivery = dict(delivery or {})
    if "demo_otp" in delivery and out["session"]:
        out["session"]["demo_otp"] = delivery.pop("demo_otp")
    if delivery:
        out["sandbox_message"] = delivery
    return out


def _run(db: Session, client: Client, step) -> dict:
    """Apply one step. Failed attempts are still saved, so OTP and upload limits hold."""
    try:
        delivery = step()
    except KycError as exc:
        db.commit()
        raise HTTPException(exc.status, exc.message) from exc
    db.commit()
    return _state(db, client, delivery)


async def _read_image(file: UploadFile) -> bytes:
    if file.content_type not in ALLOWED_IMAGES:
        raise HTTPException(415, "Upload a JPEG, PNG or WebP image.")
    data = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "That image is larger than 8 MB.")
    return data


@router.get("/clients/{client_id}/kyc/session/specimen/{kind}", tags=["e-KYC"],
            summary="Sandbox: a specimen PAN or Aadhaar card for the details being verified, to upload as a photo")
def specimen(client_id: str, kind: str, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    if kind not in ("pan", "aadhaar"):
        raise HTTPException(404, "Ask for the pan or aadhaar card.")
    client = _person(client_id, db, p)
    session = _open_session(db, client)
    data = session.data
    image = specimens.png(name=data["name"], date_of_birth=data["date_of_birth"], pan=decrypt_field(data["pan_encrypted"]),
                          aadhaar_last4=data["aadhaar_last4"],
                          # UIDAI's record once the OTP is confirmed; before that, what the person gave at sign-up.
                          gender=(data.get("uidai") or {}).get("gender") or client.gender or "", kind=kind)
    return Response(content=image, media_type="image/png", headers={"Cache-Control": "no-store"})


@router.get("/kyc/sandbox", tags=["e-KYC"], summary="Test identities for the simulated UIDAI, DigiLocker and CKYC")
def sandbox_info(_: Principal = Depends(get_principal)):
    return {"identities": identity.public_test_identities(), "ocr_available": ocr.available(),
            "face_recognition": vision.available(),
            "any_identity": get_settings().sandbox_any_identity,
            "note": "UIDAI, DigiLocker, CKYC and video IPV are simulated. Never enter a real Aadhaar or PAN here."}


@router.get("/clients/{client_id}/kyc/session", tags=["e-KYC"], summary="Where this client is in e-KYC")
def get_session(client_id: str, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    return _state(db, get_client_scoped(client_id, db, p))


class StartKyc(BaseModel):
    name: str = Field(min_length=2, max_length=120, description="As printed on the PAN card")
    date_of_birth: str = Field(description="YYYY-MM-DD")
    pan: str = Field(min_length=10, max_length=10)
    aadhaar: str = Field(min_length=12, max_length=14, description="Twelve digits. Only the last four are kept")
    consent: bool = Field(description="Consent to Aadhaar-based e-KYC")


@router.post("/clients/{client_id}/kyc/session", tags=["e-KYC"], status_code=201,
             summary="Step 1: submit details. UIDAI sends an OTP to the Aadhaar-linked mobile")
def start_session(client_id: str, body: StartKyc, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    client = _person(client_id, db, p)
    onboarding.require_step(db, client.id, "kyc")
    latest = _latest_record(db, client)
    demo = client.demo and get_settings().demo_signup
    if latest is not None and latest.status == "review" and not demo:
        raise HTTPException(409, "Your file is with our compliance team. We will be in touch.")

    def step():
        _, delivery = ekyc_flow.start(db, client, p.actor, name=body.name, date_of_birth=body.date_of_birth,
                                      pan=body.pan, aadhaar=body.aadhaar, consent=body.consent)
        return delivery
    return _run(db, client, step)


class EnableDemo(BaseModel):
    gender: str = Field(default="", pattern="^(F|M|O)?$")
    address: str = Field(default="", max_length=300)


@router.post("/clients/{client_id}/kyc/demo", tags=["e-KYC"],
             summary="Demo mode: move an account still at identity verification into demo mode and start again")
def enable_demo(client_id: str, body: EnableDemo, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    if not get_settings().demo_signup:
        raise HTTPException(403, "Demo mode is switched off on this server.")
    client = _person(client_id, db, p)
    onboarding.require_step(db, client.id, "kyc")
    ekyc_flow.enable_demo(db, client, p.actor, body.gender, " ".join(body.address.split()))
    db.commit()
    return _state(db, client)


class Otp(BaseModel):
    otp: str = Field(pattern=r"^\d{6}$")


@router.post("/clients/{client_id}/kyc/session/otp", tags=["e-KYC"], summary="Step 2: confirm the Aadhaar OTP")
def verify_otp(client_id: str, body: Otp, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    client = _person(client_id, db, p)
    session = _open_session(db, client)
    return _run(db, client, lambda: ekyc_flow.verify_otp(db, session, p.actor, body.otp))


@router.post("/clients/{client_id}/kyc/session/otp/resend", tags=["e-KYC"], summary="Send the Aadhaar OTP again")
def resend_otp(client_id: str, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    client = _person(client_id, db, p)
    session = _open_session(db, client)
    return _run(db, client, lambda: ekyc_flow.resend_otp(db, session, p.actor))


class Consent(BaseModel):
    allow: bool


@router.post("/clients/{client_id}/kyc/session/digilocker", tags=["e-KYC"],
             summary="Step 3: allow DigiLocker to share the PAN record")
def digilocker(client_id: str, body: Consent, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    client = _person(client_id, db, p)
    session = _open_session(db, client)
    return _run(db, client, lambda: ekyc_flow.digilocker(db, session, p.actor, body.allow))


@router.post("/clients/{client_id}/kyc/session/document", tags=["e-KYC"],
             summary="Step 4: upload the PAN card, then the Aadhaar card. Read by OCR and face detection, then discarded")
async def document(client_id: str, file: UploadFile = File(...), kind: str = Form(default="pan", pattern="^(pan|aadhaar)$"),
                   p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    client = _person(client_id, db, p)
    session = _open_session(db, client)
    image = await _read_image(file)
    return _run(db, client, lambda: ekyc_flow.document(db, session, p.actor, image, file.content_type, kind))


class EncodedImage(BaseModel):
    content_type: str = Field(pattern="^image/(jpeg|png|webp)$")
    data: str = Field(max_length=12_000_000, description="The image, base64-encoded")


def _decode(image: EncodedImage) -> bytes:
    try:
        raw = base64.b64decode(image.data, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(422, "That image did not come through. Try again.") from exc
    if len(raw) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "That image is larger than 8 MB.")
    return raw


class EncodedDocument(EncodedImage):
    kind: str = Field(pattern="^(pan|aadhaar)$")


@router.post("/clients/{client_id}/kyc/session/document/encoded", tags=["e-KYC"],
             summary="Step 4, for mobile apps: the same as the document upload, with the image sent as base64 JSON")
def document_encoded(client_id: str, body: EncodedDocument, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    client = _person(client_id, db, p)
    session = _open_session(db, client)
    image = _decode(body)
    return _run(db, client, lambda: ekyc_flow.document(db, session, p.actor, image, body.content_type, body.kind))


@router.post("/clients/{client_id}/kyc/session/photo", tags=["e-KYC"],
             summary="Step 6: a recent photo of the person's face, compared with the camera in the video check")
async def photo(client_id: str, file: UploadFile = File(...), p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    client = _person(client_id, db, p)
    session = _open_session(db, client)
    image = await _read_image(file)
    return _run(db, client, lambda: ekyc_flow.photo(db, session, p.actor, image))


@router.post("/clients/{client_id}/kyc/session/photo/encoded", tags=["e-KYC"],
             summary="Step 6, for mobile apps: the same as the photo upload, with the image sent as base64 JSON")
def photo_encoded(client_id: str, body: EncodedImage, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    client = _person(client_id, db, p)
    session = _open_session(db, client)
    image = _decode(body)
    return _run(db, client, lambda: ekyc_flow.photo(db, session, p.actor, image))


class EncodedIpv(BaseModel):
    camera: bool = True
    frames: list[EncodedImage] = Field(default_factory=list, max_length=12)


@router.post("/clients/{client_id}/kyc/session/ipv/encoded", tags=["e-KYC"],
             summary="Step 7, for mobile apps: the video check with frames sent as base64 JSON, or none to ask for a video call")
def ipv_encoded(client_id: str, body: EncodedIpv, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    client = _person(client_id, db, p)
    session = _open_session(db, client)
    images = [_decode(f) for f in body.frames] if body.camera else []
    return _run(db, client, lambda: ekyc_flow.ipv(db, session, p.actor, client, images or None))


@router.post("/clients/{client_id}/kyc/session/ckyc", tags=["e-KYC"], summary="Step 5: search the CKYC registry")
def ckyc(client_id: str, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    client = _person(client_id, db, p)
    session = _open_session(db, client)
    return _run(db, client, lambda: ekyc_flow.ckyc(db, session, p.actor))


@router.post("/clients/{client_id}/kyc/session/ipv", tags=["e-KYC"],
             summary="Step 7: video in-person verification. Send a head-turn burst of frames (4 to 12) for face "
                     "match and liveness, a single frame, or none to ask for a video call")
async def ipv(client_id: str, file: UploadFile | None = File(default=None),
              frames: list[UploadFile] | None = File(default=None), camera: bool = Form(default=True),
              p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    client = _person(client_id, db, p)
    session = _open_session(db, client)
    images: list[bytes] = []
    if camera:
        for upload in [*(frames or []), *([file] if file is not None else [])]:
            images.append(await _read_image(upload))
    return _run(db, client, lambda: ekyc_flow.ipv(db, session, p.actor, client, images or None))


@router.post("/clients/{client_id}/kyc/session/submit", tags=["e-KYC"],
             summary="Step 8: submit. Verified files move onboarding on; others go to compliance")
def submit(client_id: str, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    client = _person(client_id, db, p)
    session = _open_session(db, client)
    run = onboarding.require_step(db, client.id, "kyc")

    def step():
        record = ekyc_flow.submit(db, session, p.actor, client)
        if record.status == "verified":
            onboarding.complete_step(db, run, "kyc", "All e-KYC checks passed")
    return _run(db, client, step)


class Decision(BaseModel):
    approve: bool
    note: str = Field(min_length=3, max_length=500)


@router.post("/clients/{client_id}/kyc/records/{record_id}/decision", tags=["e-KYC"],
             summary="Compliance approves or rejects a file that needed a person")
def decide(client_id: str, record_id: str, body: Decision, p: Principal = Depends(require_roles("compliance", "admin")),
           db: Session = Depends(get_db)):
    client = get_client_scoped(client_id, db, p)
    record = db.get(KycRecord, record_id)
    if record is None or record.client_id != client.id:
        raise HTTPException(404, "KYC record not found.")
    try:
        ekyc_flow.decide(db, record, client, p.actor, p.user.name, body.approve, body.note)
    except KycError as exc:
        raise HTTPException(exc.status, exc.message) from exc
    if body.approve:
        run = onboarding.get_run(db, client.id)
        if run is not None and run.status == "running" and run.current_step == "kyc":
            onboarding.complete_step(db, run, "kyc", f"Approved by {p.user.name}")
    push.notify_client(db, client.id, "Identity verified" if body.approve else "Identity not accepted",
                       "You can continue your onboarding." if body.approve else "Open the app to see why and start again.",
                       {"screen": "onboarding"})
    db.commit()
    return kyc_payload(record)


@router.get("/kyc/reviews", tags=["e-KYC"], summary="Files waiting for a compliance decision")
def reviews(p: Principal = Depends(require_roles("compliance", "admin", "adviser")), db: Session = Depends(get_db)):
    rows = db.scalars(select(KycRecord).where(KycRecord.firm_id == p.firm_id, KycRecord.status == "review")
                      .order_by(KycRecord.created_at)).all()
    out = []
    for r in rows:
        c = db.get(Client, r.client_id)
        out.append({**kyc_payload(r), "client_id": c.id, "client_name": c.name,
                    "created_at": r.created_at.isoformat() + "Z"})
    return out

