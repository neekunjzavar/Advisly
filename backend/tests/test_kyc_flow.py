"""Step-by-step e-KYC: Aadhaar OTP, DigiLocker, PAN card OCR, CKYC, video IPV and review."""
import json
import re
import struct

import pytest

from app.agents.ekyc_flow import aadhaar_valid
from app.integrations import ocr, vision
from app.models import AuditEvent, Client, KycSession
from tests.test_platform import client_by_name

KAVYA = {"name": "Kavya Raman", "date_of_birth": "1988-03-14", "pan": "BXKPR2741L", "aadhaar": "9999 0000 4826", "consent": True}
ROHAN = {"name": "Rohan Sethi", "date_of_birth": "1979-11-02", "pan": "CQSPS9876K", "aadhaar": "999900007311", "consent": True}
CARD_TEXT = ("SANDBOX SPECIMEN\nName\nKAVYA RAMAN\nDate of Birth\n14/03/1988\nPermanent Account Number\nBXKPR274lL\n"
             "Aadhaar number (masked)\nXXXX XXXX 4826\n")


def png(width=800, height=500, size=4000) -> bytes:
    head = b"\x89PNG\r\n\x1a\n" + b"\x00\x00\x00\rIHDR" + struct.pack(">II", width, height)
    return head + b"\x00" * (size - len(head))


@pytest.fixture(autouse=True)
def _no_face_models(monkeypatch):
    """Face models are absent unless a test supplies fakes, so results do not depend on the machine."""
    monkeypatch.setattr(vision, "available", lambda: False)


def upload_cards(api, base, headers):
    for kind in ("pan", "aadhaar"):
        r = api.post(f"{base}/document", files={"file": (f"{kind}.png", png(), "image/png")}, data={"kind": kind},
                     headers=headers)
        assert r.status_code == 200, r.text
    return r


@pytest.fixture()
def ocr_text(monkeypatch):
    box = {"text": CARD_TEXT}
    monkeypatch.setattr(ocr, "read_text", lambda image, suffix=".png", **_: box["text"])
    monkeypatch.setattr(ocr, "available", lambda: True)
    return box


@pytest.fixture()
def kavya(api, db, login):
    """Kavya, signed in, with onboarding started and waiting at the KYC step."""
    headers = login("onboarding_client")
    client = client_by_name(db, "Kavya Raman")
    assert api.post(f"/v1/clients/{client.id}/onboarding", headers=headers).status_code == 201
    return client, headers


def otp_from(response) -> str:
    return re.match(r"(\d{6})", response.json()["sandbox_message"]["body"]).group(1)


def through_digilocker(api, client, headers, identity=KAVYA):
    base = f"/v1/clients/{client.id}/kyc/session"
    r = api.post(base, json=identity, headers=headers)
    assert r.status_code == 201, r.text
    assert api.post(f"{base}/otp", json={"otp": otp_from(r)}, headers=headers).status_code == 200
    assert api.post(f"{base}/digilocker", json={"allow": True}, headers=headers).status_code == 200
    return base


def to_photo_done(api, base, headers, photo=None):
    """CKYC, then the person's own photo: the step before the video check."""
    assert api.post(f"{base}/ckyc", headers=headers).status_code == 200
    r = api.post(f"{base}/photo", files={"file": ("me.png", photo or png(), "image/png")}, headers=headers)
    assert r.status_code == 200, r.text
    assert r.json()["session"]["step"] == "ipv"
    return r


def finish(api, base, headers, camera=True):
    to_photo_done(api, base, headers)
    files = {"file": ("frame.png", png(640, 480), "image/png")} if camera else None
    r = api.post(f"{base}/ipv", files=files, data={"camera": "true" if camera else "false"}, headers=headers)
    assert r.status_code == 200, r.text
    assert r.json()["session"]["step"] == "review"
    r = api.post(f"{base}/submit", headers=headers)
    assert r.status_code == 200, r.text
    return r.json()


class TestHappyPath:
    def test_every_step_passes_and_onboarding_moves_on(self, api, db, kavya, ocr_text):
        client, headers = kavya
        base = f"/v1/clients/{client.id}/kyc/session"
        r = api.post(base, json=KAVYA, headers=headers)
        assert r.status_code == 201
        session = r.json()["session"]
        assert session["step"] == "otp" and session["mobile_masked"] == "XXXXXX3017"
        assert session["aadhaar_last4"] == "4826" and session["pan_masked"] == "BXXXXXX41L"

        r = api.post(f"{base}/otp", json={"otp": otp_from(r)}, headers=headers)
        state = r.json()["session"]
        assert state["step"] == "digilocker" and state["uidai"]["gender"] == "F"

        r = api.post(f"{base}/digilocker", json={"allow": True}, headers=headers)
        assert r.json()["session"]["digilocker"][0]["issuer"] == "Income Tax Department"

        r = api.post(f"{base}/document", files={"file": ("pan.png", png(), "image/png")}, headers=headers)
        assert r.status_code == 200, r.text
        assert r.json()["session"]["step"] == "document" and r.json()["session"]["documents_done"] == ["pan"]
        r = api.post(f"{base}/document", files={"file": ("a.png", png(), "image/png")}, data={"kind": "aadhaar"}, headers=headers)
        assert r.json()["session"]["step"] == "ckyc"
        assert r.json()["session"]["aadhaar_card"] == {"last4": "4826", "full_number_visible": False}

        result = finish(api, base, headers)
        assert result["record"]["status"] == "verified"
        checks = result["record"]["checks"]
        assert all(c["pass"] is True for c in checks.values())
        assert {"aadhaar_otp", "digilocker_name", "document_pan", "aadhaar_card_number", "ckyc", "ipv_face_match"} <= set(checks)

        detail = api.get(f"/v1/clients/{client.id}", headers=headers).json()
        assert detail["onboarding"]["current_step"] == "risk_profile"
        assert detail["client"]["aadhaar_last4"] == "4826"

    def test_full_aadhaar_number_is_never_stored(self, api, db, kavya, ocr_text):
        client, headers = kavya
        base = through_digilocker(api, client, headers)
        upload_cards(api, base, headers)
        finish(api, base, headers)
        stored = [json.dumps(s.data) for s in db.query(KycSession).all()]
        stored += [e.payload for e in db.query(AuditEvent).all()]
        assert not any("999900004826" in s or "9999 0000 4826" in s for s in stored)
        assert not any("BXKPR2741L" in s for s in stored)


