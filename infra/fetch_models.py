"""Download the OpenCV face models at image build time and verify their checksums."""
import hashlib
import sys
import urllib.request
from pathlib import Path

BASE = "https://github.com/opencv/opencv_zoo/raw/main/models"
MODELS = {
    "face_detection_yunet_2023mar.onnx": (f"{BASE}/face_detection_yunet/face_detection_yunet_2023mar.onnx",
                                          "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4"),
    "face_recognition_sface_2021dec.onnx": (f"{BASE}/face_recognition_sface/face_recognition_sface_2021dec.onnx",
                                            "0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79"),
}

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
for name, (url, sha) in MODELS.items():
    data = urllib.request.urlopen(url, timeout=120).read()  # noqa: S310 (fixed https URL)
    if hashlib.sha256(data).hexdigest() != sha:
        raise SystemExit(f"Checksum mismatch for {name}")
    (out / name).write_bytes(data)
    print("fetched", name, len(data))
