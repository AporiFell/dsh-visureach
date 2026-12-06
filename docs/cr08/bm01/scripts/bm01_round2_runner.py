"""VisuReach-BM01 Round 2 Coordinator (CR-08 scope mode + immediate incremental persistence).

Defaults to CR-08 demandScope='scope' (bm01/cr08-integrated@4257d80 + EvidenWeft@3661b42
+ frozen PrediLoom@9e21208) for A/B/C, identical dynamic disclosure for B & C (with
PrediLoom additionally active in C), and unmodified frozen P1 (0.8.3) / P2 (1.4.3).
Refuses paid model runs unless BOTH --run-approved and positive --cap-cny are given.
"""
from __future__ import annotations

import argparse
from collections import Counter
from decimal import Decimal
import json
import os
from pathlib import Path
import shutil
import stat
import sys
import time
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parent))
import bm01_runner as r1  # noqa: E402
from durable_receipts import ReceiptJournal, read_committed  # noqa: E402
from p224_research.agent import parse_events  # noqa: E402
from plugin_integration_20261124.dsh_compare import native_artifacts  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
LOCK = json.loads((ROOT / "RELEASE_CANDIDATE_LOCK.json").read_text(encoding="utf-8"))
MANIFEST = json.loads((ROOT / "TASK_MANIFEST.json").read_text(encoding="utf-8"))

CR08_VISUREACH_ENTRY = Path(LOCK["release_candidate"]["visureach"]["installed_entry"])
CR08_PYTHON = LOCK["release_candidate"]["prediloom"]["venv"]
PREFLIGHT_PROBE = Path(__file__).resolve().parent / "round2_preflight_probe.mjs"

RUNS_R2_ROOT = Path("D:/vbm01/runs_r2")
PREFLIGHT_ROOT = Path("D:/vbm01/cr08_accept/r2_preflight")
PREFLIGHT_SUMMARY = Path("D:/vbm01/cr08_accept/round2_preflight.json")
R2_SUMMARY_PATH = ROOT / "ROUND2_SUMMARY.json"
RUN_INDEX_PATH = ROOT / "RUN_INDEX.md"


def force_rmtree(path: Path) -> None:
    def _clear_ro(func, target, _exc):
        os.chmod(target, stat.S_IWRITE)
        func(target)

    if path.exists():
        shutil.rmtree(path, onexc=_clear_ro)


