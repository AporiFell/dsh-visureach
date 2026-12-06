"""VisuReach-BM01 Experiment Coordinator (DSH SDK + ReceiptJournal).

Reuses the verified IC-01 DSH SDK transport, durable ReceiptJournal,
fail-closed preflight guard, and per-run D-drive short-path isolation.
Paid runs require an explicit --run-approved flag and budget cap.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import queue
import shutil
import subprocess
import sys
import threading
import time
import uuid
from collections import Counter
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
IC01_ROOT = Path("D:/codex/ic01r")
P1_TRANSITION = Path("D:/codex/p1-transition")
sys.path[:0] = [
    str(P1_TRANSITION),
    str(IC01_ROOT / "src/docs/ic01-audit/scripts"),
]
from durable_receipts import ReceiptJournal, read_committed  # noqa: E402
from p224_research.agent import parse_events  # noqa: E402
from plugin_integration_20261124.dsh_compare import native_artifacts  # noqa: E402

RUNTIME_LOCK = json.loads((IC01_ROOT / "recovery-lock.json").read_text(encoding="utf-8"))
MANIFEST = json.loads((ROOT / "TASK_MANIFEST.json").read_text(encoding="utf-8"))
OVERLAY_YML = (P1_TRANSITION / "if11_research/dsh_patch.yml").read_text(encoding="utf-8")

RUNS_ROOT = Path("D:/vbm01/runs")
STORYBOARD_ENTRY = Path("D:/vbm01/install/storyboard/node_modules/dsh-video-storyboard/src/index.js")
WATCH_SKILL_EXE = Path("D:/vbm01/watch-venv/Scripts/watch-skill.exe")
WATCH_SKILL_PYTHON = Path("D:/vbm01/watch-venv/Scripts/python.exe")
DSH_MCP_CLIENT_ENTRY = Path("D:/dsh-tulpa/node_modules/@deepseek-ai/dsh-mcp-client/lib/index.js")
DSH_TOOLS_ENTRY = Path("D:/dsh-tulpa/node_modules/@deepseek-ai/dsh-tools/lib/index.js")

CNY_PER_USD = Decimal("7.50")
PEAK = {
    "inputTokens": Decimal("0.30"),
    "cacheReadTokens": Decimal("0.006"),
    "cacheWriteTokens": Decimal("0.30"),
    "outputTokens": Decimal("1.20"),
}
ROUTE = {
    "provider": "deepseek-account",
    "model": "deepseek-flash",
    "reasoningEffort": "max",
    "maxTokens": 32768,
}
WATCHDOG_SECONDS = 1200


def sha256_file(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def write_atomic(path: Path, value: object) -> None:
    staging = path.with_suffix(path.suffix + ".tmp")
    with staging.open("w", encoding="utf-8", newline="\n") as out:
        json.dump(value, out, ensure_ascii=False, indent=2, allow_nan=False)
        out.write("\n")
        out.flush()
        os.fsync(out.fileno())
    staging.replace(path)


def cost_usd(tokens: dict[str, int]) -> Decimal:
    return sum(Decimal(tokens.get(k, 0)) * v for k, v in PEAK.items()) / Decimal(1_000_000)


def build_profile(condition: str, out: Path, probe_script: Path | None = None, probe_config: dict | None = None) -> tuple[Path, Path, Path]:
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
        plugin_cfg = {
            "cacheDir": str(cache),
            "pythonPath": RUNTIME_LOCK["runtime"]["python"]["path"],
            "frameLimit": 0,
            "ic01": True,
            "fullSourceIndex": True,
            "sampleFps": 5,
            "purposeGate": True,
            "disclosureMode": "static",
            "experimentCondition": condition,
        }
        insert.append({
            "id": f"bm01-visureach-{condition.lower()}",
            "name": Path(RUNTIME_LOCK["visureach"]["installed_entry"]).as_uri(),
            "config": plugin_cfg,
        })
    elif condition == "P1":
        insert.append({
            "id": "bm01-storyboard",
            "name": STORYBOARD_ENTRY.as_uri(),
        })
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
        insert.append({
            "id": "bm01-watch-skill-mcp",
            "name": DSH_MCP_CLIENT_ENTRY.as_uri(),
            "config": {
                "serverName": "watch_skill",
                "transport": "stdio",
                "command": str(WATCH_SKILL_PYTHON),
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
        })
    else:
        raise ValueError(f"Unsupported condition: {condition}")

    if probe_script is not None:
        insert.append({
            "id": "bm01-offline-probe",
            "name": probe_script.as_uri(),
            "config": probe_config or {},
        })

    rows.append({"insert": insert})
    profile = out / "profile.yml"
    profile.write_text(
        OVERLAY_YML + "\n" + "".join("- " + json.dumps(row) + "\n" for row in rows),
        encoding="utf-8",
    )
    return profile, tmp, work


class JournalTransport:
    def __init__(self, folder: Path, profile: Path, temp: Path):
        self.start = time.monotonic()
        self.session = str(uuid.uuid4())
        self.inbox: queue.Queue = queue.Queue()
        self.index = 0
        self.journal = ReceiptJournal(folder / "sdk-receipts.jsonl")
        self.console = (folder / "runtime.stderr.log").open("w", encoding="utf-8")
        env = {k: v for k, v in os.environ.items() if k not in ("EVIDENWEFT_PATH", "PREDILOOM_PATH", "PYTHONPATH")}
        env.update(
            TEMP=str(temp),
            TMP=str(temp),
            DSH_HOME=str(Path.home() / ".dsh"),
            DSH_TOOLS_PATH=str(DSH_TOOLS_ENTRY),
            DSH_FFMPEG_PATH=RUNTIME_LOCK["runtime"]["ffmpeg"]["path"],
            DSH_FFPROBE_PATH=RUNTIME_LOCK["runtime"]["ffprobe"]["path"],
        )
        self.proc = subprocess.Popen(
            [
                RUNTIME_LOCK["runtime"]["node"]["path"],
                RUNTIME_LOCK["runtime"]["cli"]["path"],
                "--profile", "sdk",
                "--patch", str(profile),
            ],
            cwd=folder,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=self.console,
            text=True,
            encoding="utf-8",
            errors="strict",
            creationflags=subprocess.CREATE_NO_WINDOW,
            env=env,
        )
        self.reader = threading.Thread(target=self.pump, daemon=True)
        self.reader.start()

    def pump(self) -> None:
        try:
            assert self.proc.stdout is not None
            for line in self.proc.stdout:
                if not line.startswith("{"):
                    continue
                msg = json.loads(line)
                if msg.get("params", {}).get("sessionId") == self.session:
                    self.journal.record(msg, elapsed_seconds=round(time.monotonic() - self.start, 3))
                self.inbox.put(msg)
        except (ValueError, OSError, KeyError) as error:
            self.inbox.put(RuntimeError(f"SDK_RECEIPT_FAILED: {error}"))
        finally:
            self.inbox.put(RuntimeError(f"SDK stream ended ({self.proc.poll()})"))

    def send(self, method: str, params: dict | None = None) -> int:
        self.index += 1
        rpc: dict = {"jsonrpc": "2.0", "id": self.index, "method": method}
        if params is not None:
            rpc["params"] = params
        assert self.proc.stdin is not None
        self.proc.stdin.write(json.dumps(rpc) + "\n")
        self.proc.stdin.flush()
        return self.index

    def receive(self, deadline: float) -> dict:
        try:
            msg = self.inbox.get(timeout=max(0.0, deadline - time.monotonic()))
        except queue.Empty:
            raise TimeoutError("DSH SDK response timed out") from None
        if isinstance(msg, Exception):
            raise msg
        return msg

    def result(self, index: int, seconds: float) -> dict:
        deadline = time.monotonic() + seconds
        while True:
            msg = self.receive(deadline)
            if msg.get("id") == index:
                if "error" in msg:
                    raise RuntimeError(str(msg["error"]))
                return msg["result"]

    def close(self, orderly: bool = True) -> None:
        if self.proc.poll() is None:
            try:
                if orderly:
                    self.result(self.send("shutdown"), 10)
                    self.proc.wait(10)
                else:
                    self.proc.kill()
            except (OSError, TimeoutError, RuntimeError, subprocess.TimeoutExpired):
                if self.proc.poll() is None:
                    self.proc.kill()
        self.proc.wait()
        self.reader.join(15)
        self.journal.close()
        if self.proc.stdout:
            self.proc.stdout.close()
        if self.proc.stdin:
            self.proc.stdin.close()
        self.console.close()


def run_session(run_dir: Path, condition: str, task_id: str, prompt: str, budget_cap_cny: Decimal, offline_probe: Path | None = None, probe_config: dict | None = None) -> dict:
    profile, temp, work = build_profile(condition, run_dir, offline_probe, probe_config)
    host = JournalTransport(run_dir, profile, temp)
    stop: dict = {"kind": "not_started"}
    usage: Counter = Counter()
    headers: list = []
    prompt_sent = False
    try:
        host.result(host.send("initialize", ROUTE | {"cwd": str(work)}), 180)
        write_atomic(run_dir / "dispatch.json", {
            "session_id": host.session,
            "task_id": task_id,
            "condition": condition,
            "route": ROUTE,
            "offline_guard": offline_probe is not None,
            "state": "dispatching",
        })
        call = host.send("session/prompt", {
            "sessionId": host.session,
            "contentBlocks": [{"type": "text", "text": prompt}],
        })
        prompt_sent = True
        deadline = time.monotonic() + WATCHDOG_SECONDS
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
                kind = event["type"]
                if kind in ("llm/retry", "llm/retry-reset"):
                    raise RuntimeError("Unexpected provider retry event")
                if kind == "request/header":
                    settings = event["data"].get("config") or event["data"].get("header", {}).get("config") or {}
                    actual = {k: settings.get(k) for k in ROUTE}
                    headers.append(actual)
                    if actual != ROUTE:
                        raise RuntimeError(f"Provider request config differs from lock: {actual}")
                if kind == "assistant/message":
                    msg_usage = event.get("data", {}).get("message", {}).get("usage") or event.get("data", {}).get("usage") or {}
                    for k, v in msg_usage.items():
                        if isinstance(v, int) and not isinstance(v, bool):
                            usage[k] += v
                    used_cny = cost_usd(dict(usage)) * CNY_PER_USD
                    write_atomic(run_dir / "progress.json", {
                        "used_cny_peak_proxy": float(used_cny),
                        "usage": dict(usage),
                        "request_headers": len(headers),
                    })
                    if offline_probe is None and used_cny >= budget_cap_cny:
                        stop = {"kind": "budget_guard", "used_cny_peak_proxy": float(used_cny)}
                        break
                if kind == "turn/end":
                    end = event["data"].get("reason")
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
    configs = [
        (e["data"].get("config") or e["data"].get("header", {}).get("config") or {})
        for e in events
        if e["type"] == "request/header"
    ]
    verified = bool(configs and parsed["provider_context"]) and all(
        {k: x.get(k) for k in ROUTE} == ROUTE for x in configs
    ) and all(
        row["provider"] == ROUTE["provider"] and row["model"] == ROUTE["model"] for row in parsed["provider_context"]
    )
    public_intermediate = [
        {"event_index": i, "text": text}
        for i, e in enumerate(events)
        if e["type"] == "assistant/message"
        for b in e["data"].get("message", {}).get("content", [])
        if b.get("type") == "text"
        for text in [b.get("text", "")]
        if text.strip()
    ]
    receipt = native_artifacts(events) | {
        "task_id": task_id,
        "condition": condition,
        "session_id": host.session,
        "stop": stop,
        "route_verified": verified,
        "observed_configs": configs,
        "provider_context": parsed["provider_context"],
        "usage": parsed["provider_usage_tokens"],
        "answer": parsed["final_answer_text"],
        "public_intermediate": public_intermediate,
        "events": len(events),
        "journal_lines": len(rows),
        "prompt_sent": prompt_sent,
        "offline": offline_probe is not None,
        "wall_seconds": round(time.monotonic() - host.start, 3),
        "peak_proxy_usd": float(cost_usd(parsed["provider_usage_tokens"])),
        "peak_proxy_cny": float(cost_usd(parsed["provider_usage_tokens"]) * CNY_PER_USD),
    }
    receipt["state"] = (
        "completed"
        if (stop.get("kind") if isinstance(stop, dict) else stop) == "completed" and verified and receipt["answer"].strip()
        else "incomplete"
    )
    write_atomic(run_dir / "result.json", receipt)
    return receipt


def build_task_prompt(task: dict) -> str:
    src = MANIFEST["sources"][task["source"]]
    return (
        f"观察目标视频文件：{src['file']}\n\n"
        f"观察任务：\n{task['prompt']}\n\n"
        f"回答要求：\n{MANIFEST['common_answer_instruction']}"
    )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--preflight-only", action="store_true", help="Zero-paid-call host verification only.")
    parser.add_argument("--run-approved", action="store_true", help="Run approved paid observation tasks.")
    parser.add_argument("--tasks", nargs="+", default=[])
    parser.add_argument("--conditions", nargs="+", default=["A", "B", "C", "P1", "P2"])
    parser.add_argument("--cap-cny", type=float, default=0.0)
    parser.add_argument("--per-run-cap-cny", type=float, default=2.50)
    args = parser.parse_args()

    if not args.preflight_only and not args.run_approved:
        raise SystemExit("Specify --preflight-only or --run-approved.")
    if args.preflight_only:
        print("Coordinator loaded successfully. Use layer1_run.py for Layer 1 zero-paid checks.")
        return
    if args.cap_cny <= 0:
        raise SystemExit("Refusing paid run without positive --cap-cny.")

    import summarize_results  # noqa: PLC0415

    task_map = {t["task_id"]: t for t in MANIFEST["tasks"]}
    target_tasks = args.tasks or [t["task_id"] for t in MANIFEST["tasks"] if t.get("round1_pilot")]
    for tid in target_tasks:
        if tid not in task_map:
            raise SystemExit(f"Unknown task_id: {tid}")

    RUNS_ROOT.mkdir(parents=True, exist_ok=True)
    # Sum any already-completed paid runs to enforce the global batch ceiling.
    existing_runs = []
    for d in sorted(RUNS_ROOT.iterdir()):
        if d.is_dir() and ((d / "result.json").exists() or (d / "sdk-receipts.jsonl").exists()):
            existing_runs.append(summarize_results.summarize_run(d))
    spent_cny = sum(Decimal(str(r["peak_proxy_cny"])) for r in existing_runs)
    total_cap = Decimal(str(args.cap_cny))
    per_run_cap = Decimal(str(args.per_run_cap_cny))

    for tid in target_tasks:
        task = task_map[tid]
        prompt = build_task_prompt(task)
        for cond in args.conditions:
            run_id = f"{tid}__{cond}"
            run_dir = RUNS_ROOT / run_id
            if (run_dir / "result.json").exists() or (run_dir / "dispatch.json").exists():
                print(f"[SKIP] {run_id} already recorded; never auto-retrying.", flush=True)
                continue
            remaining = total_cap - spent_cny
            if remaining <= Decimal("0.10"):
                print(f"[STOP] Remaining budget CNY {remaining:.4f} <= 0.10; stopping before {run_id}.", flush=True)
                return
            slot_cap = min(per_run_cap, remaining)
            print(f"[RUN] {run_id} (slot_cap=CNY {slot_cap:.2f}, spent_so_far=CNY {spent_cny:.4f})...", flush=True)
            res = run_session(
                run_dir=run_dir,
                condition=cond,
                task_id=tid,
                prompt=prompt,
                budget_cap_cny=slot_cap,
            )
            spent_cny += Decimal(str(res["peak_proxy_cny"]))
            summarize_results.main()
            print(
                f"  -> {run_id}: state={res['state']} stop={res['stop']} calls={len(res.get('calls', []))} "
                f"imgs={len(res.get('images', []))} wall={res['wall_seconds']}s cny={res['peak_proxy_cny']:.4f} "
                f"total_cny={spent_cny:.4f}",
                flush=True,
            )


if __name__ == "__main__":
    main()
