"""Sandbox specimen ID cards, drawn for whoever is being verified.

They follow the look of the real cards, so a demo feels real: an Aadhaar-style card on white with a saffron band
at the top and a green one at the bottom, and a PAN-style card in blue with the number large across the middle.
They are deliberately not copies. They carry no national emblem, no UIDAI or Income Tax Department name or logo,
no hologram and no QR code, a faint SPECIMEN watermark runs across every card, and the footer says it is not a
government document. The numbers are fictional (Aadhaar in the 9999 test series). OCR reads them like any other
photo, so the card checks run for real against them.
"""
import io
import math
import random
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

W, H = 1012, 638  # the ID-1 card shape, 85.6 x 54 mm
FONT_DIRS = [Path("/usr/share/fonts/truetype/dejavu"), Path("/usr/share/fonts/dejavu"), Path("C:/Windows/Fonts")]


@lru_cache(maxsize=16)
def _font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    names = ["DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf", "arialbd.ttf" if bold else "arial.ttf"]
    for folder in FONT_DIRS:
        for name in names:
            if (folder / name).exists():
                return ImageFont.truetype(str(folder / name), size)
    return ImageFont.load_default(size=size)


def _mix(a: tuple[int, int, int], b: tuple[int, int, int], t: float) -> tuple[int, int, int]:
    return tuple(round(x + (y - x) * t) for x, y in zip(a, b, strict=True))  # type: ignore[return-value]


def _gradient(img: Image.Image, box: tuple[int, int, int, int], top: tuple[int, int, int], bottom: tuple[int, int, int],
              horizontal: bool = False) -> None:
    d = ImageDraw.Draw(img)
    x0, y0, x1, y1 = box
    span = (x1 - x0) if horizontal else (y1 - y0)
    for i in range(span):
        colour = _mix(top, bottom, i / max(1, span - 1))
        if horizontal:
            d.line([(x0 + i, y0), (x0 + i, y1)], fill=colour)
        else:
            d.line([(x0, y0 + i), (x1, y0 + i)], fill=colour)


def _guilloche(img: Image.Image, colour: tuple[int, int, int, int], seed: int, box: tuple[int, int, int, int] | None = None) -> None:
    """Fine wavy security lines, the kind printed behind the text on real cards. Faint, so OCR ignores them."""
    layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    x0, y0, x1, y1 = box or (0, 0, img.width, img.height)
    rng = random.Random(seed)
    for k in range(22):
        amp, freq, phase = 10 + rng.random() * 18, 0.008 + rng.random() * 0.012, rng.random() * math.tau
        base = y0 + (y1 - y0) * k / 22
        points = [(x, base + amp * math.sin(x * freq + phase) + 6 * math.sin(x * freq * 3.1 + phase * 2)) for x in range(x0, x1, 4)]
        d.line(points, fill=colour, width=1)
    img.paste(layer, (0, 0), layer)


def _rosette(img: Image.Image, centre: tuple[int, int], radius: int, colour: tuple[int, int, int, int]) -> None:
    """A decorative spirograph rosette. Not an emblem or seal of any authority."""
    layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    cx, cy = centre
    for ring in range(4):
        r = radius * (1 - ring * 0.18)
        points = []
        for step in range(721):
            t = step / 720 * math.tau
            rr = r * (0.9 + 0.1 * math.cos(12 * t + ring * 0.8))
            points.append((cx + rr * math.cos(t), cy + rr * math.sin(t)))
        d.line(points, fill=colour, width=1)
    img.paste(layer, (0, 0), layer)