class TestNeedsAPerson:
    def test_name_mismatch_goes_to_compliance_who_can_approve(self, api, db, login, ocr_text, serve):
        headers = login("adviser")
        rohan = serve("Rohan Sethi")
        api.post(f"/v1/clients/{rohan.id}/onboarding", headers=headers)
        ocr_text["text"] = "ROHAN SETHI 02/11/1979 CQSPS9876K XXXX XXXX 7311"
        base = through_digilocker(api, rohan, headers, ROHAN)
        upload_cards(api, base, headers)
        result = finish(api, base, headers)
        record = result["record"]
        assert record["status"] == "review"
        assert record["checks"]["digilocker_name"]["pass"] is False

        queue = api.get("/v1/kyc/reviews", headers=login("compliance")).json()
        assert [q["client_name"] for q in queue] == ["Rohan Sethi"]
        decision = f"/v1/clients/{rohan.id}/kyc/records/{record['id']}/decision"
        assert api.post(decision, json={"approve": True, "note": "Name change deed seen"}, headers=headers).status_code == 403
        r = api.post(decision, json={"approve": True, "note": "Name change deed seen"}, headers=login("compliance"))
        assert r.status_code == 200 and r.json()["status"] == "verified"
        assert api.get(f"/v1/clients/{rohan.id}", headers=headers).json()["onboarding"]["current_step"] == "risk_profile"
        assert api.post(decision, json={"approve": False, "note": "again"}, headers=login("compliance")).status_code == 409

    def test_no_camera_and_no_ocr_need_a_person(self, api, kavya, monkeypatch):
        monkeypatch.setattr(ocr, "read_text", lambda image, suffix=".png", **_: None)
        client, headers = kavya
        base = through_digilocker(api, client, headers)
        upload_cards(api, base, headers)
        record = finish(api, base, headers, camera=False)["record"]
        assert record["status"] == "review"
        assert record["checks"]["pan_read"]["pass"] is None and record["checks"]["aadhaar_read"]["pass"] is None
        assert record["checks"]["video_ipv"]["pass"] is None

    def test_review_blocks_a_fresh_start(self, api, kavya, monkeypatch):
        monkeypatch.setattr(ocr, "read_text", lambda image, suffix=".png", **_: None)
        client, headers = kavya
        base = through_digilocker(api, client, headers)
        upload_cards(api, base, headers)
        finish(api, base, headers)
        assert api.post(base, json=KAVYA, headers=headers).status_code == 409


