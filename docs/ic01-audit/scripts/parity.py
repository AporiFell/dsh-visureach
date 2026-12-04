"""Run IC-01 and the frozen Study implementations against identical real source clocks."""
import argparse
from pathlib import Path
import gzip
import json
import os
import shutil
import subprocess
import sys

from evidenweft_runtime import index_full_source, compute_relations, sample_references, time_pool, low_level_scan, probe_source, plan_dacf_gap
from evidenweft_runtime.resampling import native_inventory, resample_with_context


DIMENSIONS = sorted(f"D{i}" for i in range(1, 7))


def read(path):
    if path.suffix == ".gz":
        with gzip.open(path, "rt", encoding="utf-8") as data:
            return json.load(data)
    return json.loads(path.read_text(encoding="utf-8-sig"))


def write(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def study_relations(args, case, source):
    base = args.scratch / "cr04"
    old_bundle = base / "bundle" / case
    dst = args.out / "stage18" / case
    dst.mkdir(parents=True, exist_ok=True)
    for name in ("index.json", "catalog.json", "manifest.json", "wave.json"):
        shutil.copyfile(old_bundle / name, dst / name)
    cmd = [sys.executable, "-B", str(args.research / "research/stage18/candidate.py"), "relations",
           "--source", str(source), "--runtime", str(base / "runtime/plugin"),
           "--archive", str(base / "history"), "--output", str(dst), "--disable"]
    if case != "cr04-d-micro":
        cmd.append("spatial")
    with (dst / "run.log").open("w") as log:
        subprocess.run(cmd, check=True, stdout=log, stderr=subprocess.STDOUT, cwd=dst,
                       env=os.environ | {"PYTHONHASHSEED": "0", "OPENBLAS_NUM_THREADS": "1", "OMP_NUM_THREADS": "1"})
    return dst


def flat_nominations(data):
    return {d: [r for row in data["frames"] for r in row["nominations"] if r["dimension_id"] == d] for d in DIMENSIONS}


def pair_channels(sidecar):
    return {
        ch: {item["root"]: (item.get("R0", {}).get("measurements", []) if ch=="R0" else item["arms"].get(ch, []))
             for item in sidecar["comparisons"]} for ch in ("R0","R3","R4")
    }


def canonical(rows):
    return [json.dumps(v, sort_keys=True, separators=(",", ":")) for v in rows]


def parity(args):
    base = args.scratch / "cr04"
    report = {"nomination":{}, "relationships":{}, "resampling":{}, "reference_mix":{}, "dacf":{}}
    runtime = args.visureach
    stage22 = args.research / "research/cloud-cr06/results"
    for case in ("cr04-d-micro", "cr04-d-flash", "cr04-d-parallax", "cr04-d-boundary", "cr06-h-flat-interruption"):
        source_root = args.scratch / "cr06/new" if case.startswith("cr06") else base
        source = source_root / "media" / case / "source.mp4"
        fixture = read(stage22 / "rows" / f"{case}.json.gz")["origins"]
        dst = args.out / "candidate" / case
        dst.mkdir(parents=True, exist_ok=True)
        m = index_full_source(source, dst, runtime_root=runtime)
        assert m["video_sha256"] == fixture["sha256"]
        assert m["time_base"] == fixture["time_base"] and [x["pts"] for x in m["pool"]] == fixture["clock"]
        actual = flat_nominations(read(dst / "catalog.json"))
        archived = {d: sorted(canonical(fixture["nominations"][d])) for d in DIMENSIONS}
        equal = {d: sorted(canonical(actual[d])) == archived[d] for d in DIMENSIONS}
        address_sets = {d: set(r["frame_id"] for r in actual[d]) == set(r["frame_id"] for r in fixture["nominations"][d]) for d in DIMENSIONS}
        inv, hit = native_inventory(source, runtime_root=runtime, cache_dir=dst, version="audit", expected_sha=fixture["sha256"])
        frozen_rows = fixture["native"]
        pred = {}
        for d in DIMENSIONS:
            verdicts = [inv["points"][p]["properties"][d]["value"] == frozen_rows[str(p)]["properties"][d]["value"] for p in fixture["clock"]]
            roots = [inv["points"][p]["properties"][d]["roots"] == frozen_rows[str(p)]["properties"][d]["roots"] for p in fixture["clock"]]
            pred[d] = {"same_verdicts": sum(verdicts), "same_roots": sum(roots), "addresses": len(verdicts)}
        report["nomination"][case] = {"source_sha256": fixture["sha256"], "time_base": m["time_base"],
            "clock_count": len(fixture["clock"]), "complete_nomination_equivalent":equal,
            "address_set_equivalent":address_sets, "predicate_equivalence":pred}

        if case == "cr04-d-micro":
            outcomes = {}
            for d in DIMENSIONS:
                folder = args.out / "closed" / d
                index_full_source(source, folder, runtime_root=runtime, disabled_dimensions=[d])
                test = flat_nominations(read(folder / "catalog.json"))
                outcomes[d] = {"closed_count": len(test[d]), "other_dimensions_equal":
                               {k: sorted(canonical(test[k])) == sorted(canonical(actual[k])) for k in DIMENSIONS if k != d}}
            report["closed_dimensions"] = outcomes

        if case in ("cr04-d-micro","cr04-d-parallax"):
            study = study_relations(args, case, source)
            rel = compute_relations(source, dst, runtime_root=runtime)
            left, right = [read(p / "measurements.json.gz") for p in (study,dst)]
            old_channels, new_channels = pair_channels(left),pair_channels(right)
            arms = {}
            for ch in old_channels:
                x,y = old_channels[ch],new_channels[ch]
                assert set(x) == set(y)
                arms[ch] = {"frozen_rows":sum(map(len,x.values())), "actual_rows":sum(map(len,y.values())),
                            "exact_comparison_payloads":sum(x[r]==y[r] for r in x),
                            "comparison_roots":len(x)}
            routes_old, routes_new = [read(p / "routes.json") for p in (study,dst)]
            old_e, new_e = [{r["id"]:r for r in d["evolution"]} for d in (routes_old,routes_new)]
            report["relationships"][case] = {"receipt":rel, "arms":arms,
                "e_frozen":len(old_e), "e_actual":len(new_e),
                "e_exact":sum(old_e[k]==new_e[k] for k in old_e.keys() & new_e.keys()),
                "spatial_frozen_pts":len(routes_old["domains_by_pts"]), "spatial_actual_pts":len(routes_new["domains_by_pts"])}

        prior = read(args.research / "research/cloud-cr07/results/cases" / f"{case}.json.gz")
        frozen_mix = prior["plan"]
        ref = sample_references(inv["points"], {"D6":inv["nominations"]["D6"], "T":time_pool(inv["clock"])}, known_pts=frozen_mix["known"])
        report["reference_mix"][case] = {"centers_equal":ref["change_centers"]==frozen_mix["change_centers"],
                 "selection_equal": ref["sequence"] == frozen_mix["arms"]["reference_mix"]["pure"],
                 "all_reference_rows_equal":ref["references"]==[{k if k!="seed" else "seed_pts":v for k,v in x.items()}
                                                   for x in frozen_mix["reference_choices"]],
                 "coordinates":ref}
        if case in ("cr04-d-micro","cr04-d-flash"):
            order = {}
            for first,second in (("D2","D3"),("D3","D2")):
                rows = prior["orders"][first + "_then_" + second]
                first_run = resample_with_context(source, runtime_root=runtime, inventory=inv,
                    mode="B", target_dimension=first, context_pts=rows["initial"])
                sparse = resample_with_context(source, runtime_root=runtime, inventory=inv, mode="C",
                    target_dimension=second, previous_result=first_run)
                order[first+"→"+second] = {
                    "first_pts_exact":first_run["positive_pts"]==rows["first_pass"],
                    "sparse_pts_exact":sparse["positive_pts"]==rows["output"]["C_sparse"],
                    "sparse_n":len(sparse["positive_pts"]),
                    "unknown_exact":sparse["unknown_pts"]==rows["sparse_unknown_second"],
                }
            report["resampling"][case] = order
            stream, clock = probe_source(source)
            scan = low_level_scan(source, stream, clock)
            actual_gap = plan_dacf_gap(m, scan)
            frozen_gap = read(base / "gap" / case / "dacf.json")
            report["dacf"][case] = {"frozen":frozen_gap["scope"],"actual":actual_gap["scope_bounds_pts"],
                                   "roi_equal":frozen_gap["native_roi"]==actual_gap["native_roi"]}
        print(case, equal, flush=True)
        write(args.out / "parity.json", report)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    for key in ("research", "scratch", "visureach", "out"):
        parser.add_argument(key, type=Path)
    parity(parser.parse_args())
