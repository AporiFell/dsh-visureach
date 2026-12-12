"""ECR-03 runner: deterministic engineering preflight, then exactly two real runs.

Protocol (task §7, §8):
  1. `--preflight`  zero paid model calls. Runs the A and B profiles, asserts the
     tool surfaces, and executes the whole §7 matrix through the real host tool
     path. Nothing paid may start unless both conditions pass.
  2. `--run`        exactly two observations in the frozen order A -> B. No
     third run, no replacement, no adoption preflight.

Frozen identity:
  media   M09_real_bottle_flip  sha256 9468eef...72789  6.91 s
  task    T09_real_bottle_flip  verbatim
  route   deepseek-account / deepseek-flash / max / 32768
"""
from __future__ import annotations

import json
import sys
import time
from collections import Counter
from decimal import Decimal
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(Path("<local-path>")))
sys.path.insert(0, str(HERE))

import bm02_profile as bm02_profile  # noqa: E402
import bm02_runner as runner  # noqa: E402
import ecr03_profile as profile_mod  # noqa: E402

BATCH_ROOT = Path("<local-path>")

runner.BM02_ROOT = BATCH_ROOT
runner.RUNS_ROOT = BATCH_ROOT / "runs"
runner.PREFLIGHT_ROOT = BATCH_ROOT / "preflight"
runner.RUN_INDEX = BATCH_ROOT / "RUN_INDEX.json"
runner.LOG_DIR = BATCH_ROOT / "logs"

runner.MEDIA = BATCH_ROOT / "media" / "bm01_real_bottle_flip.webm"
runner.MEDIA_SHA256 = "9468eefac873f6c065b57c3f61f3d62ee89e35581881eedafb00c15092d72789"
runner.MEDIA_DURATION_S = 6.91
runner.MEDIA_FRAME_COUNT = 208
runner.MEDIA_FIRST_PTS = 3

runner.TASKS = ["T09_real_bottle_flip"]
runner.TASK_MANIFEST_EXTRACT = BATCH_ROOT / "tools" / "ecr03_tasks.json"
runner.TASK_ROUND_SHIFT = {"T09_real_bottle_flip": 0}
runner.PRODUCTS = ["A", "B"]
runner.PREFLIGHT_PROBE = BATCH_ROOT / "tools" / "ecr03_preflight_probe.mjs"

# Patch the shared profile module's builder only: the product row itself comes
# from bm02_profile._visureach_row unchanged, so A and B mount one identical
# VisReach row and differ only by the claim-store row.
bm02_profile.build_profile = profile_mod.build_profile

PRODUCT_LABELS = {
    "A": "VisuReach CP04 (ECR-03 condition A: unmodified baseline)",
    "B": "VisuReach CP04 (ECR-03 condition B: + atomic claim store)",
}
PRODUCT_VERSION = "0.7.0-rc.3 / EvidenWeft 0.7.0rc3 / PrediLoom 0.4.0rc1"
for _condition, _label in PRODUCT_LABELS.items():
    bm02_profile.PRODUCTS[_condition] = {"label": _label, "version": PRODUCT_VERSION}

ADDENDUM = (BATCH_ROOT / "protocols" / "condition_b_addendum.md").read_text(encoding="utf-8")
FORMAL_SEQUENCE = ["A", "B"]
RUN_IDS = {"A": "T09_real_bottle_flip__A__R1", "B": "T09_real_bottle_flip__B__R1"}


def formal_plan() -> list[dict]:
    return [
        {
            "run_id": RUN_IDS[condition],
            "task_id": "T09_real_bottle_flip",
            "condition": condition,
            "round": 1,
        }
        for condition in FORMAL_SEQUENCE
    ]


runner.ordered_plan = formal_plan


def prompt_for(task: dict, common: str, condition: str) -> str:
    base = runner.build_prompt(task, common)
    return base if condition == "A" else base + "\n\n" + ADDENDUM


