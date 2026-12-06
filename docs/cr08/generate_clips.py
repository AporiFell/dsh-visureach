"""Deterministic public-domain CR-08 video, with no annotations consumed by tools."""

from pathlib import Path
import subprocess
import sys

import cv2
import numpy as np


def generate(path, scenario):
    rng = np.random.default_rng(7143 if scenario == "development" else 380451)
    width, height = 320, 180
    base = cv2.GaussianBlur(rng.integers(35, 218, (height, width, 3), dtype=np.uint8), (3, 3), 0.7)
    a = rng.integers(20, 239, (32, 32, 3), dtype=np.uint8)
    b = rng.integers(50, 230, (27, 27, 3), dtype=np.uint8)
    raw = bytearray()
    for i in range(50):
        frame = np.roll(base, shift=(i // 3, i // 9), axis=(0, 1)).copy()
        step = i % 25
        ax = 45 + step * 3
        bx = 209 - step * 2 if step < 14 else 181 + (step - 14) * 2
        frame[68:100, ax:ax+32] = a
        frame[78:105, bx:bx+27] = b
        if step in (9, 21):
            frame[23:32, 243:255] = (236, 248, 220)
        if scenario == "holdout" and step in (11, 12, 13):
            frame[65:110, 63:116] = np.uint8(87)
        raw.extend(frame.tobytes())
    # Real native frames straddle an absolute 30 s boundary and exercise a large source gap.
    expr = "PTS+if(gte(N,23),280,0)"
    if scenario == "holdout":
        expr += "+floor(N/3)+if(gte(N,23),-7,0)"
    subprocess.run([
        "ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgr24", "-framerate", "10",
        "-s", f"{width}x{height}", "-i", "-", "-vf", f"setpts='{expr}'", "-fps_mode", "passthrough",
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-video_track_timescale", "1000", str(path),
    ], input=raw, check=True)


if __name__ == "__main__":
    generate(Path(sys.argv[1]), sys.argv[2])
