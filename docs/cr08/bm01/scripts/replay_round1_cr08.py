"""Offline deterministic replay of Pilot Round 1 B & C trajectories under frozen A vs integrated CR-08 C.

Zero LLM calls: extracts deterministic tool sequences from D:/vbm01/runs/*__[BC]/result.json,
remaps session handles dynamically via replay_round1_worker.mjs, runs both frozen baseline
and CR-08 demandScope='scope' inside Win32 Job Objects, and quantifies unrequested vs
actually-needed visual computation alongside timing, CPU, memory, cache, and PNG parity.
"""
from __future__ import annotations

from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import run_cr08_bm01_benchmark as bench  # noqa: E402

WORKER_JS = Path(__file__).resolve().parent / "replay_round1_worker.mjs"
RUNS_DIR = Path("D:/vbm01/runs")
REPLAY_ROOT = Path("D:/vbm01/cr08_replay")

ROUND1_BC_RUNS = [
    "T03_micro_transient__B",
    "T03_micro_transient__C",
    "T04_before_after_occlusion__B",
    "T04_before_after_occlusion__C",
    "T06_pan_vs_local__B",
    "T06_pan_vs_local__C",
    "T08_long_localization__B",
    "T08_long_localization__C",
]


def load_trace(run_id: str) -> dict:
    run_dir = RUNS_DIR / run_id
    data = json.loads((run_dir / "result.json").read_text(encoding="utf-8"))
    calls = []
    for call, res in zip(data["calls"], data["tool_results"]):
        txt = str(res.get("text") or "")
        calls.append(
            {
                "name": call["name"],
                "arguments": call["arguments"],
                "step": call.get("step"),
                "old_text": txt,
                "old_error": bool(res.get("error")) or txt.startswith("Error:"),
            }
        )
    saved_hashes = []
    for img in data.get("images", []):
        if isinstance(img, dict):
            if img.get("sha256"):
                saved_hashes.append(img["sha256"])
            elif img.get("path") and Path(img["path"]).is_file():
                with Path(img["path"]).open("rb") as fh:
                    saved_hashes.append(hashlib.file_digest(fh, "sha256").hexdigest())
    return {
        "run_id": run_id,
        "task_id": data["task_id"],
        "condition": data["condition"],
        "source_frames": None,
        "historical_wall_seconds": data.get("wall_seconds"),
        "historical_image_count": len(data.get("images", [])),
        "historical_saved_hashes": saved_hashes,
        "calls": calls,
    }


