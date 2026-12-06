"""Compare entire scoped record sets against frozen A, including extras and boundary losses."""

from collections import Counter
import gzip
import json
from pathlib import Path
import sys


def read(path):
    opener = gzip.open if path.suffix == ".gz" else open
    with opener(path, "rt", encoding="utf-8") as file:
        return json.load(file)


def signature(record):
    return json.dumps(record, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def compare(expected, actual):
    left, right = Counter(map(signature, expected)), Counter(map(signature, actual))
    return {"expected": sum(left.values()), "actual": sum(right.values()),
            "missing": sum((left-right).values()), "extra": sum((right-left).values())}


def nominations(catalogue, dims, bounds):
    lo, hi = bounds
    return [
        {"pts": row["pts"], "time_base": row["time_base"], "frame": row["frame_id"], "reason": reason}
        for row in catalogue["frames"] if lo <= row["pts"] <= hi
        for reason in row["nominations"] if reason["dimension_id"] in dims
    ]


def overlap(pts, bounds):
    return pts[0] <= bounds[-1] and pts[-1] >= bounds[0]


def links(routes, arms, bounds):
    return list({
        row["id"]: row for rows in routes["per_pts"].values() for row in rows
        if row["channel"] in arms and overlap(row["pts"], bounds)
    }.values())


def domains(routes, bounds):
    return [r for p, group in routes["domains_by_pts"].items() if bounds[0] <= int(p) <= bounds[-1] for r in group]


def evolution(routes, bounds):
    return [
        {k: v for k, v in row.items() if k not in ("catalogue_addresses", "catalogue_address_status")}
        for row in routes["evolution"] if overlap(row["pts"], bounds)
    ]


def raw_measurements(record, arms, bounds):
    return [
        {"pts": compare["pts"], "root": compare["root"], "mode": compare["modes"],
         "frames": compare["source_frame_ids"], "span_seconds": compare["span_seconds"],
         "channel": arm, "payload": (compare.get("R0") if arm == "R0" else compare["arms"].get(arm)),
         **({"reference": compare["reference"]} if arm == "R4" else {})}
        for compare in record["comparisons"] if overlap(compare["pts"], bounds)
        for arm in arms if arm in compare["arms"] or arm == "R0" and compare.get("R0") is not None
    ]


def report(root):
    base = next((root / "A" / "cache").glob("observer-index-v5/*/routes.json")).parent
    baseline_frames, baseline_links, baseline_raw = (
        read(base / name) for name in ("catalog.json", "routes.json", "measurements.json.gz")
    )
    baseline_seq = read(root / "A" / "sequence.json")
    baseline_outputs = read(root / "A" / "outputs.json")
    result = {}
    for arm in "BC":
        run = root / arm
        sequence, outputs = read(run / "sequence.json"), read(run / "outputs.json")
        assert sequence["clock"] == baseline_seq["clock"]
        assert sequence["pictureHashes"] == baseline_seq["pictureHashes"]
        snapshots = []
        for receipt in sorted((run / "cache").glob("observer-index-v5/*/requests/*/complete.json")):
            packet = read(receipt)
            snapshot = {}
            if "catalogue" in packet:
                scope = packet["catalogue"]["coverage"]
                dims, bounds = scope["capabilities"], scope["requested_pts"]
                snapshot["nominations"] = compare(nominations(baseline_frames, dims, bounds),
                    nominations(read(receipt.parent / "catalog.json"), dims, bounds))
                snapshot["catalogue_scope"] = scope["requested_pts"]
                snapshot["dimensions"] = dims
            if "relations" in packet:
                scope = packet["relations"]["coverage"]
                channels, bounds = scope["capabilities"], scope["requested_pts"]
                actual = read(receipt.parent / "routes.json")
                actual_raw = read(receipt.parent / "measurements.json.gz")
                snapshot["relation_routes"] = compare(links(baseline_links, channels, bounds), links(actual, channels, bounds))
                snapshot["raw_measurements"] = compare(raw_measurements(baseline_raw, channels, bounds),
                                                       raw_measurements(actual_raw, channels, bounds))
                if "spatial" in channels:
                    snapshot["spatial"] = compare(domains(baseline_links, bounds), domains(actual, bounds))
                if "E" in channels:
                    snapshot["evolution"] = compare(evolution(baseline_links, bounds), evolution(actual, bounds))
                snapshot["relation_scope"], snapshot["channels"] = bounds, channels
            snapshots.append(snapshot)
        resampling = {}
        fields = ["carrier_pts","selected_pts","positive_pts","unknown_pts","failed_pts","retained_pts","new_pts","carrier_weight"]
        for label in ("resample_A","resample_B","resample_C","resample_D"):
            resampling[label] = {key: baseline_outputs[label][key] == outputs[label][key] for key in fields}
        expected_weight = baseline_outputs["pl_measure"]["dynamic_attribute_matrix"]["D2"]["D2"]
        actual_weight = outputs["pl_measure"]["dynamic_attribute_matrix"]["D2"]["D2"]
        result[arm] = {"snapshots":snapshots, "resampling":resampling, "weight_exact": expected_weight == actual_weight,
                       "exact_clock":True, "original_sha_match":True}
    result["all_scoped_sets_equal"] = all(
        not stats["missing"] and not stats["extra"] for a in "BC" for snapshot in result[a]["snapshots"]
        for stats in snapshot.values() if isinstance(stats, dict)
    )
    result["all_resampling_and_weight_equal"] = all(
        result[a]["weight_exact"] and all(all(fields.values()) for fields in result[a]["resampling"].values()) for a in "BC"
    )
    print(json.dumps(result, indent=2) + "\n", end="")
    assert result["all_scoped_sets_equal"] and result["all_resampling_and_weight_equal"]


if __name__ == "__main__":
    report(Path(sys.argv[1]))