def build_round2_profile(
    condition: str,
    out: Path,
    probe_script: Path | None = None,
    probe_config: dict | None = None,
) -> tuple[Path, Path, Path]:
    out.mkdir(parents=True, exist_ok=True)
    cache, home, tmp, work = [out / name for name in ("cache", "data", "tmp", "work")]
    for p in (cache, home, tmp, work):
        p.mkdir(exist_ok=True)

    rows: list[dict] = [
        {"id": "plan-mode", "disabled": True},
        {"id": "llm-retry", "disabled": True},
        {"id": "attachment-local", "config": {"dshHome": str(home)}},
        {"id": "session-persistence-jsonl", "config": {"root": str(home / "sessions")}},
        {"id": "storage-json", "config": {"root": str(home / "storages")}},
    ]

    insert: list[dict] = []
    if condition in ("A", "B", "C"):
        # B & C share identical dynamic disclosure; A exposes only the 7 time-navigation tools.
        disclosure_mode = "static" if condition == "A" else "dynamic"
        plugin_cfg = {
            "cacheDir": str(cache),
            "pythonPath": CR08_PYTHON,
            "frameLimit": 0,
            "ic01": True,
            "fullSourceIndex": True,
            "demandScope": "scope",
            "sampleFps": 5,
            "purposeGate": True,
            "disclosureMode": disclosure_mode,
            "supportsDynamicRegistration": True,
            "experimentCondition": condition,
        }
        insert.append(
            {
                "id": f"bm01-cr08-visureach-{condition.lower()}",
                "name": CR08_VISUREACH_ENTRY.as_uri(),
                "config": plugin_cfg,
            }
        )
    elif condition == "P1":
        insert.append(
            {
                "id": "bm01-storyboard",
                "name": r1.STORYBOARD_ENTRY.as_uri(),
            }
        )
    elif condition == "P2":
        watch_data = out / "watch-data"
        ocr_models = watch_data / "models" / "ocr"
        ocr_models.mkdir(parents=True, exist_ok=True)
        bundled_ocr = Path("D:/vbm01/watch-venv/Lib/site-packages/rapidocr/models")
        if bundled_ocr.exists():
            for onnx in bundled_ocr.glob("*.onnx"):
                dst = ocr_models / onnx.name
                if not dst.exists():
                    shutil.copy2(onnx, dst)
        insert.append(
            {
                "id": "bm01-watch-skill-mcp",
                "name": r1.DSH_MCP_CLIENT_ENTRY.as_uri(),
                "config": {
                    "serverName": "watch_skill",
                    "transport": "stdio",
                    "command": str(r1.WATCH_SKILL_PYTHON),
                    "args": [
                        "-c",
                        "import scipy.linalg.blas, imagehash, cv2, scenedetect, rapidocr; "
                        "from watch_skill.surfaces.mcp.server import main; main()",
                    ],
                    "toolCallTimeoutMs": 120000,
                    "failOnStartupError": True,
                    "env": {
                        "WATCHSKILL_DATA_DIR": str(watch_data),
                        "WATCHSKILL_SCENE_DESCRIPTIONS": "off",
                        "NO_PROXY": "localhost,127.0.0.1",
                        "no_proxy": "localhost,127.0.0.1",
                        "FASTMCP_CHECK_FOR_UPDATES": "off",
                        "FASTMCP_SHOW_SERVER_BANNER": "false",
                        "HF_HUB_OFFLINE": "1",
                        "FASTEMBED_CACHE_PATH": "D:\\vbm01\\shared-model-cache\\fastembed",
                    },
                },
            }
        )
    else:
        raise ValueError(f"Unsupported condition: {condition}")

    if probe_script is not None:
        insert.append(
            {
                "id": "bm01-round2-probe",
                "name": probe_script.as_uri(),
                "config": probe_config or {},
            }
        )

    rows.append({"insert": insert})
    profile = out / "profile.yml"
    profile.write_text(
        r1.OVERLAY_YML + "\n" + "".join("- " + json.dumps(row) + "\n" for row in rows),
        encoding="utf-8",
    )
    return profile, tmp, work