class TestInputs:
    @pytest.mark.parametrize("change, message", [
        ({"aadhaar": "999900004827"}, "not valid"),
        ({"aadhaar": "123456789012"}, "not valid"),
        ({"pan": "BXKCR2741L"}, "fourth letter"),
        ({"date_of_birth": "2015-01-01"}, "adults"),
        ({"consent": False}, "consent"),
        ({"name": "K4vya"}, "letters"),
    ])
    def test_bad_details_are_refused(self, api, kavya, change, message):
        client, headers = kavya
        r = api.post(f"/v1/clients/{client.id}/kyc/session", json={**KAVYA, **change}, headers=headers)
        assert r.status_code == 422 and message in r.json()["detail"]

    def test_unknown_aadhaar_is_refused_outside_the_made_up_mode(self, api, kavya, settings, monkeypatch):
        monkeypatch.setattr(settings, "sandbox_any_identity", False)
        client, headers = kavya
        unknown = next(n for n in (f"99990000123{d}" for d in range(10)) if aadhaar_valid(n))
        r = api.post(f"/v1/clients/{client.id}/kyc/session", json={**KAVYA, "aadhaar": unknown}, headers=headers)
        assert r.status_code == 422 and "no record" in r.json()["detail"]

    def test_checksum(self):
        assert aadhaar_valid("999900004826") and aadhaar_valid("999900007311") and aadhaar_valid("999900009164")
        assert not aadhaar_valid("999900004825") and not aadhaar_valid("099900004826")

    def test_wrong_otps_lock_the_session(self, api, kavya):
        client, headers = kavya
        base = f"/v1/clients/{client.id}/kyc/session"
        right = otp_from(api.post(base, json=KAVYA, headers=headers))
        wrong = f"{(int(right) + 1) % 1_000_000:06d}"
        for left in (4, 3, 2, 1):
            r = api.post(f"{base}/otp", json={"otp": wrong}, headers=headers)
            assert r.status_code == 422 and f"{left} tries left" in r.json()["detail"]
        assert api.post(f"{base}/otp", json={"otp": wrong}, headers=headers).status_code == 423
        assert api.post(f"{base}/otp", json={"otp": right}, headers=headers).status_code == 409

    def test_resend_waits(self, api, kavya):
        client, headers = kavya
        base = f"/v1/clients/{client.id}/kyc/session"
        api.post(base, json=KAVYA, headers=headers)
        assert api.post(f"{base}/otp/resend", headers=headers).status_code == 429

    def test_steps_cannot_be_skipped(self, api, kavya):
        client, headers = kavya
        base = f"/v1/clients/{client.id}/kyc/session"
        api.post(base, json=KAVYA, headers=headers)
        r = api.post(f"{base}/ckyc", headers=headers)
        assert r.status_code == 409 and "Aadhaar OTP" in r.json()["detail"]
        assert api.post(f"{base}/submit", headers=headers).status_code == 409

    def test_unreadable_card_gets_retries_then_counts_as_failed(self, api, kavya, ocr_text):
        client, headers = kavya
        base = through_digilocker(api, client, headers)
        ocr_text["text"] = "a holiday photo"
        upload = {"file": ("pan.png", png(), "image/png")}
        assert "2 tries left" in api.post(f"{base}/document", files=upload, headers=headers).json()["detail"]
        assert "1 try left" in api.post(f"{base}/document", files=upload, headers=headers).json()["detail"]
        r = api.post(f"{base}/document", files=upload, headers=headers)
        assert r.status_code == 200
        checks = {c["key"]: c for c in r.json()["session"]["checks"]}
        assert checks["document_pan"]["pass"] is False

    def test_tiny_or_fake_images_are_refused(self, api, kavya, ocr_text):
        client, headers = kavya
        base = through_digilocker(api, client, headers)
        assert api.post(f"{base}/document", files={"file": ("p.png", png(120, 80), "image/png")}, headers=headers).status_code == 422
        assert api.post(f"{base}/document", files={"file": ("p.png", b"not an image" * 500, "image/png")}, headers=headers).status_code == 415
        assert api.post(f"{base}/document", files={"file": ("p.gif", png(), "image/gif")}, headers=headers).status_code == 415


class TestAccess:
    def test_other_clients_and_api_keys_cannot_run_it(self, api, db, kavya, login):
        client, _ = kavya
        r = api.post(f"/v1/clients/{client.id}/kyc/session", json=KAVYA, headers=login("client"))
        assert r.status_code == 404
        created = api.post("/v1/developer/keys", json={"name": "kyc-test", "scopes": ["clients:read"]}, headers=login("admin"))
        key = created.json()["secret"]
        r = api.post(f"/v1/clients/{client.id}/kyc/session", json=KAVYA, headers={"X-API-Key": key})
        assert r.status_code == 403

    def test_sandbox_lists_test_identities(self, api, login):
        ids = api.get("/v1/kyc/sandbox", headers=login("onboarding_client")).json()["identities"]
        assert {i["aadhaar"] for i in ids} == {"999900004826", "999900009164", "999900007311"}
        assert all(aadhaar_valid(i["aadhaar"]) for i in ids)

    def test_kyc_cannot_start_before_onboarding_reaches_it(self, api, db, login):
        signup = api.post("/v1/auth/signup", json={"name": "Meera Iyer", "email": "meera.iyer@example.com", "mobile": "9123406688",
                                                    "password": "River-stone-42", "accept_terms": True})
        token = signup.json()["token"]
        cid = signup.json()["user"]["client_id"]
        headers = {"Authorization": f"Bearer {token}"}
        assert api.post(f"/v1/clients/{cid}/kyc/session", json=KAVYA, headers=headers).status_code == 409
        assert db.get(Client, cid).status == "onboarding"


class TestOcrParsing:
    def test_pan_survives_common_misreads(self):
        assert ocr.find_pan("Permanent Account Number BXKPR274lL") == "BXKPR2741L"
        assert ocr.find_pan("8XKPR2741L") == "BXKPR2741L"
        assert ocr.find_pan("no pan here 12345") == ""
        # Seen on the sandbox cards: a closing J read as a bracket, and a D read as DO.
        assert ocr.find_pan("FMMHT4094)") == "FMMHT4094J"
        assert ocr.find_pan("PQPHDO0942P", "PQPHD0942P") == "PQPHD0942P"  # the entered PAN wins among readings
        assert ocr.find_pan("Permanent Account Number Card") == ""

    def test_sandbox_cards_are_read_by_ocr(self):
        """The drawn PAN and Aadhaar cards, read by real OCR (skipped where Tesseract is absent)."""
        from app.integrations import specimens

        if not ocr.available():
            pytest.skip("Tesseract is not installed here")
        for name, dob, pan, last4, gender in (("Kavya Raman", "1988-03-14", "BXKPR2741L", "4826", "F"),
                                              ("Om Das", "1980-01-01", "FMMHT4094J", "7311", "M")):
            card = specimens.png(name=name, date_of_birth=dob, pan=pan, kind="pan")
            text = ocr.read_text(card)
            assert pan in (ocr.find_pan(text, pan), ocr.find_pan(ocr.read_text(card, psm=11), pan))
            assert ocr.name_on_document(name, text) and dob in ocr.find_dates(text)
            text = ocr.read_text(specimens.png(name=name, date_of_birth=dob, aadhaar_last4=last4, gender=gender, kind="aadhaar"))
            assert ocr.find_aadhaar(text)[0] == last4 and ocr.name_on_document(name, text) and dob in ocr.find_dates(text)

    def test_dates_and_names(self):
        assert ocr.find_dates("DOB 14/03/1988 issued 31-12-2020") == ["1988-03-14", "2020-12-31"]
        assert ocr.find_dates("99/99/1988") == []
        assert ocr.name_on_document("Kavya Raman", "NAME KAVYA RAMAN")
        assert ocr.name_on_document("Kavya Raman", "KAVYA RAMEN")
        assert not ocr.name_on_document("Kavya Raman", "ROHAN SETHI")

    def test_image_size(self):
        assert ocr.image_size(png(800, 500)) == (800, 500)
        jpeg = b"\xff\xd8" + b"\xff\xe0\x00\x10" + b"\x00" * 14 + b"\xff\xc0\x00\x11\x08" + struct.pack(">HH", 480, 640) + b"\x00" * 20
        assert ocr.image_size(jpeg) == (640, 480)
        assert ocr.image_size(b"GIF89a....") is None