# --------------------------------------------------------------------------
# 1. engineering preflight
# --------------------------------------------------------------------------
def preflight_one(task_id: str, condition: str) -> dict:
    """Deterministic preflight for one condition; zero model calls permitted."""
    run_dir = runner.PREFLIGHT_ROOT / f"{task_id}__{condition}"
    runner.force_rmtree(run_dir)
    out_file = run_dir / "probe_result.json"
    probe_config = {
        "taskId": task_id,
        "condition": condition,
        "product": bm02_profile.PRODUCTS[condition]["label"],
        "videoPath": str(runner.MEDIA),
        "work": str(run_dir / "work"),
        "out": str(out_file),
        "runDir": str(run_dir),
        "samplePts": runner.MEDIA_FIRST_PTS,
        "route": runner.ROUTE,
        "mediaDurationS": runner.MEDIA_DURATION_S,
        "mediaSha256": runner.MEDIA_SHA256,
        "timeBase": "1/1000",
        "ptsMin": runner.MEDIA_FIRST_PTS,
        "ptsMax": profile_mod.MEDIA_LAST_PTS,
    }
    profile, temp, work = profile_mod.build_profile(condition, run_dir, runner.PREFLIGHT_PROBE, probe_config)
    host = runner.RunTransport(run_dir, profile, temp)
    monitor = runner.ProcessTreeMonitor(host.proc.pid).start()
    usage: Counter = Counter()
    stop: dict = {"kind": "not_started"}
    try:
        host.result(host.send("initialize", runner.ROUTE | {"cwd": str(work)}), 240)
        call = host.send(
            "session/prompt",
            {
                "sessionId": host.session,
                "contentBlocks": [
                    {"type": "text", "text": f"ECR-03 zero-paid engineering preflight: {task_id} / {condition}"}
                ],
            },
        )
        deadline = time.monotonic() + 600
        end = None
        while True:
            msg = host.receive(deadline)
            if msg.get("id") == call and "error" in msg:
                raise RuntimeError(str(msg["error"]))
            params = msg.get("params", {})
            if params.get("sessionId") != host.session:
                continue
            if msg.get("method") == "session.event":
                event = params["event"]
                if event.get("type") == "assistant/message":
                    data = event.get("data") or {}
                    for key, value in (data.get("usage") or {}).items():
                        if isinstance(value, int) and not isinstance(value, bool):
                            usage[key] += value
                if event.get("type") == "turn/end":
                    end = (event.get("data") or {}).get("reason")
            if msg.get("method") == "session.status" and params.get("status") == "idle" and end:
                stop = end
                break
    except (RuntimeError, ValueError, OSError, TimeoutError) as error:
        stop = {"kind": "technical_failure", "detail": str(error)}

    # The probe writes its report when its own deterministic work is done. Wait
    # for that report rather than closing the host the instant the turn settles.
    deadline = time.monotonic() + 600
    while time.monotonic() < deadline:
        if out_file.exists():
            try:
                probe = runner.read_json(out_file)
            except (ValueError, OSError):
                probe = {}
            if probe.get("finish") in ("passed", "failed"):
                break
        time.sleep(0.5)
    resources = monitor.stop()
    host.close(orderly=True)

    data = runner.read_json(out_file) if out_file.exists() else {"finish": "missing_report"}
    data["session_stop"] = stop
    data["resources"] = resources
    data["profile_sha256"] = runner.sha256_file(profile)
    data["usage_observed"] = dict(usage)
    runner.write_atomic(out_file, data)
    return data


def run_preflight() -> None:
    results = {}
    for condition in ("A", "B"):
        print(f"[PREFLIGHT] T09_real_bottle_flip / {condition} ...", flush=True)
        data = preflight_one("T09_real_bottle_flip", condition)
        results[condition] = data
        failed = [c for c in data.get("cases", []) if not c.get("passed")]
        print(
            f"  finish={data.get('finish')} paid={data.get('paid_model_requests')} "
            f"cases={len(data.get('cases', []))} failed={len(failed)} "
            f"tools={data.get('initial_surface', {}).get('tool_count')}",
            flush=True,
        )
        for case in failed:
            print(f"    FAIL {case['id']}: {case.get('error')}", flush=True)

    a, b = results["A"], results["B"]
    a_names = set(a.get("initial_surface", {}).get("tool_names", []))
    b_names = set(b.get("initial_surface", {}).get("tool_names", []))
    claim_tools = set(profile_mod.CLAIM_TOOL_NAMES)
    delta = {
        "only_in_B": sorted(b_names - a_names),
        "only_in_A": sorted(a_names - b_names),
        "claim_tools_in_A": sorted(a_names & claim_tools),
        "claim_tools_in_B": sorted(b_names & claim_tools),
        "unexpected_delta": sorted((b_names - a_names) - claim_tools),
    }
    surface_ok = (
        not delta["only_in_A"]
        and not delta["unexpected_delta"]
        and not delta["claim_tools_in_A"]
        and set(delta["claim_tools_in_B"]) == claim_tools
    )
    summary = {
        "generated_at": runner.now_iso(),
        "paid_model_requests": a.get("paid_model_requests", 0) + b.get("paid_model_requests", 0),
        "conditions": {
            condition: {
                "finish": data.get("finish"),
                "paid_model_requests": data.get("paid_model_requests"),
                "session_stop": data.get("session_stop"),
                "usage_observed": data.get("usage_observed"),
                "profile_sha256": data.get("profile_sha256"),
                "initial_surface": data.get("initial_surface"),
                "final_surface": data.get("final_surface"),
                "cases": data.get("cases"),
                "summary": data.get("summary"),
                "evidence_prep": data.get("evidence_prep"),
                "claim_operations": data.get("claim_operations"),
                "tool_calls_log": data.get("tool_calls_log"),
                "session_key": data.get("session_key"),
                "resources": data.get("resources"),
                "error": data.get("error"),
            }
            for condition, data in results.items()
        },
        "surface_delta": delta,
        "surface_delta_ok": surface_ok,
        "all_cases_passed": all(
            all(c.get("passed") for c in data.get("cases", [])) for data in results.values()
        ),
    }
    summary["engineering_preflight_passed"] = bool(
        summary["all_cases_passed"]
        and summary["surface_delta_ok"]
        and summary["paid_model_requests"] == 0
        and all(data.get("finish") == "passed" for data in results.values())
    )
    runner.write_atomic(BATCH_ROOT / "preflight" / "ENGINEERING_PREFLIGHT.json", summary)
    print(f"\nsurface delta: {json.dumps(delta, ensure_ascii=False)}")
    print(f"engineering preflight passed: {summary['engineering_preflight_passed']}")
    print(f"-> {BATCH_ROOT / 'preflight' / 'ENGINEERING_PREFLIGHT.json'}")
    if not summary["engineering_preflight_passed"]:
        raise SystemExit("ENGINEERING_FAIL: fix the store/tool contract before any paid run")