def compute_telemetry(run_dir: Path, events: list[dict], rows: list[dict]) -> dict:
    # 1. Model wait vs tool execution vs first original frame latency from SDK receipt timestamps
    first_original_s = None
    model_wait_s = 0.0
    tool_exec_s = 0.0
    pending_llm_t: float | None = None
    open_tools: dict[str, float] = {}
    recheck_trace: list[dict] = []

    for row in rows:
        t = float(row.get("elapsed_seconds") or 0.0)
        notif = row.get("notification") or {}
        if notif.get("method") != "session.event":
            continue
        ev = notif["params"]["event"]
        et = ev.get("type")
        data = ev.get("data") or {}
        if et == "request/header":
            pending_llm_t = t
        elif et in ("assistant/message", "turn/end") and pending_llm_t is not None:
            model_wait_s += max(0.0, t - pending_llm_t)
            pending_llm_t = None
        elif et == "tool/call":
            cid = str(data.get("callId") or len(open_tools))
            open_tools[cid] = t
            recheck_trace.append({"t_call": t, "tool": data.get("name"), "callId": cid})
        elif et == "tool/result":
            cid = str(data.get("callId") or "")
            t0 = open_tools.pop(cid, t)
            tool_exec_s += max(0.0, t - t0)
            msg = data.get("message") or {}
            img_blocks = [b for b in msg.get("content", []) if b.get("type") == "image"]
            if img_blocks and first_original_s is None:
                first_original_s = round(t, 3)
            recheck_trace.append(
                {
                    "t_result": t,
                    "callId": cid,
                    "is_error": bool(data.get("error") or msg.get("isError")),
                    "images": len(img_blocks),
                }
            )

    # 2. Actual computation coverage (CR-08 demand receipts + cache footprint)
    cache_dir = run_dir / "cache"
    dim_pts: dict[str, set[int]] = {}
    rel_pts: dict[str, set[int]] = {}
    wave_pts: set[int] = set()
    req_receipts = sorted(cache_dir.glob("observer-index-v5/*/requests/*/complete.json"))
    for p in req_receipts:
        pkt = json.loads(p.read_text(encoding="utf-8"))
        if "catalogue" in pkt:
            cov = pkt["catalogue"]["coverage"]
            for d in cov.get("capabilities", []):
                dim_pts.setdefault(d, set()).update(cov.get("output_pts", []))
        if "relations" in pkt:
            cov = pkt["relations"]["coverage"]
            for rc in cov.get("capabilities", []):
                rel_pts.setdefault(rc, set()).update(cov.get("output_pts", []))
        if "wave" in pkt:
            wave_pts.update(pkt["wave"]["coverage"].get("output_pts", []))

    cache_bytes = sum(p.stat().st_size for p in cache_dir.rglob("*") if p.is_file()) if cache_dir.exists() else 0
    watch_dir = run_dir / "watch-data"
    watch_bytes = sum(p.stat().st_size for p in watch_dir.rglob("*") if p.is_file()) if watch_dir.exists() else 0

    return {
        "first_original_frame_latency_s": first_original_s,
        "model_wait_seconds": round(model_wait_s, 3),
        "tool_execution_seconds": round(tool_exec_s, 3),
        "actual_computation_coverage": {
            "request_receipt_count": len(req_receipts),
            "dimensions_computed": {d: len(v) for d, v in sorted(dim_pts.items())},
            "relations_computed": {rc: len(v) for rc, v in sorted(rel_pts.items())},
            "wave_frames_computed": len(wave_pts),
            "cache_bytes": cache_bytes,
            "watch_data_bytes": watch_bytes,
        },
        "autonomous_recheck_trace": recheck_trace,
        "evaluation_slots": {
            "verified_true_facts": [],
            "erroneous_claims": [],
            "unconfirmed_or_unknowns": [],
            "attribution": None,
        },
    }


def summarize_round2_dir(run_dir: Path) -> dict:
    res = json.loads((run_dir / "result.json").read_text(encoding="utf-8"))
    rows, tail = read_committed(run_dir / "sdk-receipts.jsonl")
    assert not tail, f"Corrupt journal tail in {run_dir}"
    events = [r["notification"]["params"]["event"] for r in rows if r.get("notification", {}).get("method") == "session.event"]
    u = res.get("usage", {})
    exact_tot = sum(u.get(k, 0) for k in ("inputTokens", "cacheReadTokens", "cacheWriteTokens", "outputTokens"))
    t = compute_telemetry(run_dir, events, rows)
    imgs = res.get("images", [])
    uniq = {i.get("sha256") or i.get("attachmentId") for i in imgs if isinstance(i, dict)}
    return {
        "run_id": run_dir.name,
        "task_id": res["task_id"],
        "condition": res["condition"],
        "state": res["state"],
        "stop": res["stop"],
        "tool_calls": len(res.get("calls", [])),
        "image_attachments": len(imgs),
        "unique_images": len(uniq),
        "wall_seconds": res["wall_seconds"],
        "first_original_frame_latency_s": t["first_original_frame_latency_s"],
        "model_wait_seconds": t["model_wait_seconds"],
        "tool_execution_seconds": t["tool_execution_seconds"],
        "usage": u | {"totalTokens": exact_tot},
        "peak_proxy_cny": res["peak_proxy_cny"],
        "actual_computation_coverage": t["actual_computation_coverage"],
        "result_path": str(run_dir / "result.json"),
        "receipts_path": str(run_dir / "sdk-receipts.jsonl"),
    }


