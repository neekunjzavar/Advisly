"""Face detection and recognition on this server, with OpenCV.

YuNet finds faces and SFace turns a face into a 128-number feature for comparison. Both are
small open models from the OpenCV model zoo, so images never leave the server.

Liveness uses a head-turn challenge: across a short burst of frames the person turns left, then
right. YuNet's landmarks give the nose's position between the eyes, which moves when a real head
turns. A printed or on-screen photo cannot do this: tilting it compresses the whole image evenly,
so the nose stays at the same place between the eyes. A replayed video of the person turning can
still pass, which is why a certified provider's liveness check is still needed in production.

When OpenCV or the model files are missing, `available()` is False and callers fall back.
"""
import logging
import math
from pathlib import Path

from ..config import get_settings

log = logging.getLogger(__name__)

DETECTOR = "face_detection_yunet_2023mar.onnx"
RECOGNISER = "face_recognition_sface_2021dec.onnx"
# OpenCV's published cosine threshold for SFace: at or above it, the faces are the same person.
SAME_PERSON = 0.363
MIN_FACE_SHARE = 0.04  # a face must fill at least this share of the frame's shorter side, squared
LIVENESS_MIN_FRAMES = 4
LIVENESS_MAX_FRAMES = 12
# How far the nose must move off the eyes' midpoint, as a share of the distance between the eyes,
# in each direction. About 12 degrees of head turn; a still face stays within about 0.05.
TURN = 0.12
_models: dict = {}


def _dir() -> Path:
    return Path(get_settings().face_models_dir)


def available() -> bool:
    try:
        import cv2  # noqa: F401
    except ImportError:
        return False
    return (_dir() / DETECTOR).exists() and (_dir() / RECOGNISER).exists()


def _decode(image: bytes):
    import cv2
    import numpy as np

    return cv2.imdecode(np.frombuffer(image, dtype=np.uint8), cv2.IMREAD_COLOR)


def _detector(width: int, height: int):
    import cv2

    det = _models.get("det")
    if det is None:
        det = cv2.FaceDetectorYN.create(str(_dir() / DETECTOR), "", (width, height), 0.8, 0.3, 5000)
        _models["det"] = det
    det.setInputSize((width, height))
    return det


def detect(image: bytes) -> list[dict]:
    """Faces found, largest first, each with its box and confidence."""
    img = _decode(image)
    if img is None:
        return []
    h, w = img.shape[:2]
    scale = 960 / max(h, w) if max(h, w) > 960 else 1.0
    if scale != 1.0:
        import cv2

        img = cv2.resize(img, (int(w * scale), int(h * scale)))
        h, w = img.shape[:2]
    _, faces = _detector(w, h).detect(img)
    found = []
    for f in faces if faces is not None else []:
        x, y, fw, fh = (float(v) for v in f[:4])
        found.append({"box": [x, y, fw, fh], "score": float(f[14]), "share": (fw * fh) / (min(w, h) ** 2),
                      "_raw": f, "_img": img})
    return sorted(found, key=lambda d: -d["share"])


def feature(image: bytes) -> list[float] | None:
    """SFace feature of the largest face, or None when there is no face."""
    import cv2

    faces = detect(image)
    if not faces:
        return None
    rec = _models.get("rec")
    if rec is None:
        rec = cv2.FaceRecognizerSF.create(str(_dir() / RECOGNISER), "")
        _models["rec"] = rec
    top = faces[0]
    aligned = rec.alignCrop(top["_img"], top["_raw"])
    return [float(v) for v in rec.feature(aligned).flatten()]


def yaw(face: dict) -> float:
    """Head turn from YuNet landmarks: the nose tip's offset from the eyes' midpoint, over the eye distance."""
    raw = face["_raw"]
    rx, ry, lx, ly, nx = (float(raw[i]) for i in (4, 5, 6, 7, 8))
    eyes = math.hypot(lx - rx, ly - ry) or 1.0
    return (nx - (rx + lx) / 2) / eyes


def liveness(frames: list[bytes]) -> dict:
    """Check a head-turn burst: one face in every frame, the same person throughout, turning both ways.

    Returns passed, a reason a person can act on, the turn range seen, and the most frontal frame's index.
    """
    yaws: list[float] = []
    first: list[float] | None = None
    for i, frame in enumerate(frames):
        faces = [f for f in detect(frame) if f["share"] >= MIN_FACE_SHARE]
        if len(faces) != 1:
            return {"passed": False, "reason": "Keep exactly one face in view for the whole check.", "frame": i}
        yaws.append(yaw(faces[0]))
        current = feature(frame)
        if current is None:
            return {"passed": False, "reason": "We lost sight of your face. Stay in view and try again.", "frame": i}
        if first is None:
            first = current
        elif similarity(first, current) < SAME_PERSON:
            return {"passed": False, "reason": "The face changed during the check. Only you should be in view.", "frame": i}
    low, high = min(yaws), max(yaws)
    frontal = min(range(len(yaws)), key=lambda i: abs(yaws[i]))
    turned_both = low <= -TURN and high >= TURN
    return {
        "passed": turned_both,
        "reason": "" if turned_both else "We did not see your head turn both ways. Turn slowly left, then right, as the prompt says.",
        "range": round(high - low, 3), "left": round(low, 3), "right": round(high, 3), "frontal": frontal,
        "frames": len(frames),
    }


def similarity(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b, strict=True))
    return dot / ((math.sqrt(sum(x * x for x in a)) or 1.0) * (math.sqrt(sum(y * y for y in b)) or 1.0))


def public(faces: list[dict]) -> list[dict]:
    return [{k: v for k, v in f.items() if not k.startswith("_")} for f in faces]