def analyze_demand_work(cache_dir: Path) -> dict:
    units = []
    dim_pts: dict[str, set[int]] = {}
    rel_pts: dict[str, set[int]] = {}
    wave_pts: set[int] = set()
    stage_totals: Counter = Counter()

    clock_path = next(cache_dir.glob("observer-index-v5/*/clock.json"), None)
    if clock_path:
        clock_obj = json.loads(clock_path.read_text(encoding="utf-8"))
        source_frames = len(clock_obj["clock"]) if isinstance(clock_obj, dict) and "clock" in clock_obj else len(clock_obj)
    else:
        source_frames = 0
    rgb24_rasters = sum(1 for p in cache_dir.glob("observer-index-v5/*/rgb24/*.raw") if p.is_file())

    receipts = sorted(cache_dir.glob("observer-index-v5/*/requests/*/complete.json"))
    for req_complete in receipts:
        key = req_complete.parent.name
        pkt = json.loads(req_complete.read_text(encoding="utf-8"))
        for kind in ("catalogue", "relations", "wave"):
            if kind not in pkt:
                continue
            entry = pkt[kind]
            cov = entry.get("coverage", {})
            caps = cov.get("capabilities", [])
            pts = cov.get("output_pts", [])
            sc = entry.get("stage_counts") or {}
            for sk, sv in sc.items():
                if isinstance(sv, (int, float)):
                    stage_totals[sk] += sv
            if kind == "catalogue":
                for d in caps:
                    dim_pts.setdefault(d, set()).update(pts)
            elif kind == "relations":
                for r in caps:
                    rel_pts.setdefault(r, set()).update(pts)
            elif kind == "wave":
                wave_pts.update(pts)
            units.append(
                {
                    "key": key,
                    "kind": kind,
                    "capabilities": caps,
                    "frames": len(pts),
                    "stage_counts": sc,
                }
            )

    dim_frames_computed = sum(len(v) for v in dim_pts.values())
    rel_frames_computed = sum(len(v) for v in rel_pts.values())
    wave_frames_computed = len(wave_pts)

    full_dim_budget = 6 * source_frames if source_frames else 0
    full_rel_budget = 6 * source_frames if source_frames else 0
    full_total_budget = full_dim_budget + full_rel_budget + source_frames
    actual_total = dim_frames_computed + rel_frames_computed + wave_frames_computed

    return {
        "source_frames": source_frames,
        "rgb24_raw_rasters": rgb24_rasters,
        "rgb24_decoded_fraction": round(rgb24_rasters / source_frames, 4) if source_frames else None,
        "request_receipts": len(receipts),
        "dimensions_computed": sorted(dim_pts.keys()),
        "dimension_frames_by_dim": {d: len(v) for d, v in sorted(dim_pts.items())},
        "relations_computed": sorted(rel_pts.keys()),
        "relation_frames_by_arm": {r: len(v) for r, v in sorted(rel_pts.items())},
        "dimension_frame_evals": dim_frames_computed,
        "relation_frame_evals": rel_frames_computed,
        "wave_frame_evals": wave_frames_computed,
        "total_capability_frame_evals": actual_total,
        "full_precompute_capability_frame_evals": full_total_budget,
        "avoided_capability_frame_evals": max(0, full_total_budget - actual_total),
        "avoided_fraction": round(1.0 - (actual_total / full_total_budget), 4) if full_total_budget else None,
        "stage_counts_sum": dict(stage_totals),
        "units": units,
    }


def first_original_ms(receipts: list[dict]) -> float | None:
    acc = 0.0
    for r in receipts:
        acc += float(r["ms"])
        if r["tool"] in ("delivery_request", "source_resample") and r["attachments"] > 0:
            return round(acc, 2)
    return None


def run_replay_arm(trace: dict, trace_file: Path, arm: str, hook_dir: Path) -> dict:
    run_id = trace["run_id"]
    target = REPLAY_ROOT / run_id / arm
    bench.force_rmtree(target)
    target.mkdir(parents=True, exist_ok=True)
    proc_log = target / "processes.jsonl"

    if arm == "frozen_full":
        plugin, site, py, rmode = bench.FROZEN_PLUGIN, "NONE", bench.FROZEN_PYTHON, "A"
        env_extra = {
            "EVIDENWEFT_PATH": str(bench.FROZEN_EVIDENWEFT),
            "PREDILOOM_PATH": str(bench.FROZEN_PREDILOOM),
        }
    else:
        plugin, site, py, rmode = bench.CR08_PLUGIN, str(bench.CR08_SITE), bench.CR08_PYTHON, "C"
        env_extra = {}

    env = os.environ | env_extra | {
        "CR08_PROCESS_LOG": str(proc_log),
        "CR08_REAL_FFPROBE": shutil.which("ffprobe") or "ffprobe",
        "PYTHONPATH": str(hook_dir) + (os.pathsep + os.environ["PYTHONPATH"] if os.environ.get("PYTHONPATH") else ""),
    }
    cmd = [
        str(bench.NODE_EXE),
        str(WORKER_JS),
        str(plugin),
        site,
        str(py),
        str(trace_file),
        str(target),
        rmode,
    ]
    job_metrics = bench.run_in_job(cmd, env, target / "tool-run.log", timeout=1200)
    rep = json.loads((target / "replay_result.json").read_text(encoding="utf-8"))
    procs = bench.summarize_processes(proc_log)
    cache = bench.summarize_cache(target / "cache")
    demand_work = analyze_demand_work(target / "cache") if arm == "cr08_demand" else None
    hist_errs = sum(1 for r in rep["receipts"] if r["old_had_error"])
    new_errs = sum(1 for r in rep["receipts"] if r["is_error"])
    vts_fixed = [
        r for r in rep["receipts"] if r["tool"] == "video_text_search" and r["old_had_error"] and not r["is_error"]
    ]
    cache_hits = sum(1 for r in rep["receipts"] if r.get("cache_hit") is True)
    cache_misses = sum(1 for r in rep["receipts"] if r.get("cache_hit") is False)
    return {
        "metrics": job_metrics,
        "processes": procs,
        "cache": cache,
        "first_original_ms": first_original_ms(rep["receipts"]),
        "total_ms": rep["total_ms"],
        "calls_replayed": rep["calls_replayed"],
        "images_delivered": rep["images_delivered"],
        "picture_hashes": rep["picture_hashes"],
        "old_errors": hist_errs,
        "replay_errors": new_errs,
        "error_deltas": [
            {
                "index": r["index"],
                "tool": r["tool"],
                "old_had_error": r["old_had_error"],
                "replay_error": r["is_error"],
                "error_text": r["error_text"],
            }
            for r in rep["receipts"]
            if r["old_had_error"] != r["is_error"]
        ],
        "video_text_search_fixed_count": len(vts_fixed),
        "cache_hits": cache_hits,
        "cache_misses": cache_misses,
        "demand_work": demand_work,
    }