def persist_round2_index(runs: list[dict]) -> None:
    payload = {
        "benchmark": MANIFEST["benchmark"],
        "lock_version": LOCK["lock_version"],
        "runs_dir": str(RUNS_R2_ROOT),
        "completed_count": len(runs),
        "total_peak_proxy_cny": round(sum(r["peak_proxy_cny"] for r in runs), 6),
        "runs": runs,
    }
    r1.write_atomic(R2_SUMMARY_PATH, payload)

    marker = "## 5. Round 2 独立留出真实观察轨迹 (`D:\\vbm01\\runs_r2`)"
    md_text = RUN_INDEX_PATH.read_text(encoding="utf-8")
    head = md_text.split(marker)[0].rstrip()
    lines = [
        head,
        "",
        marker,
        "",
        f"- 候选锁定：`{LOCK['release_candidate']['visureach']['branch']}@{LOCK['release_candidate']['visureach']['commit'][:7]}` + `EvidenWeft@{LOCK['release_candidate']['evidenweft']['commit'][:7]}` + `PrediLoom@{LOCK['release_candidate']['prediloom']['commit'][:7]}` (`P1={LOCK['competitors_frozen']['P1_storyboard']['version']}`, `P2={LOCK['competitors_frozen']['P2_watch_skill']['version']}`)",
        f"- 已完成场次：**{len(runs)}**，累计代理费用：**CNY {payload['total_peak_proxy_cny']:.4f}**",
        "",
        "| Run ID | Task | Cond | State | Calls | Images (Uniq) | 1st Orig (s) | Model Wait (s) | Wall (s) | Proxy CNY | Summary |",
        "|---|---|---|---|---:|---:|---:|---:|---:|---:|---|",
    ]
    for r in runs:
        lines.append(
            f"| `{r['run_id']}` | `{r['task_id']}` | `{r['condition']}` | `{r['state']}` | "
            f"{r['tool_calls']} | {r['image_attachments']} ({r['unique_images']}) | "
            f"{r['first_original_frame_latency_s']} | {r['model_wait_seconds']} | {r['wall_seconds']} | "
            f"{r['peak_proxy_cny']:.4f} | `{Path(r['result_path']).parent / 'auto_summary.json'}` |"
        )
    RUN_INDEX_PATH.write_text("\n".join(lines) + "\n", encoding="utf-8")


def run_preflight(tasks: list[str], conditions: list[str]) -> None:
    PREFLIGHT_ROOT.mkdir(parents=True, exist_ok=True)
    task_map = {t["task_id"]: t for t in MANIFEST["tasks"]}
    results = {}
    for tid in tasks:
        task = task_map[tid]
        src = MANIFEST["sources"][task["source"]]
        for cond in conditions:
            key = f"{tid}__{cond}"
            run_dir = PREFLIGHT_ROOT / key
            force_rmtree(run_dir)
            out_file = run_dir / "probe_result.json"
            probe_cfg = {
                "taskId": tid,
                "condition": cond,
                "videoPath": src["file"],
                "expectedFrames": src["frame_count"],
                "samplePts": src["first_pts"],
                "firstPts": src["first_pts"],
                "lastPts": src["last_pts"],
                "cacheDir": str(run_dir / "cache"),
                "work": str(run_dir / "work"),
                "out": str(out_file),
            }
            profile, temp, work = build_round2_profile(cond, run_dir, PREFLIGHT_PROBE, probe_cfg)
            host = r1.JournalTransport(run_dir, profile, temp)
            usage: Counter = Counter()
            stop: dict = {"kind": "not_started"}
            try:
                host.result(host.send("initialize", r1.ROUTE | {"cwd": str(work)}), 180)
                call = host.send(
                    "session/prompt",
                    {"sessionId": host.session, "contentBlocks": [{"type": "text", "text": f"Round 2 preflight: {key}"}]},
                )
                deadline = time.monotonic() + 240
                end = None
                while True:
                    msg = host.receive(deadline)
                    if msg.get("id") == call and "error" in msg:
                        raise RuntimeError(str(msg["error"]))
                    params = msg.get("params", {})
                    if params.get("sessionId") != host.session:
                        continue
                    if msg.get("method") == "session.event":
                        ev = params["event"]
                        if ev["type"] == "assistant/message":
                            for k, v in (ev.get("data", {}).get("message", {}).get("usage") or {}).items():
                                if isinstance(v, int) and not isinstance(v, bool):
                                    usage[k] += v
                        if ev["type"] == "turn/end":
                            end = ev["data"].get("reason")
                    if msg.get("method") == "session.status" and params.get("status") == "idle" and end:
                        stop = end
                        break
            finally:
                host.close(orderly=True)

            data = json.loads(out_file.read_text(encoding="utf-8"))
            assert data["finish"] == "passed", f"Preflight failed on {key}: {data}"
            assert data["paid_model_requests"] == 0, f"Paid request leaked on {key}"
            assert dict(usage) == {}, f"Unexpected usage on {key}"
            data["wall_seconds"] = round(time.monotonic() - host.start, 3)
            data["session_stop"] = stop
            results[key] = data
            print(
                f"  [PREFLIGHT OK] {key}: init_tools={data['initial_surface']['tool_count']} "
                f"final_tools={data['final_surface']['tool_count']} wall={data['wall_seconds']}s paid=0",
                flush=True,
            )
    r1.write_atomic(PREFLIGHT_SUMMARY, {"paid_model_requests": 0, "cases": results})
    print(f"Saved {PREFLIGHT_SUMMARY}")