def face_at(turn: float, share: float = 0.2) -> dict:
    """A YuNet-shaped face: box (4), right eye, left eye, nose, mouth corners (10), score. turn moves the nose."""
    raw = [0, 0, 200, 200, 100, 100, 160, 100, 130 + turn * 60, 140, 110, 170, 150, 170, 0.95]
    return {"box": raw[:4], "score": 0.95, "share": share, "_raw": raw}


PHOTO = png(900, 700)  # the person's own photo; distinct bytes from the cards
TURNS = [0.0, -0.1, -0.25, -0.05, 0.1, 0.22, 0.02]


class TestFaces:
    """The person's photo, face presence, face match and liveness, with the OpenCV calls replaced by fakes."""

    def _setup(self, api, kavya, monkeypatch, *, card, own, live, frame_faces=None, demo_client=None):
        frames = [png(640 + i, 480) for i in range(len(TURNS))]
        turn_of = dict(zip(frames, TURNS, strict=True))
        faces = frame_faces or (lambda image: [face_at(turn_of[image])])
        monkeypatch.setattr(vision, "available", lambda: True)
        monkeypatch.setattr(vision, "feature", lambda image: live if image in turn_of else own if image == PHOTO else card)
        monkeypatch.setattr(vision, "detect", lambda image: faces(image) if image in turn_of else [face_at(0.0)])
        client, headers = demo_client[:2] if demo_client else kavya
        base = through_digilocker(api, client, headers) if demo_client is None else demo_client[2]
        upload_cards(api, base, headers)
        to_photo_done(api, base, headers, PHOTO)
        self.files = [("frames", (f"f{i}.png", f, "image/png")) for i, f in enumerate(frames)]
        return base, headers

    def _ipv(self, api, base, headers):
        return api.post(f"{base}/ipv", files=self.files, data={"camera": "true"}, headers=headers)

    def test_same_person_as_the_photo_passes(self, api, kavya, ocr_text, monkeypatch):
        base, headers = self._setup(api, kavya, monkeypatch, card=[1.0, 0.0, 0.2], own=[1.0, 0.0, 0.2], live=[0.9, 0.1, 0.25])
        r = self._ipv(api, base, headers)
        assert r.status_code == 200, r.text
        checks = {c["key"]: c for c in r.json()["session"]["checks"]}
        assert checks["photo_face"]["pass"] is True and checks["photo_face"]["source"] == "vision"
        assert checks["ipv_face_present"]["pass"] is True and checks["ipv_liveness"]["pass"] is True
        assert checks["ipv_face_match"]["pass"] is True and "photo you uploaded" in checks["ipv_face_match"]["detail"]
        assert checks["ipv_card_match"]["pass"] is True and "PAN card" in checks["ipv_card_match"]["detail"]

    def test_a_different_person_gets_retries_then_fails(self, api, kavya, ocr_text, monkeypatch):
        base, headers = self._setup(api, kavya, monkeypatch, card=[0.0, 1.0, 0.0], own=[1.0, 0.0, 0.0], live=[0.0, 1.0, 0.0])
        for left in ("2 tries", "1 try"):
            r = self._ipv(api, base, headers)
            assert r.status_code == 422 and "does not look like the photo" in r.json()["detail"] and left in r.json()["detail"]
        r = self._ipv(api, base, headers)
        checks = {c["key"]: c for c in r.json()["session"]["checks"]}
        assert checks["ipv_face_match"]["pass"] is False
        assert api.post(f"{base}/submit", headers=headers).json()["record"]["status"] == "review"

    def test_an_empty_camera_never_passes_and_costs_no_try(self, api, kavya, ocr_text, monkeypatch):
        base, headers = self._setup(api, kavya, monkeypatch, card=[1.0], own=[1.0], live=[1.0], frame_faces=lambda image: [])
        for _ in range(5):
            r = self._ipv(api, base, headers)
            assert r.status_code == 422 and "can't see anyone" in r.json()["detail"]

    def test_two_people_in_view_are_refused(self, api, kavya, ocr_text, monkeypatch):
        base, headers = self._setup(api, kavya, monkeypatch, card=[1.0], own=[1.0], live=[1.0],
                                    frame_faces=lambda image: [face_at(0.0), face_at(0.0, 0.1)])
        r = self._ipv(api, base, headers)
        assert r.status_code == 422 and "exactly one face" in r.json()["detail"]

    def test_a_single_frame_is_not_enough(self, api, kavya, ocr_text, monkeypatch):
        base, headers = self._setup(api, kavya, monkeypatch, card=[1.0], own=[1.0], live=[1.0])
        r = api.post(f"{base}/ipv", files={"file": ("f.png", png(640, 480), "image/png")}, data={"camera": "true"}, headers=headers)
        assert r.status_code == 422 and "head-turn check" in r.json()["detail"]

    def test_face_references_are_deleted_after_the_video_check(self, api, db, kavya, ocr_text, monkeypatch):
        base, headers = self._setup(api, kavya, monkeypatch, card=[1.0, 0.0], own=[1.0, 0.0], live=[1.0, 0.0])
        client, _ = kavya
        db.expire_all()
        data = db.query(KycSession).filter_by(client_id=client.id, status="in_progress").one().data
        assert "card_face" in data and "self_face" in data and "1.0" not in data["self_face"]  # stored encrypted
        assert self._ipv(api, base, headers).status_code == 200
        db.expire_all()
        data = db.query(KycSession).filter_by(client_id=client.id, status="in_progress").one().data
        assert "card_face" not in data and "self_face" not in data

    def test_the_photo_must_show_exactly_one_face(self, api, kavya, ocr_text, monkeypatch):
        monkeypatch.setattr(vision, "available", lambda: True)
        monkeypatch.setattr(vision, "feature", lambda image: [1.0])
        client, headers = kavya
        base = through_digilocker(api, client, headers)
        monkeypatch.setattr(vision, "detect", lambda image: [face_at(0.0)])
        upload_cards(api, base, headers)
        upload = {"file": ("me.png", PHOTO, "image/png")}
        assert api.post(f"{base}/photo", files=upload, headers=headers).status_code == 409  # CKYC comes first
        assert api.post(f"{base}/ckyc", headers=headers).status_code == 200
        monkeypatch.setattr(vision, "detect", lambda image: [])
        r = api.post(f"{base}/photo", files=upload, headers=headers)
        assert r.status_code == 422 and "could not find a face" in r.json()["detail"]
        monkeypatch.setattr(vision, "detect", lambda image: [face_at(0.0), face_at(0.0, 0.1)])
        r = api.post(f"{base}/photo", files=upload, headers=headers)
        assert r.status_code == 422 and "More than one face" in r.json()["detail"]
        monkeypatch.setattr(vision, "detect", lambda image: [face_at(0.0)])
        r = api.post(f"{base}/photo", files=upload, headers=headers)
        assert r.status_code == 200 and r.json()["session"]["step"] == "ipv" and r.json()["session"]["own_photo"] is True

    def test_cards_and_photo_are_separate_steps(self, api, kavya, ocr_text):
        client, headers = kavya
        base = through_digilocker(api, client, headers)
        r = api.post(f"{base}/document", files={"file": ("me.png", png(), "image/png")}, data={"kind": "photo"}, headers=headers)
        assert r.status_code == 422  # the ID-card step takes only PAN and Aadhaar cards
        assert upload_cards(api, base, headers).json()["session"]["step"] == "ckyc"