# --------------------------------------------------------------------------
# 2. the two real observations
# --------------------------------------------------------------------------
def dispatch_one(condition: str) -> dict:
    tasks, common = runner.load_tasks()
    rid = RUN_IDS[condition]
    prompt = prompt_for(tasks["T09_real_bottle_flip"], common, condition)
    (BATCH_ROOT / "logs" / f"{rid}.prompt.txt").write_text(prompt, encoding="utf-8", newline="\n")
    runner.update_index_entry(rid, status="running", started_at=runner.now_iso(), prompt_bytes=len(prompt.encode()))
    print(f"[RUN] {rid}  prompt_bytes={len(prompt.encode())}", flush=True)
    original = runner.run_id_for
    runner.run_id_for = lambda t, c, n, _rid=rid: _rid
    try:
        result = runner.run_one("T09_real_bottle_flip", condition, 1, prompt, Decimal("1.20"))
    finally:
        runner.run_id_for = original
    print(
        f"  -> state={result['state']} stop={result['stop']} calls={result['tool_calls']} "
        f"wall={result['wall_seconds']}s cny={result['peak_proxy_cny']:.4f}",
        flush=True,
    )
    return result


def run_pair(cap_cny: float, max_runs: int | None) -> None:
    gate = BATCH_ROOT / "preflight" / "ENGINEERING_PREFLIGHT.json"
    if not gate.exists():
        raise SystemExit("ABORT: engineering preflight report missing; run --preflight first")
    gate_data = json.loads(gate.read_text(encoding="utf-8"))
    if not gate_data.get("engineering_preflight_passed"):
        raise SystemExit("ABORT: ENGINEERING_FAIL; paid observation must not start")

    index = runner.load_index()
    runner.save_index(index)
    done = {e["run_id"] for e in index["plan"] if e["status"] == "completed"}
    spent = sum(float(e.get("peak_proxy_cny") or 0) for e in index["plan"] if e["status"] == "completed")
    executed = 0
    for item in formal_plan():
        if max_runs is not None and executed >= max_runs:
            print("[STOP] reached --max-runs", flush=True)
            return
        rid = item["run_id"]
        if rid in done:
            print(f"[SKIP] {rid} already completed; the frozen protocol does not allow replacement runs", flush=True)
            continue
        run_dir = runner.RUNS_ROOT / rid
        if (run_dir / "dispatch.json").exists() and not (run_dir / "result.json").exists():
            runner.update_index_entry(rid, status="interrupted", failure_reason="dispatch without result")
            continue
        if spent >= cap_cny:
            print(f"[STOP] cap reached CNY {spent:.4f}", flush=True)
            return
        try:
            result = dispatch_one(item["condition"])
            spent += float(result["peak_proxy_cny"])
            executed += 1
        except Exception as error:  # noqa: BLE001
            runner.update_index_entry(rid, status="failed", failure_reason=f"{type(error).__name__}: {error}")
            print(f"  !! runner fault: {error}", flush=True)
            raise


def main() -> None:
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--preflight", action="store_true")
    parser.add_argument("--run", action="store_true")
    parser.add_argument("--status", action="store_true")
    parser.add_argument("--max-runs", type=int, default=None)
    parser.add_argument("--cap-cny", type=float, default=4.0)
    args = parser.parse_args()
    for directory in (runner.RUNS_ROOT, runner.PREFLIGHT_ROOT, runner.LOG_DIR):
        directory.mkdir(parents=True, exist_ok=True)
    if args.status:
        runner.print_status()
    elif args.preflight:
        run_preflight()
    elif args.run:
        run_pair(args.cap_cny, args.max_runs)
    else:
        parser.error("choose --preflight, --run or --status")


if __name__ == "__main__":
    main()
