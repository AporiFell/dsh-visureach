"""Strict parity check across A (frozen full), B (capability demand), and C (scope demand) on M02 & M08.

Checks BOTH missing and extra records on nominations, relation routes, raw comparisons,
spatial domains, cross-window evolution (E), CR-06 4-mode resampling (A/B/C/D),
PrediLoom dynamic weights, exact PTS/time_base clocks, and native PNG SHA-256 hashes.
"""
from __future__ import annotations

from collections import Counter
import gzip
import json
from pathlib import Path
import sys


def read_json(path: Path):
    opener = gzip.open if path.suffix == ".gz" else open
    with opener(path, "rt", encoding="utf-8") as fh:
        return json.load(fh)


def sig(record: object) -> str:
    return json.dumps(record, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def multiset_diff(expected: list, actual: list) -> dict:
    left, right = Counter(map(sig, expected)), Counter(map(sig, actual))
    missing = left - right
    extra = right - left
    return {
        "expected": sum(left.values()),
        "actual": sum(right.values()),
        "missing": sum(missing.values()),
        "extra": sum(extra.values()),
    }


def nominations(catalogue: dict, dims: list[str], bounds: list[int]) -> list[dict]:
    lo, hi = bounds
    return [
        {"pts": row["pts"], "time_base": row["time_base"], "frame": row["frame_id"], "reason": reason}
        for row in catalogue["frames"]
        if lo <= row["pts"] <= hi
        for reason in row["nominations"]
        if reason["dimension_id"] in dims
    ]


def overlap(pts: list[int], bounds: list[int]) -> bool:
    return pts[0] <= bounds[-1] and pts[-1] >= bounds[0]


def links(routes: dict, arms: list[str], bounds: list[int]) -> list[dict]:
    return list(
        {
            row["id"]: row
            for rows in routes["per_pts"].values()
            for row in rows
            if row["channel"] in arms and overlap(row["pts"], bounds)
        }.values()
    )


def domains(routes: dict, bounds: list[int]) -> list[dict]:
    return [
        r
        for p, group in routes["domains_by_pts"].items()
        if bounds[0] <= int(p) <= bounds[-1]
        for r in group
    ]


def evolution(routes: dict, bounds: list[int]) -> list[dict]:
    return [
        {k: v for k, v in row.items() if k not in ("catalogue_addresses", "catalogue_address_status")}
        for row in routes["evolution"]
        if overlap(row["pts"], bounds)
    ]


def raw_measurements(record: dict, arms: list[str], bounds: list[int]) -> list[dict]:
    return [
        {
            "pts": comp["pts"],
            "root": comp["root"],
            "mode": comp["modes"],
            "frames": comp["source_frame_ids"],
            "span_seconds": comp["span_seconds"],
            "channel": arm,
            "payload": (comp.get("R0") if arm == "R0" else comp["arms"].get(arm)),
            **({"reference": comp["reference"]} if arm == "R4" else {}),
        }
        for comp in record["comparisons"]
        if overlap(comp["pts"], bounds)
        for arm in arms
        if arm in comp["arms"] or (arm == "R0" and comp.get("R0") is not None)
    ]


def check_media(root: Path) -> dict:
    base = next((root / "A" / "cache").glob("observer-index-v5/*/routes.json")).parent
    base_frames, base_links, base_raw = (
        read_json(base / name) for name in ("catalog.json", "routes.json", "measurements.json.gz")
    )
    base_seq = read_json(root / "A" / "sequence.json")
    base_out = read_json(root / "A" / "outputs.json")

    resampling_fields = [
        "carrier_pts",
        "selected_pts",
        "positive_pts",
        "unknown_pts",
        "failed_pts",
        "retained_pts",
        "new_pts",
        "carrier_weight",
    ]
    report: dict = {
        "video": base_seq["video"],
        "video_sha": base_seq["video_sha"],
        "source_frames": base_seq["source_frames"],
    }

    for arm in ("B", "C"):
        run = root / arm
        seq = read_json(run / "sequence.json")
        out = read_json(run / "outputs.json")
        clock_ok = seq["clock"] == base_seq["clock"]
        sha_ok = seq["pictureHashes"] == base_seq["pictureHashes"]

        snapshots = []
        for receipt in sorted((run / "cache").glob("observer-index-v5/*/requests/*/complete.json")):
            packet = read_json(receipt)
            snap: dict = {"receipt": receipt.parent.name}
            if "catalogue" in packet:
                scope = packet["catalogue"]["coverage"]
                dims, bounds = scope["capabilities"], scope["requested_pts"]
                snap["nominations"] = multiset_diff(
                    nominations(base_frames, dims, bounds),
                    nominations(read_json(receipt.parent / "catalog.json"), dims, bounds),
                )
                snap["catalogue_scope"] = bounds
                snap["dimensions"] = dims
            if "relations" in packet:
                scope = packet["relations"]["coverage"]
                channels, bounds = scope["capabilities"], scope["requested_pts"]
                actual = read_json(receipt.parent / "routes.json")
                actual_raw = read_json(receipt.parent / "measurements.json.gz")
                snap["relation_routes"] = multiset_diff(
                    links(base_links, channels, bounds),
                    links(actual, channels, bounds),
                )
                snap["raw_measurements"] = multiset_diff(
                    raw_measurements(base_raw, channels, bounds),
                    raw_measurements(actual_raw, channels, bounds),
                )
                if "spatial" in channels:
                    snap["spatial"] = multiset_diff(
                        domains(base_links, bounds),
                        domains(actual, bounds),
                    )
                if "E" in channels:
                    snap["evolution"] = multiset_diff(
                        evolution(base_links, bounds),
                        evolution(actual, bounds),
                    )
                snap["relation_scope"] = bounds
                snap["channels"] = channels
            snapshots.append(snap)

        resampling = {
            label: {k: base_out[label][k] == out[label][k] for k in resampling_fields}
            for label in ("resample_A", "resample_B", "resample_C", "resample_D")
        }
        ref_equal = (
            base_out.get("reference", {}).get("sequence") == out.get("reference", {}).get("sequence")
            and base_out.get("reference", {}).get("change_centers") == out.get("reference", {}).get("change_centers")
        )
        weight_equal = (
            base_out["pl_measure"]["dynamic_attribute_matrix"]["D2"]["D2"]
            == out["pl_measure"]["dynamic_attribute_matrix"]["D2"]["D2"]
        )
        figure_equal = (
            base_out.get("figure", {}).get("figure2") == out.get("figure", {}).get("figure2")
            and base_out.get("figure", {}).get("figure1", {}).get("I")
            == out.get("figure", {}).get("figure1", {}).get("I")
        )
        amr_scope_equal = (
            base_out.get("amr_scope", {}).get("amr", {}).get("candidate_pts")
            == out.get("amr_scope", {}).get("amr", {}).get("candidate_pts")
        )
        amr_refine_equal = True
        if "amr_refine" in base_out and "amr_refine" in out:
            amr_refine_equal = (
                base_out["amr_refine"].get("stops") == out["amr_refine"].get("stops")
                and len(base_out["amr_refine"].get("children", []))
                == len(out["amr_refine"].get("children", []))
            )

        report[arm] = {
            "exact_clock": clock_ok,
            "original_sha_match": sha_ok,
            "snapshots": snapshots,
            "snapshot_count": len(snapshots),
            "resampling": resampling,
            "reference_sample_equal": ref_equal,
            "weight_exact": weight_equal,
            "figure_equal": figure_equal,
            "amr_scope_equal": amr_scope_equal,
            "amr_refine_equal": amr_refine_equal,
        }

    report["all_scoped_sets_equal"] = all(
        report[a]["exact_clock"]
        and report[a]["original_sha_match"]
        and report[a]["snapshot_count"] > 0
        and all(
            not stats["missing"] and not stats["extra"]
            for snap in report[a]["snapshots"]
            for stats in snap.values()
            if isinstance(stats, dict) and "missing" in stats
        )
        for a in ("B", "C")
    )
    report["all_derived_equal"] = all(
        report[a]["weight_exact"]
        and report[a]["reference_sample_equal"]
        and report[a]["figure_equal"]
        and report[a]["amr_scope_equal"]
        and report[a]["amr_refine_equal"]
        and all(all(f.values()) for f in report[a]["resampling"].values())
        for a in ("B", "C")
    )
    report["passed"] = report["all_scoped_sets_equal"] and report["all_derived_equal"]
    return report


def main() -> None:
    target = Path(sys.argv[1])
    out_file = Path(sys.argv[2]) if len(sys.argv) > 2 else None
    rep = check_media(target)
    text = json.dumps(rep, indent=2, ensure_ascii=False) + "\n"
    if out_file:
        out_file.write_text(text, encoding="utf-8")
    else:
        print(text, end="")
    assert rep["passed"], f"Parity check failed for {target}"


if __name__ == "__main__":
    main()