class TestAadhaarCard:
    def test_full_number_is_noticed_but_not_stored(self, api, db, kavya, ocr_text):
        ocr_text["text"] = CARD_TEXT.replace("XXXX XXXX 4826", "9999 0000 4826")
        client, headers = kavya
        base = through_digilocker(api, client, headers)
        r = upload_cards(api, base, headers)
        assert r.json()["session"]["aadhaar_card"] == {"last4": "4826", "full_number_visible": True}
        assert "999900004826" not in json.dumps(db.query(KycSession).filter_by(client_id=client.id).one().data)

    def test_wrong_aadhaar_card_fails_its_check(self, api, kavya, ocr_text):
        ocr_text["text"] = CARD_TEXT.replace("4826", "7311")
        client, headers = kavya
        base = through_digilocker(api, client, headers)
        checks = {c["key"]: c for c in upload_cards(api, base, headers).json()["session"]["checks"]}
        assert checks["aadhaar_card_number"]["pass"] is False

    def test_parsing(self):
        assert ocr.find_aadhaar("XXXX XXXX 4826") == ("4826", False)
        assert ocr.find_aadhaar("9999 0000 4826") == ("4826", True)
        assert ocr.find_aadhaar("DOB 14/03/1988") == ("", False)


class TestLiveness:
    """Head-turn liveness on a burst of frames, with OpenCV replaced by fakes that report a head angle."""

    @staticmethod
    def face(turn: float) -> dict:
        # YuNet layout: box (4), right eye, left eye, nose, mouth corners (10), score.
        raw = [0, 0, 200, 200, 100, 100, 160, 100, 130 + turn * 60, 140, 110, 170, 150, 170, 0.95]
        return {"box": raw[:4], "score": 0.95, "share": 0.2, "_raw": raw}

    def _setup(self, api, kavya, monkeypatch, turns):
        frames = [png(640 + i, 480) for i in range(len(turns))]
        by_frame = {f: t for f, t in zip(frames, turns, strict=True)}
        monkeypatch.setattr(vision, "available", lambda: True)
        monkeypatch.setattr(vision, "feature", lambda image: [1.0, 0.0, 0.2])
        monkeypatch.setattr(vision, "detect", lambda image: [self.face(by_frame.get(image, 0.0))])
        client, headers = kavya
        base = through_digilocker(api, client, headers)
        upload_cards(api, base, headers)
        to_photo_done(api, base, headers)
        files = [("frames", (f"f{i}.png", f, "image/png")) for i, f in enumerate(frames)]
        return base, headers, files

    def test_turning_both_ways_passes(self, api, kavya, ocr_text, monkeypatch):
        base, headers, files = self._setup(api, kavya, monkeypatch, [0.0, -0.1, -0.25, -0.05, 0.1, 0.22, 0.02])
        r = api.post(f"{base}/ipv", files=files, data={"camera": "true"}, headers=headers)
        assert r.status_code == 200, r.text
        checks = {c["key"]: c for c in r.json()["session"]["checks"]}
        assert checks["ipv_liveness"]["pass"] is True and checks["ipv_liveness"]["source"] == "vision"
        assert checks["ipv_face_match"]["pass"] is True

    def test_a_still_face_or_flat_photo_is_asked_to_retry_then_goes_to_a_person(self, api, kavya, ocr_text, monkeypatch):
        base, headers, files = self._setup(api, kavya, monkeypatch, [0.01, 0.0, -0.02, 0.03, 0.0])
        for left in ("2 tries", "1 try"):
            r = api.post(f"{base}/ipv", files=files, data={"camera": "true"}, headers=headers)
            assert r.status_code == 422 and f"{left} left" in r.json()["detail"]
        r = api.post(f"{base}/ipv", files=files, data={"camera": "true"}, headers=headers)
        checks = {c["key"]: c for c in r.json()["session"]["checks"]}
        assert checks["ipv_liveness"]["pass"] is False and "after 3 tries" in checks["ipv_liveness"]["detail"]

    def test_yaw_from_landmarks(self):
        assert vision.yaw(self.face(0.0)) == pytest.approx(0.0)
        assert vision.yaw(self.face(0.3)) == pytest.approx(0.3)