def _watermark(img: Image.Image, text: str = "SPECIMEN", alpha: int = 30) -> None:
    """SPECIMEN, faint and diagonal across the whole card, so a print of it can never pass for a real card. Drawn under
    the text, like a card's printed background, so it never hides a detail from OCR or from a person."""
    tile = Image.new("RGBA", (W * 2, H * 2), (0, 0, 0, 0))
    d = ImageDraw.Draw(tile)
    font = _font(46, True)
    for row in range(0, H * 2, 120):
        for col in range(-200, W * 2, 360):
            d.text((col + (row // 120 % 2) * 180, row), text, font=font, fill=(90, 90, 90, alpha))
    tile = tile.rotate(24, resample=Image.BICUBIC)
    left, top = (tile.width - W) // 2, (tile.height - H) // 2
    tile = tile.crop((left, top, left + W, top + H))
    img.paste(tile, (0, 0), tile)


def _portrait(img: Image.Image, box: tuple[int, int, int, int], backdrop: tuple[int, int, int], figure: tuple[int, int, int],
              gender: str = "") -> None:
    """A drawn head-and-shoulders silhouette in the photo box. Deliberately not a face."""
    x0, y0, x1, y1 = box
    w, h = x1 - x0, y1 - y0
    photo = Image.new("RGB", (w, h), backdrop)
    _gradient(photo, (0, 0, w, h), _mix(backdrop, (255, 255, 255), 0.35), backdrop)
    d = ImageDraw.Draw(photo)
    cx = w // 2
    head = int(w * 0.24)
    if gender == "F":  # hair behind the head, falling to the shoulders
        hair = _mix(figure, (0, 0, 0), 0.3)
        d.rounded_rectangle([cx - head - 18, int(h * 0.15), cx + head + 18, int(h * 0.74)], radius=head + 10, fill=hair)
    d.ellipse([cx - head, int(h * 0.18), cx + head, int(h * 0.18) + head * 2 + 6], fill=figure)
    d.pieslice([cx - int(w * 0.48), int(h * 0.64), cx + int(w * 0.48), int(h * 1.35)], 180, 360, fill=figure)
    photo = photo.filter(ImageFilter.GaussianBlur(0.6))
    img.paste(photo, (x0, y0))
    ImageDraw.Draw(img).rectangle(box, outline=(150, 150, 150), width=2)


def _signature(d: ImageDraw.ImageDraw, x: int, y: int, name: str, colour: tuple[int, int, int]) -> None:
    """A loose pen scribble derived from the name: shaped like a signature, readable by nobody."""
    rng = random.Random(name)
    points, px = [], x
    for _ in range(26):
        px += rng.randint(7, 13)
        points.append((px, y + rng.randint(-14, 12)))
    d.line(points, fill=colour, width=3, joint="curve")
    d.line([(x + 8, y + 18), (px - 10, y + 14)], fill=colour, width=2)


def _dob(date_of_birth: str) -> str:
    return "/".join(reversed(date_of_birth.split("-")))


SAFFRON, GREEN, NAVY = (241, 120, 32), (19, 136, 8), (20, 44, 104)


def aadhaar_card(*, name: str, date_of_birth: str, aadhaar_last4: str, gender: str = "") -> Image.Image:
    img = Image.new("RGB", (W, H), (255, 255, 255))
    _gradient(img, (0, 120, W, H - 70), (255, 255, 255), (253, 247, 236))
    _guilloche(img, (241, 120, 32, 34), seed=7, box=(0, 120, W, H - 70))
    _rosette(img, (W - 170, 330), 120, (19, 136, 8, 40))
    _watermark(img)

    # Saffron band across the top, fading to white, with a thin green rule under it.
    _gradient(img, (0, 0, W, 110), SAFFRON, (252, 196, 120))
    d = ImageDraw.Draw(img)
    d.rectangle([0, 110, W, 116], fill=GREEN)
    d.text((40, 26), "SANDBOX SPECIMEN", font=_font(40, True), fill=(255, 255, 255))
    d.text((42, 72), "Identity card for testing  ·  Aadhaar-style layout", font=_font(20), fill=(255, 245, 230))
    d.text((W - 40, 30), "NOT A GOVERNMENT", font=_font(22, True), fill=(255, 255, 255), anchor="ra")
    d.text((W - 40, 60), "DOCUMENT", font=_font(22, True), fill=(255, 255, 255), anchor="ra")

    _portrait(img, (44, 160, 254, 420), (214, 226, 238), (124, 140, 160), gender)

    g = {"F": "FEMALE", "M": "MALE", "O": "OTHER"}.get(gender, gender.upper())
    d.text((290, 168), name, font=_font(40, True), fill=(20, 20, 20))
    d.text((290, 236), f"DOB: {_dob(date_of_birth)}", font=_font(32), fill=(30, 30, 30))
    if g:
        d.text((290, 290), g, font=_font(32), fill=(30, 30, 30))
    d.text((290, 352), "Issued for sandbox testing", font=_font(20), fill=(110, 110, 110))

    # The number large and centred, as on the real card; masked, the way an e-Aadhaar shows it.
    number = f"XXXX XXXX {aadhaar_last4}"
    d.text((W // 2, 478), number, font=_font(58, True), fill=(10, 10, 10), anchor="mm")
    d.line([(W // 2 - 260, 520), (W // 2 + 260, 520)], fill=(200, 40, 40), width=3)
    d.text((W // 2, 542), "Aadhaar number (masked)  ·  fictional", font=_font(19), fill=(110, 110, 110), anchor="mm")

    _gradient(img, (0, H - 70, W, H - 64), (220, 30, 40), (220, 30, 40))
    d.rectangle([0, H - 64, W, H], fill=GREEN)
    d.text((W // 2, H - 32), "Fictional data. Valid only in the Advisly sandbox. Not a government document.",
           font=_font(20, True), fill=(255, 255, 255), anchor="mm")
    return img


def pan_card(*, name: str, date_of_birth: str, pan: str) -> Image.Image:
    img = Image.new("RGB", (W, H), (205, 226, 246))
    _gradient(img, (0, 0, W, H), (214, 233, 250), (160, 196, 234), horizontal=True)
    _guilloche(img, (20, 44, 104, 30), seed=11)
    _rosette(img, (W - 175, 400), 125, (20, 44, 104, 34))
    _watermark(img)

    # Dark blue header.
    _gradient(img, (0, 0, W, 104), NAVY, (38, 84, 168), horizontal=True)
    d = ImageDraw.Draw(img)
    d.text((36, 22), "SANDBOX SPECIMEN", font=_font(36, True), fill=(255, 255, 255))
    d.text((38, 66), "Tax identity card for testing  ·  PAN-style layout", font=_font(19), fill=(206, 222, 248))
    d.text((W - 36, 26), "NOT A GOVERNMENT", font=_font(21, True), fill=(255, 214, 102), anchor="ra")
    d.text((W - 36, 56), "DOCUMENT", font=_font(21, True), fill=(255, 214, 102), anchor="ra")

    # Label and number on the left, as on the newer cards. The number sits on a plain strip, so nothing in the
    # background crosses it.
    d.text((40, 124), "Permanent Account Number Card", font=_font(24, True), fill=NAVY)
    strip = Image.new("RGBA", img.size, (0, 0, 0, 0))
    ImageDraw.Draw(strip).rounded_rectangle([30, 162, 400, 216], radius=8, fill=(255, 255, 255, 200))
    img.paste(strip, (0, 0), strip)
    d = ImageDraw.Draw(img)
    d.text((40, 172), pan, font=_font(34, True), fill=(12, 20, 40))  # 34px bold: what Tesseract reads every time

    _portrait(img, (40, 250, 230, 470), (226, 232, 240), (110, 126, 150))
    x = 266
    d.text((x, 252), "Name", font=_font(20), fill=(60, 74, 100))
    d.text((x, 278), name.upper(), font=_font(36, True), fill=(12, 20, 40))
    d.text((x, 344), "Date of Birth", font=_font(20), fill=(60, 74, 100))
    d.text((x, 370), _dob(date_of_birth), font=_font(34, True), fill=(12, 20, 40))

    # Signature box under the details, as on the card.
    d.rectangle([x, 436, x + 300, 496], outline=(90, 110, 150), width=1)
    _signature(d, x + 16, 462, name, (20, 40, 110))
    d.text((x, 502), "Signature", font=_font(18), fill=(60, 74, 100))

    d.rectangle([0, H - 58, W, H], fill=NAVY)
    d.text((W // 2, H - 29), "Fictional data. Valid only in the Advisly sandbox. Not a government document.",
           font=_font(20, True), fill=(255, 255, 255), anchor="mm")
    return img


def card(*, name: str, date_of_birth: str, pan: str = "", aadhaar_last4: str = "", gender: str = "", kind: str = "pan") -> Image.Image:
    if kind == "pan":
        return pan_card(name=name, date_of_birth=date_of_birth, pan=pan)
    return aadhaar_card(name=name, date_of_birth=date_of_birth, aadhaar_last4=aadhaar_last4, gender=gender)


def png(**fields) -> bytes:
    out = io.BytesIO()
    card(**fields).save(out, format="PNG", optimize=True)
    return out.getvalue()