def main() -> None:
    REPLAY_ROOT.mkdir(parents=True, exist_ok=True)
    hook_dir = REPLAY_ROOT / "_pyhook"
    bench.write_subprocess_hook(hook_dir)

    selected = sys.argv[1:] if len(sys.argv) > 1 else ROUND1_BC_RUNS
    summary_path = REPLAY_ROOT / "replay_summary.json"
    summary = (
        json.loads(summary_path.read_text(encoding="utf-8"))
        if (len(sys.argv) > 1 and summary_path.exists())
        else {"paid_model_calls": 0, "runs": {}}
    )

    for run_id in selected:
        trace = load_trace(run_id)
        trace_file = REPLAY_ROOT / f"{run_id}_trace.json"
        trace_file.write_text(json.dumps(trace, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"[{run_id}] Replaying {len(trace['calls'])} calls under frozen_full vs cr08_demand...", flush=True)
        frozen_res = run_replay_arm(trace, trace_file, "frozen_full", hook_dir)
        cr08_res = run_replay_arm(trace, trace_file, "cr08_demand", hook_dir)
        img_hash_match = frozen_res["picture_hashes"] == cr08_res["picture_hashes"]
        dw = cr08_res["demand_work"] or {}
        print(
            f"  -> frozen={frozen_res['total_ms']}ms (1st_orig={frozen_res['first_original_ms']}ms, "
            f"rasters={frozen_res['processes']['by_kind'].get('analysis_raster', 0)}, "
            f"cache={round(frozen_res['cache']['total_bytes']/1048576, 2)}MB) | "
            f"cr08={cr08_res['total_ms']}ms (1st_orig={cr08_res['first_original_ms']}ms, "
            f"rasters={cr08_res['processes']['by_kind'].get('analysis_raster', 0)}, "
            f"cache={round(cr08_res['cache']['total_bytes']/1048576, 2)}MB) | "
            f"avoided={round(100*(dw.get('avoided_fraction') or 0), 1)}% png_match={img_hash_match}",
            flush=True,
        )
        summary["runs"][run_id] = {
            "task_id": trace["task_id"],
            "condition": trace["condition"],
            "historical_wall_seconds": trace["historical_wall_seconds"],
            "historical_image_count": trace["historical_image_count"],
            "frozen_full": frozen_res,
            "cr08_demand": cr08_res,
            "image_hash_parity_between_replays": img_hash_match,
        }
        summary_path.write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    print(f"Saved {summary_path}")


if __name__ == "__main__":
    main()