class TestMadeUpIdentity:
    """In the sandbox, any correctly formed details work, as if UIDAI and DigiLocker had them on file."""

    MADE_UP = {"name": "Kavya Raman", "date_of_birth": "1990-05-12", "pan": "ABCPR1234Q", "aadhaar": "4939 5722 1415", "consent": True}

    def test_otp_digilocker_and_specimen_cards_work_for_made_up_details(self, api, kavya):
        client, headers = kavya
        base = f"/v1/clients/{client.id}/kyc/session"
        r = api.post(base, json=self.MADE_UP, headers=headers)
        assert r.status_code == 201, r.text
        assert r.json()["sandbox_message"]["body"][:6].isdigit()
        checks = {c["key"]: c for c in r.json()["session"]["checks"]}
        assert checks["sandbox_made_up"]["source"] == "sandbox"
        r = api.post(f"{base}/otp", json={"otp": otp_from(r)}, headers=headers)
        checks = {c["key"]: c for c in r.json()["session"]["checks"]}
        assert checks["aadhaar_name"]["pass"] and checks["aadhaar_dob"]["pass"]
        r = api.post(f"{base}/digilocker", json={"allow": True}, headers=headers)
        checks = {c["key"]: c for c in r.json()["session"]["checks"]}
        assert checks["digilocker_pan"]["pass"] and checks["digilocker_name"]["pass"] and checks["digilocker_dob"]["pass"]
        card = api.get(f"{base}/specimen/pan", headers=headers)
        assert card.status_code == 200 and card.headers["content-type"] == "image/png" and card.content[:4] == b"\x89PNG"
        assert api.get(f"{base}/specimen/passport", headers=headers).status_code == 404

    def test_someone_elses_pan_is_caught_at_digilocker(self, api, kavya):
        """A test identity's PAN with made-up Aadhaar and birth date: the PAN record disagrees, as it would for real."""
        client, headers = kavya
        base = f"/v1/clients/{client.id}/kyc/session"
        r = api.post(base, json={**self.MADE_UP, "pan": "BXKPR2741L", "date_of_birth": "1995-10-05"}, headers=headers)
        assert r.status_code == 201, r.text
        api.post(f"{base}/otp", json={"otp": otp_from(r)}, headers=headers)
        r = api.post(f"{base}/digilocker", json={"allow": True}, headers=headers)
        checks = {c["key"]: c for c in r.json()["session"]["checks"]}
        assert checks["digilocker_pan"]["pass"] is True and checks["digilocker_dob"]["pass"] is False

    def test_switched_off_only_test_identities_work(self, api, kavya, settings, monkeypatch):
        monkeypatch.setattr(settings, "sandbox_any_identity", False)
        client, headers = kavya
        r = api.post(f"/v1/clients/{client.id}/kyc/session", json=self.MADE_UP, headers=headers)
        assert r.status_code == 422 and "knows only its test identities" in r.json()["detail"]


def test_specimen_card_is_readable_by_ocr():
    """The drawn card holds the details in plain text OCR can read (skipped where Tesseract is absent)."""
    from app.integrations import specimens

    if not ocr.available():
        pytest.skip("Tesseract is not installed here")
    text = ocr.read_text(specimens.png(name="Neha Verma", date_of_birth="1990-05-12", pan="ABCPV1234Q", kind="pan"))
    assert ocr.find_pan(text) == "ABCPV1234Q" and "NEHA VERMA" in text.upper()


