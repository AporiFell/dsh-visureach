"""Verify corpus integrity, manifest/lock separation, and same-endpoint byte identity."""
from __future__ import annotations

import hashlib
import json
import subprocess
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def extract_frame_rgb(video: Path, pts_seconds: float) -> np.ndarray:
    cmd = [
        "ffmpeg", "-v", "error", "-ss", f"{pts_seconds:.3f}", "-i", str(video),
        "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
    ]
    res = subprocess.run(cmd, capture_output=True, check=True)
    return np.frombuffer(res.stdout, dtype=np.uint8).astype(np.int16)


def main() -> None:
    manifest = json.loads((ROOT / "TASK_MANIFEST.json").read_text(encoding="utf-8"))
    lock = json.loads((ROOT / "EVALUATION_LOCK.json").read_text(encoding="utf-8"))

    assert manifest["sealed_truth_excluded"] is True
    assert lock["confidential_for_observers"] is True

    for sid, src in manifest["sources"].items():
        p = Path(src["file"])
        assert p.exists(), f"Missing source {sid}: {p}"
        actual_sha = sha256_file(p)
        assert actual_sha == src["sha256"], f"SHA mismatch for {sid}: {actual_sha} != {src['sha256']}"

    m_ids = [t["task_id"] for t in manifest["tasks"]]
    l_ids = list(lock["tasks"].keys())
    assert set(m_ids) == set(l_ids), f"Task mismatch: {set(m_ids) ^ set(l_ids)}"
    for t in manifest["tasks"]:
        assert t["source"] in manifest["sources"]
        assert t["source"] == lock["tasks"][t["task_id"]]["source"]

    v6 = Path(manifest["sources"]["M06_same_endpoints_a"]["file"])
    v7 = Path(manifest["sources"]["M07_same_endpoints_b"]["file"])
    for t_check in (0.0, 1.0, 18.5, 19.8):
        mae = float(np.abs(extract_frame_rgb(v6, t_check) - extract_frame_rgb(v7, t_check)).mean())
        assert mae < 0.5, f"Endpoint frame divergence at t={t_check}s: MAE={mae}"
    mid_mae = float(np.abs(extract_frame_rgb(v6, 12.0) - extract_frame_rgb(v7, 12.0)).mean())
    assert mid_mae > 5.0, f"Middle frame should differ: MAE={mid_mae}"

    print(f"Verified {len(manifest['sources'])} sources, {len(m_ids)} tasks, and M06/M07 endpoint identity (mid MAE={mid_mae:.2f}).")


if __name__ == "__main__":
    main()