def run_paid(tasks: list[str], conditions: list[str], cap_cny: float, per_run_cap_cny: float) -> None:
    if cap_cny <= 0:
        raise SystemExit("Refusing paid run without positive --cap-cny.")
    task_map = {t["task_id"]: t for t in MANIFEST["tasks"]}
    RUNS_R2_ROOT.mkdir(parents=True, exist_ok=True)
    completed = [
        summarize_round2_dir(d)
        for d in sorted(RUNS_R2_ROOT.iterdir())
        if d.is_dir() and (d / "result.json").exists()
    ]
    spent = sum(Decimal(str(r["peak_proxy_cny"])) for r in completed)
    total_cap = Decimal(str(cap_cny))
    per_run_cap = Decimal(str(per_run_cap_cny))

    for tid in tasks:
        task = task_map[tid]
        prompt = r1.build_task_prompt(task)
        for cond in conditions:
            run_id = f"{tid}__{cond}"
            run_dir = RUNS_R2_ROOT / run_id
            if (run_dir / "result.json").exists() or (run_dir / "dispatch.json").exists():
                print(f"[SKIP] {run_id} already exists.", flush=True)
                continue
            remaining = total_cap - spent
            if remaining <= Decimal("0.10"):
                print(f"[STOP] Remaining budget CNY {remaining:.4f} <= 0.10; stopping.", flush=True)
                return
            slot_cap = min(per_run_cap, remaining)
            profile, temp, work = build_round2_profile(cond, run_dir)
            host = r1.JournalTransport(run_dir, profile, temp)
            stop: dict = {"kind": "not_started"}
            usage: Counter = Counter()
            headers: list = []
            prompt_sent = False
            try:
                host.result(host.send("initialize", r1.ROUTE | {"cwd": str(work)}), 180)
                r1.write_atomic(
                    run_dir / "dispatch.json",
                    {
                        "session_id": host.session,
                        "task_id": tid,
                        "condition": cond,
                        "route": r1.ROUTE,
                        "lock_version": LOCK["lock_version"],
                        "state": "dispatching",
                    },
                )
                call = host.send("session/prompt", {"sessionId": host.session, "contentBlocks": [{"type": "text", "text": prompt}]})
                prompt_sent = True
                deadline = time.monotonic() + r1.WATCHDOG_SECONDS
                end = None
                while True:
                    msg = host.receive(deadline)
                    if msg.get("id") == call and "error" in msg:
                        raise RuntimeError(str(msg["error"]))
                    params = msg.get("params", {})
                    if params.get("sessionId") != host.session:
                        continue
                    if msg.get("method") == "session.event":
                        ev = params["event"]
                        kind = ev["type"]
                        if kind in ("llm/retry", "llm/retry-reset"):
                            raise RuntimeError("Unexpected provider retry event")
                        if kind == "request/header":
                            settings = ev["data"].get("config") or ev["data"].get("header", {}).get("config") or {}
                            actual = {k: settings.get(k) for k in r1.ROUTE}
                            headers.append(actual)
                            if actual != r1.ROUTE:
                                raise RuntimeError(f"Provider route drift: {actual}")
                        if kind == "assistant/message":
                            msg_u = ev.get("data", {}).get("message", {}).get("usage") or {}
                            for k, v in msg_u.items():
                                if isinstance(v, int) and not isinstance(v, bool):
                                    usage[k] += v
                            used_cny = r1.cost_usd(dict(usage)) * r1.CNY_PER_USD
                            if used_cny >= slot_cap:
                                stop = {"kind": "budget_guard", "used_cny_peak_proxy": float(used_cny)}
                                break
                        if kind == "turn/end":
                            end = ev["data"].get("reason")
                    if msg.get("method") == "session.status" and params.get("status") == "idle" and end:
                        stop = end
                        break
            except (RuntimeError, ValueError, OSError, TimeoutError) as error:
                stop = {"kind": "technical_failure", "detail": str(error)}
            finally:
                stop_kind = stop.get("kind") if isinstance(stop, dict) else None
                host.close(orderly=stop_kind != "budget_guard")

            rows, tail = read_committed(run_dir / "sdk-receipts.jsonl")
            assert not tail
            events = [r["notification"]["params"]["event"] for r in rows if r["notification"]["method"] == "session.event"]
            parsed = parse_events(events, [])
            u = parsed["provider_usage_tokens"]
            verified = bool(headers and parsed["provider_context"])
            receipt = native_artifacts(events) | {
                "task_id": tid,
                "condition": cond,
                "session_id": host.session,
                "stop": stop,
                "route_verified": verified,
                "observed_configs": headers,
                "provider_context": parsed["provider_context"],
                "usage": u,
                "answer": parsed["final_answer_text"],
                "wall_seconds": round(time.monotonic() - host.start, 3),
                "peak_proxy_usd": float(r1.cost_usd(u)),
                "peak_proxy_cny": float(r1.cost_usd(u) * r1.CNY_PER_USD),
                "prompt_sent": prompt_sent,
            }
            receipt["state"] = (
                "completed"
                if (stop.get("kind") if isinstance(stop, dict) else stop) == "completed" and verified and receipt["answer"].strip()
                else "incomplete"
            )
            r1.write_atomic(run_dir / "result.json", receipt)
            summary_row = summarize_round2_dir(run_dir)
            r1.write_atomic(run_dir / "auto_summary.json", summary_row | compute_telemetry(run_dir, events, rows))
            completed.append(summary_row)
            spent += Decimal(str(summary_row["peak_proxy_cny"]))
            persist_round2_index(completed)
            print(
                f"  -> {run_id}: state={summary_row['state']} 1st_orig={summary_row['first_original_frame_latency_s']}s "
                f"wall={summary_row['wall_seconds']}s cny={summary_row['peak_proxy_cny']:.4f} total_r2=CNY {spent:.4f}",
                flush=True,
            )


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--preflight-only", action="store_true")
    ap.add_argument("--run-approved", action="store_true")
    ap.add_argument("--tasks", nargs="+", default=["T09_real_bottle_flip", "T05_relation_evolution"])
    ap.add_argument("--conditions", nargs="+", default=["A", "B", "C", "P1", "P2"])
    ap.add_argument("--cap-cny", type=float, default=0.0)
    ap.add_argument("--per-run-cap-cny", type=float, default=2.50)
    args = ap.parse_args()

    if not args.preflight_only and not args.run_approved:
        raise SystemExit("Specify --preflight-only or --run-approved.")
    if args.preflight_only:
        run_preflight(args.tasks, args.conditions)
    else:
        run_paid(args.tasks, args.conditions, args.cap_cny, args.per_run_cap_cny)


if __name__ == "__main__":
    main()