class TestEncodedUploads:
    """Mobile apps send photos as base64 JSON; the result must match the multipart upload."""

    def test_cards_and_video_call_as_base64(self, api, kavya, ocr_text):
        import base64

        client, headers = kavya
        base = through_digilocker(api, client, headers)
        for kind in ("pan", "aadhaar"):
            r = api.post(f"{base}/document/encoded", json={"kind": kind, "content_type": "image/png",
                                                            "data": base64.b64encode(png()).decode()}, headers=headers)
            assert r.status_code == 200, r.text
        assert r.json()["session"]["step"] == "ckyc"
        assert api.post(f"{base}/ckyc", headers=headers).status_code == 200
        r = api.post(f"{base}/photo/encoded", json={"content_type": "image/png", "data": base64.b64encode(png()).decode()},
                     headers=headers)
        assert r.status_code == 200 and r.json()["session"]["step"] == "ipv", r.text
        r = api.post(f"{base}/ipv/encoded", json={"camera": False}, headers=headers)
        assert r.status_code == 200 and r.json()["session"]["step"] == "review"

    def test_bad_data_is_refused(self, api, kavya, ocr_text):
        client, headers = kavya
        base = through_digilocker(api, client, headers)
        r = api.post(f"{base}/document/encoded", json={"kind": "pan", "content_type": "image/png", "data": "not base64!"}, headers=headers)
        assert r.status_code == 422 and "did not come through" in r.json()["detail"]
        r = api.post(f"{base}/document/encoded", json={"kind": "pan", "content_type": "image/gif", "data": ""}, headers=headers)
        assert r.status_code == 422


class TestDemoMode:
    """An account opened with the demo switch on gets from sign-up to active without a person or a real check."""

    SIGNUP = {"name": "Dev Board", "email": "dev.board@example.com", "mobile": "9812345678", "password": "Str0ng&Secret!",
              "accept_terms": True, "demo": True, "gender": "M", "address": "12 MG Road, Bengaluru, Karnataka 560001"}

    def test_an_account_stuck_with_compliance_can_switch_to_demo_and_finish(self, api, db, kavya, settings, monkeypatch):
        client, headers = kavya  # no OCR here, so the cards need a person
        base = through_digilocker(api, client, headers)
        upload_cards(api, base, headers)
        assert finish(api, base, headers)["record"]["status"] == "review"
        assert api.post(base, json=KAVYA, headers=headers).status_code == 409

        r = api.post(f"/v1/clients/{client.id}/kyc/demo", json={"gender": "F", "address": "5 Temple Street, Chennai"}, headers=headers)
        assert r.status_code == 200 and r.json()["session"]["status"] == "abandoned"
        r = api.post(base, json=KAVYA, headers=headers)
        assert r.status_code == 201, r.text
        r = api.post(f"{base}/otp", json={"otp": r.json()["session"]["demo_otp"]}, headers=headers)
        assert r.json()["session"]["uidai"]["address"] == "5 Temple Street, Chennai"
        assert api.post(f"{base}/digilocker", json={"allow": True}, headers=headers).status_code == 200
        upload_cards(api, base, headers)
        assert finish(api, base, headers)["record"]["status"] == "verified"
        assert api.get(f"/v1/clients/{client.id}", headers=headers).json()["onboarding"]["current_step"] == "risk_profile"

        monkeypatch.setattr(settings, "demo_signup", False)
        assert api.post(f"/v1/clients/{client.id}/kyc/demo", json={}, headers=headers).status_code == 403

    def test_made_up_details_use_the_gender_and_address_from_sign_up_without_demo(self, api, db):
        r = api.post("/v1/auth/signup", json={**self.SIGNUP, "demo": False})
        headers = {"Authorization": f"Bearer {r.json()['token']}"}
        cid = r.json()["user"]["client_id"]
        api.post(f"/v1/clients/{cid}/onboarding", headers=headers)
        base = f"/v1/clients/{cid}/kyc/session"
        r = api.post(base, json={"name": "Dev Board", "date_of_birth": "1990-01-01", "pan": "ABCPD1234E",
                                 "aadhaar": "999912345678", "consent": True}, headers=headers)
        assert r.status_code == 201, r.text
        uidai = api.post(f"{base}/otp", json={"otp": otp_from(r)}, headers=headers).json()["session"]["uidai"]
        assert uidai["name"] == "Dev Board" and uidai["gender"] == "M" and uidai["address"] == "Bengaluru, Karnataka 560001"

    def test_demo_needs_gender_and_address_and_the_server_switch(self, api, settings, monkeypatch):
        assert api.post("/v1/auth/signup", json={**self.SIGNUP, "address": ""}).status_code == 422
        monkeypatch.setattr(settings, "demo_signup", False)
        assert api.post("/v1/auth/signup", json=self.SIGNUP).status_code == 403

    def test_worst_case_inputs_still_reach_an_active_account(self, api, db, monkeypatch):
        monkeypatch.setattr(ocr, "read_text", lambda image, suffix=".png", **_: None)  # no OCR on this server
        r = api.post("/v1/auth/signup", json=self.SIGNUP)
        assert r.status_code == 201, r.text
        headers = {"Authorization": f"Bearer {r.json()['token']}"}
        cid = r.json()["user"]["client_id"]
        assert api.post(f"/v1/clients/{cid}/onboarding", headers=headers).status_code == 201

        # Another person's Aadhaar, and a PAN whose issuer record holds a different name.
        base = f"/v1/clients/{cid}/kyc/session"
        r = api.post(base, json={**ROHAN, "name": "Dev Board", "aadhaar": KAVYA["aadhaar"]}, headers=headers)
        assert r.status_code == 201, r.text
        session = r.json()["session"]
        assert session["demo"] is True and session["mobile_masked"] == "XXXXXX5678"
        r = api.post(f"{base}/otp", json={"otp": session["demo_otp"]}, headers=headers)
        assert r.json()["session"]["uidai"] == {"name": "Dev Board", "date_of_birth": ROHAN["date_of_birth"], "gender": "M",
                                                "address": self.SIGNUP["address"]}
        assert api.post(f"{base}/digilocker", json={"allow": False}, headers=headers).status_code == 200
        for kind in ("pan", "aadhaar"):  # too small to read
            r = api.post(f"{base}/document", files={"file": ("c.png", png(100, 100), "image/png")}, data={"kind": kind},
                         headers=headers)
            assert r.status_code == 200, r.text
        # The video check is still done: demo mode never skips the camera (no face models here, so it is simulated).
        record = finish(api, base, headers)["record"]
        assert record["status"] == "verified" and record["extraction"]["demo"] is True

        session = api.post(f"/v1/clients/{cid}/risk/sessions", headers=headers).json()
        reply = session
        while not reply["profile_id"]:
            reply = api.post(f"/v1/clients/{cid}/risk/sessions/{session['session_id']}/reply",
                             json={"text": reply["question"]["options"][0]["value"]}, headers=headers).json()
        assert api.post(f"/v1/clients/{cid}/risk/profiles/{reply['profile_id']}/sign", headers=headers).status_code == 200
        # No adviser is involved: the standard agreement is drafted at once.
        r = api.post(f"/v1/clients/{cid}/agreement/esign", headers=headers)
        assert r.status_code == 200, r.text
        assert r.json()["client_status"] == "active" and r.json()["onboarding"]["status"] == "completed"

    def test_an_ordinary_account_is_not_waved_through(self, api, db, kavya):
        client, headers = kavya  # no OCR here, so the cards need a person
        base = through_digilocker(api, client, headers)
        upload_cards(api, base, headers)
        assert finish(api, base, headers)["record"]["status"] == "review"


