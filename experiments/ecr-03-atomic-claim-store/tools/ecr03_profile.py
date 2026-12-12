"""ECR-03 profile composer.

Composes the same overlay the BM02/ECR runners use, with one addition: for
condition B only, a second plugin row mounts the experimental atomic claim store
alongside the unmodified VisReach product row.

Single-variable enforcement
---------------------------
The VisReach row is produced by `bm02_profile._visureach_row`, used unchanged, so
the product row for A and B is byte-identical (same entry, same config, same
experimentCondition "C"). The only profile difference is the extra claim-store
row in B. No visual measurement, sampling, indexing or evidence-delivery code is
touched: the claim store lives in its own module and its own row.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path("<local-path>")))

import bm02_profile as base  # noqa: E402

ROOT = Path("<local-path>")
CLAIM_TOOL_ENTRY = ROOT / "claimstore" / "claim_tools.mjs"
MEDIA_SHA256 = "9468eefac873f6c065b57c3f61f3d62ee89e35581881eedafb00c15092d72789"
MEDIA_FIRST_PTS = 3
MEDIA_LAST_PTS = 6910

CLAIM_TOOL_NAMES = [
    "claim_commit",
    "claim_query",
    "claim_get",
    "claim_revise",
    "claim_dependencies",
]


def claim_store_row(run_dir: Path) -> dict:
    """The experimental tool row. Read-only dependency on the product's own journal."""
    return {
        "id": "ecr03-claim-store",
        "name": CLAIM_TOOL_ENTRY.as_uri(),
        "config": {
            "study": "ECR-03",
            "role": "experimental_atomic_claim_store",
            "storeRoot": str(Path(run_dir) / "claim-store"),
            "journalRoot": str(Path(run_dir) / "cache" / "active-journal-v3"),
            "timeBase": "1/1000",
            "ptsMin": MEDIA_FIRST_PTS,
            "ptsMax": MEDIA_LAST_PTS,
            "videoSha256": MEDIA_SHA256,
            "tools": CLAIM_TOOL_NAMES,
        },
    }


def build_profile(
    condition: str,
    run_dir: Path,
    probe_script: Path | None = None,
    probe_config: dict | None = None,
) -> tuple[Path, Path, Path]:
    """Write `run_dir/profile.yml`; return (profile, temp dir, work dir)."""
    run_dir = Path(run_dir)
    run_dir.mkdir(parents=True, exist_ok=True)
    for name in ("cache", "data", "tmp", "work"):
        (run_dir / name).mkdir(exist_ok=True)

    rows = base._base_rows(run_dir)
    # Identical product row for A and B.
    rows.append({"insert": [base._visureach_row(run_dir)]})
    if condition == "B":
        rows.append({"insert": [claim_store_row(run_dir)]})
    elif condition != "A":
        raise ValueError(f"unsupported ECR-03 condition: {condition}")

    if probe_script is not None:
        rows.append(
            {
                "insert": [
                    {
                        "id": "ecr03-preflight-probe",
                        "name": Path(probe_script).as_uri(),
                        "config": probe_config or {},
                    }
                ]
            }
        )

    profile = run_dir / "profile.yml"
    profile.write_text(
        "".join("- " + json.dumps(row, ensure_ascii=False) + "\n" for row in rows),
        encoding="utf-8",
        newline="\n",
    )
    return profile, run_dir / "tmp", run_dir / "work"
