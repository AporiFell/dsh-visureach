"""Controlled single-variable short-context Model Isolation runner (I1, I2, I3, I4_V02_siphon).

Safety:
- Running with --preflight-only (or without --run-approved) makes ZERO paid API calls.
- Running with --run-approved requires an explicit positive --cap-cny budget ceiling.
- Each isolation arm runs in a clean single-turn DSH session with zero tool plugins attached,
  delivering the exact staged images via session/prompt contentBlocks {type:'image', data, mimeType}.
"""
from __future__ import annotations

import argparse
import base64
import json
import sys
from decimal import Decimal
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import bm01_runner as runner  # noqa: E402

MANIFEST_PATH = Path("D:/vbm01/isolation_suite/manifest.json")
OUT_ROOT = Path("D:/vbm01/isolation_runs")
OFFLINE_GUARD = Path(__file__).resolve().parent / "layer1_dsh_probe.mjs"


def build_pure_image_profile(out: Path, offline_guard: bool = False) -> tuple[Path, Path, Path]:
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
    if offline_guard:
        # Note: if needed in offline smoke test, fail-closed llm hook can be registered before session/prompt.
        pass
    profile = out / "profile.yml"
    profile.write_text(
        runner.OVERLAY_YML + "\n" + "".join("- " + json.dumps(row) + "\n" for row in rows),
        encoding="utf-8",
    )
    return profile, tmp, work


def build_content_blocks(arm_data: dict, prompt_text: str) -> list[dict]:
    blocks: list[dict] = []
    for img in arm_data["images"]:
        p = Path(img["path"])
        raw = p.read_bytes()
        mime = "image/jpeg" if img.get("format") == "JPEG" or p.suffix.lower() in (".jpg", ".jpeg") else "image/png"
        blocks.append({
            "type": "image",
            "data": base64.b64encode(raw).decode("ascii"),
            "mimeType": mime,
        })
    blocks.append({"type": "text", "text": prompt_text})
    return blocks


def run_arm(arm_id: str, case: dict, arm_data: dict, slot_cap: Decimal) -> dict:
    run_dir = OUT_ROOT / arm_id
    run_dir.mkdir(parents=True, exist_ok=True)
    profile, temp, work = build_pure_image_profile(run_dir)
    prompt_text = arm_data.get("prompt") or case["prompt"]
    blocks = build_content_blocks(arm_data, prompt_text)

    host = runner.JournalTransport(run_dir, profile, temp)
    stop: dict = {"kind": "not_started"}
    usage: runner.Counter = runner.Counter()
    headers: list = []
    try:
        host.result(host.send("initialize", runner.ROUTE | {"cwd": str(work)}), 180)
        call = host.send("session/prompt", {"sessionId": host.session, "contentBlocks": blocks})
        deadline = runner.time.monotonic() + 300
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
                    actual = {k: settings.get(k) for k in runner.ROUTE}
                    headers.append(actual)
                    if actual != runner.ROUTE:
                        raise RuntimeError(f"Route differs from lock: {actual}")
                if kind == "assistant/message":
                    msg_usage = event.get("data", {}).get("message", {}).get("usage") or {}
                    for k, v in msg_usage.items():
                        if isinstance(v, int) and not isinstance(v, bool):
                            usage[k] += v
                    if runner.cost_usd(dict(usage)) * runner.CNY_PER_USD >= slot_cap:
                        stop = {"kind": "budget_guard"}
                        break
                if kind == "turn/end":
                    end = event["data"].get("reason")
            if msg.get("method") == "session.status" and params.get("status") == "idle" and end:
                stop = end
                break
    except (RuntimeError, ValueError, OSError, TimeoutError) as err:
        stop = {"kind": "technical_failure", "detail": str(err)}
    finally:
        host.close(orderly=stop.get("kind") != "budget_guard")

    rows, tail = runner.read_committed(run_dir / "sdk-receipts.jsonl")
    assert not tail
    events = [r["notification"]["params"]["event"] for r in rows if r["notification"]["method"] == "session.event"]
    parsed = runner.parse_events(events, [])
    u = parsed["provider_usage_tokens"]
    res = {
        "arm_id": arm_id,
        "case_id": case["case_id"],
        "variable": arm_data["variable"],
        "images_count": len(arm_data["images"]),
        "stop": stop,
        "usage": u,
        "peak_proxy_cny": float(runner.cost_usd(u) * runner.CNY_PER_USD),
        "answer": parsed["final_answer_text"],
        "wall_seconds": round(runner.time.monotonic() - host.start, 3),
    }
    runner.write_atomic(run_dir / "result.json", res)
    return res


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--preflight-only", action="store_true")
    parser.add_argument("--run-approved", action="store_true")
    parser.add_argument("--arms", nargs="+", default=[])
    parser.add_argument("--cap-cny", type=float, default=0.0)
    args = parser.parse_args()

    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    all_arms: list[tuple[str, dict, dict]] = []
    for case in manifest["cases"]:
        for arm_id, arm_data in case["arms"].items():
            all_arms.append((arm_id, case, arm_data))

    selected = [x for x in all_arms if not args.arms or x[0] in args.arms]
    if not args.run_approved:
        # Zero-paid payload check
        total_bytes = 0
        for arm_id, case, arm_data in selected:
            prompt_text = arm_data.get("prompt") or case["prompt"]
            blocks = build_content_blocks(arm_data, prompt_text)
            for img in arm_data["images"]:
                p = Path(img["path"])
                assert p.is_file() and runner.sha256_file(p) == img["sha256"], f"Digest mismatch: {p}"
                total_bytes += p.stat().st_size
            print(f"[PREFLIGHT OK] {arm_id}: blocks={len(blocks)} ({len(arm_data['images'])} imgs), var={arm_data['variable']}")
        print(f"Preflight verified {len(selected)} arms ({total_bytes / (1024*1024):.2f} MiB staged, 0 paid calls).")
        return

    if args.cap_cny <= 0:
        raise SystemExit("Refusing paid run without positive --cap-cny.")

    OUT_ROOT.mkdir(parents=True, exist_ok=True)
    spent = Decimal("0")
    cap = Decimal(str(args.cap_cny))
    summary = []
    for arm_id, case, arm_data in selected:
        run_dir = OUT_ROOT / arm_id
        if (run_dir / "result.json").exists():
            res = json.loads((run_dir / "result.json").read_text(encoding="utf-8"))
            spent += Decimal(str(res["peak_proxy_cny"]))
            summary.append(res)
            print(f"[SKIP] {arm_id} already recorded.")
            continue
        rem = cap - spent
        if rem <= Decimal("0.02"):
            print(f"[STOP] Remaining cap CNY {rem:.4f} exhausted before {arm_id}.")
            break
        print(f"[RUN] {arm_id} (rem=CNY {rem:.4f})...", flush=True)
        res = run_arm(arm_id, case, arm_data, min(Decimal("0.15"), rem))
        spent += Decimal(str(res["peak_proxy_cny"]))
        summary.append(res)
        print(f"  -> {arm_id}: cny={res['peak_proxy_cny']:.4f} total={spent:.4f}", flush=True)
    runner.write_atomic(OUT_ROOT / "isolation_summary.json", {"total_cny": float(spent), "results": summary})


if __name__ == "__main__":
    main()