def test_verhoeff_table_is_the_published_one():
    """Each row of the permutation table is row 1 applied once more; a wrong row rejects valid Aadhaar numbers."""
    from app.agents.ekyc_flow import _P

    expected = [list(range(10))]
    for _ in range(7):
        expected.append([_P[1][x] for x in expected[-1]])
    assert _P == expected
    assert aadhaar_valid("999900004826") and aadhaar_valid("493957221415") and not aadhaar_valid("334455661579")
    assert aadhaar_valid("334455661573")


class TestDemoModeCamera:
    """Demo mode simulates the licensed checks (UIDAI, DigiLocker, CKYC), never the camera: a person must be there."""

    def _demo_account(self, api):
        r = api.post("/v1/auth/signup", json=TestDemoMode.SIGNUP)
        assert r.status_code == 201, r.text
        headers = {"Authorization": f"Bearer {r.json()['token']}"}
        cid = r.json()["user"]["client_id"]
        assert api.post(f"/v1/clients/{cid}/onboarding", headers=headers).status_code == 201
        base = f"/v1/clients/{cid}/kyc/session"
        r = api.post(base, json={**KAVYA, "name": "Dev Board"}, headers=headers)
        assert r.status_code == 201, r.text
        api.post(f"{base}/otp", json={"otp": r.json()["session"]["demo_otp"]}, headers=headers)
        assert api.post(f"{base}/digilocker", json={"allow": True}, headers=headers).status_code == 200
        return type("C", (), {"id": cid})(), headers, base

    def test_an_empty_camera_is_refused_in_demo_mode(self, api, kavya, monkeypatch):
        account = self._demo_account(api)
        faces = TestFaces()
        base, headers = faces._setup(api, kavya, monkeypatch, card=[1.0], own=[1.0], live=[1.0],
                                     frame_faces=lambda image: [], demo_client=account)
        r = faces._ipv(api, base, headers)
        assert r.status_code == 422 and "can't see anyone" in r.json()["detail"]

    def test_a_different_person_is_not_waved_through_in_demo_mode(self, api, kavya, monkeypatch):
        account = self._demo_account(api)
        faces = TestFaces()
        base, headers = faces._setup(api, kavya, monkeypatch, card=[0.0, 1.0], own=[1.0, 0.0], live=[0.0, 1.0],
                                     demo_client=account)
        for _ in range(3):
            r = faces._ipv(api, base, headers)
        checks = {c["key"]: c for c in r.json()["session"]["checks"]}
        assert checks["ipv_face_match"]["pass"] is False and checks["ipv_face_match"]["source"] == "vision"
        assert api.post(f"{base}/submit", headers=headers).json()["record"]["status"] == "review"

    def test_skipping_the_camera_goes_to_a_person_in_demo_mode(self, api, kavya):
        account = self._demo_account(api)
        _, headers, base = account
        upload_cards(api, base, headers)
        record = finish(api, base, headers, camera=False)["record"]
        assert record["status"] == "review" and record["checks"]["video_ipv"]["pass"] is None
