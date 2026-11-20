"""Sandbox stand-ins for UIDAI Aadhaar OTP e-KYC, DigiLocker and CKYC.

Live access needs a KUA/AUA licence from UIDAI, DigiLocker partner registration and CKYC
registry membership. These functions have the shape a production adapter would have, and
they only know the fictional test identities below, the way a provider's sandbox does.
The Aadhaar numbers are in the 9999 series and pass the Verhoeff checksum.
"""
from dataclasses import dataclass

from ..security import keyed_hash
from . import sandbox

SOURCE = sandbox.SANDBOX_LABEL


@dataclass(frozen=True)
class TestIdentity:
    key: str
    name: str
    date_of_birth: str
    gender: str
    pan: str
    aadhaar: str
    mobile: str
    address: str
    # What the issuer holds for the PAN, when it differs from the person's own details.
    pan_record_name: str = ""
    scenario: str = ""

    @property
    def mobile_masked(self) -> str:
        return f"XXXXXX{self.mobile[-4:]}"


TEST_IDENTITIES: tuple[TestIdentity, ...] = (
    TestIdentity("kavya", "Kavya Raman", "1988-03-14", "F", "BXKPR2741L", "999900004826", "9876543017",
                 "Indiranagar, Bengaluru, Karnataka 560038", scenario="Every check passes."),
    TestIdentity("meera", "Meera Iyer", "1992-07-21", "F", "DTMPI5530Z", "999900009164", "9123406688",
                 "Adyar, Chennai, Tamil Nadu 600020",
                 scenario="No CKYC record yet, so a new one is registered. Every check passes."),
    TestIdentity("rohan", "Rohan Sethi", "1979-11-02", "M", "CQSPS9876K", "999900007311", "9988776655",
                 "Koregaon Park, Pune, Maharashtra 411001", pan_record_name="Rohan Vikram Sehgal",
                 scenario="The PAN record holds a different name, so the file goes to a person."),
)


def made_up(*, name: str, date_of_birth: str, pan: str, aadhaar: str, mobile: str, gender: str = "",
            address: str = "") -> TestIdentity:
    """A made-up person the sandbox treats as if UIDAI and the Income Tax Department had them on file.

    Only for the sandbox, so testers can use any correctly formed details instead of the three test
    identities. Their sign-up mobile stands in for the Aadhaar-linked one.
    """
    return TestIdentity("made_up", name, date_of_birth, gender, pan, aadhaar, mobile if len(mobile) == 10 else "9000000000",
                        address or "Sandbox address, India", scenario="Made-up details, accepted by the sandbox.")


def to_dict(person: TestIdentity) -> dict:
    return {"name": person.name, "date_of_birth": person.date_of_birth, "pan": person.pan, "mobile": person.mobile,
            "gender": person.gender, "address": person.address}


def from_dict(data: dict | None, aadhaar_txn: str = "") -> TestIdentity | None:
    if not data:
        return None
    return TestIdentity("made_up", data["name"], data["date_of_birth"], data.get("gender", ""), data["pan"], "", data["mobile"],
                        data.get("address", "Sandbox address, India"), scenario="Made-up details, accepted by the sandbox.")


def _txn(aadhaar: str) -> str:
    return "TXN" + keyed_hash("uidai:" + aadhaar)[:17].upper()


def _by_txn(txn: str) -> TestIdentity | None:
    return next((t for t in TEST_IDENTITIES if _txn(t.aadhaar) == txn), None)


def aadhaar_send_otp(aadhaar: str, person_if_unknown: TestIdentity | None = None) -> dict:
    """UIDAI sends a one-time password to the mobile linked to the Aadhaar number."""
    person = next((t for t in TEST_IDENTITIES if t.aadhaar == aadhaar), None) or person_if_unknown
    if person is None:
        return {"found": False, "source": SOURCE}
    return {"found": True, "txn": _txn(aadhaar), "mobile": person.mobile, "mobile_masked": person.mobile_masked,
            "source": SOURCE}


def aadhaar_ekyc(txn: str, made: TestIdentity | None = None) -> dict:
    """After a correct OTP, UIDAI returns the resident's demographic details."""
    person = _by_txn(txn) or made
    if person is None:
        return {"found": False, "source": SOURCE}
    return {"found": True, "name": person.name, "date_of_birth": person.date_of_birth, "gender": person.gender,
            "address": person.address, "source": SOURCE}


def digilocker_fetch(txn: str, pan: str = "", made: TestIdentity | None = None) -> dict:
    """Issued documents the resident shares by consent. Here, the PAN verification record.

    The Income Tax Department's record follows the PAN: a test identity's PAN returns that person's
    record even when someone else's Aadhaar was used, so a mismatch shows up as it would for real.
    """
    by_pan = next((t for t in TEST_IDENTITIES if pan and t.pan == pan), None)
    person = by_pan or _by_txn(txn) or made
    if person is None:
        return {"documents": [], "source": SOURCE}
    return {"documents": [{
        "type": "PAN Verification Record", "issuer": "Income Tax Department", "pan": person.pan,
        "name": person.pan_record_name or person.name, "date_of_birth": person.date_of_birth, "status": "Active",
    }], "source": SOURCE}


def ckyc_search(pan: str) -> dict:
    return sandbox.ckyc_lookup(pan)


def video_ipv(client_id: str) -> dict:
    return sandbox.video_ipv(client_id)


def public_test_identities() -> list[dict]:
    """What the sign-up screens may show so that testers never type real ID numbers."""
    return [{"key": t.key, "name": t.name, "date_of_birth": t.date_of_birth, "pan": t.pan, "aadhaar": t.aadhaar,
             "mobile_masked": t.mobile_masked, "scenario": t.scenario,
             "specimen": f"/sandbox/pan-{t.key}.png", "specimen_aadhaar": f"/sandbox/aadhaar-{t.key}.png"}
            for t in TEST_IDENTITIES]
