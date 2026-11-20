"""Draw the sandbox PAN and Aadhaar card specimens that testers upload during e-KYC.

They are deliberately plain and marked as specimens, so that they cannot pass for a real
government document. Needs Pillow and the DejaVu fonts (run it in WSL or Linux):

    python scripts/make_specimens.py
"""
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from app.integrations.identity import TEST_IDENTITIES  # noqa: E402

OUT = Path(__file__).resolve().parents[1] / "web" / "public" / "sandbox"
FONTS = Path("/usr/share/fonts/truetype/dejavu")
W, H = 1012, 638


def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(str(FONTS / ("DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf")), size)


def card(person, kind: str = "pan") -> Image.Image:
    img = Image.new("RGB", (W, H), "#f7f4ec")
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, W, 78], fill="#0f4c5c")
    d.text((32, 20), "SANDBOX SPECIMEN", font=font(30, True), fill="white")
    d.text((W - 32, 28), "NOT A GOVERNMENT DOCUMENT", font=font(20, True), fill="#ffd166", anchor="ra")
    d.text((32, 100), f"Advisly test identity card ({'PAN' if kind == 'pan' else 'Aadhaar'})", font=font(22), fill="#555")

    # Photo placeholder: a plain silhouette.
    d.rounded_rectangle([W - 252, 120, W - 40, 380], radius=10, outline="#999", width=3, fill="#e6e1d5")
    cx = W - 146
    d.ellipse([cx - 48, 160, cx + 48, 256], fill="#b9b2a2")
    d.pieslice([cx - 90, 270, cx + 90, 450], 180, 360, fill="#b9b2a2")

    dob = "/".join(reversed(person.date_of_birth.split("-")))
    if kind == "pan":
        fields = (("Name", person.name.upper()), ("Date of Birth", dob), ("Permanent Account Number", person.pan))
    else:
        gender = {"F": "Female", "M": "Male"}.get(person.gender, person.gender)
        fields = (("Name", person.name), ("DOB / Gender", f"{dob}  {gender}"),
                  ("Aadhaar number (masked)", f"XXXX XXXX {person.aadhaar[-4:]}"))
    y = 150
    for label, value in fields:
        d.text((32, y), label, font=font(22), fill="#555")
        d.text((32, y + 30), value, font=font(40, True), fill="#111")
        y += 120

    d.text((32, H - 52), "Fictional data for testing only. Valid only in the Advisly sandbox.", font=font(20), fill="#777")
    return img


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for person in TEST_IDENTITIES:
        for kind in ("pan", "aadhaar"):
            path = OUT / f"{kind}-{person.key}.png"
            card(person, kind).save(path, optimize=True)
            print("wrote", path)


if __name__ == "__main__":
    main()
