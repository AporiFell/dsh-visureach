"""Run deterministic zero-paid DSH host regression & CR-08 architecture verification on Windows."""
from __future__ import annotations

import json
import os
import shutil
import sqlite3
import stat
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import bm01_runner as runner  # noqa: E402


def force_rmtree(path: Path) -> None:
    def _clear_ro(func, target, _exc):
        os.chmod(target, stat.S_IWRITE)
        func(target)

    if path.exists():
        shutil.rmtree(path, onexc=_clear_ro)

CR08_ENTRY = Path("D:/vbm01/install/visureach-cr08/node_modules/@local/dsh-video-observer/index.js")
CR08_PYTHON = "D:/vbm01/cr08-venv/Scripts/python.exe"
PROBE_SCRIPT = Path(__file__).resolve().parent / "cr08_windows_dsh_probe.mjs"
OUT_ROOT = Path("D:/vbm01/cr08_accept/dsh_runs")
SUMMARY_PATH = Path("D:/vbm01/cr08_accept/dsh_windows_verify.json")


def inspect_storage(home: Path, cache: Path) -> dict:
    db_path = cache / "amr-computation-v3.sqlite"
    sqlite_rows = {}
    if db_path.exists():
        con = sqlite3.connect(str(db_path))
        try:
            tables = [
                r[0]
                for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
            ]
            for tbl in tables:
                sqlite_rows[tbl] = con.execute(f"SELECT COUNT(*) FROM \"{tbl}\"").fetchone()[0]
        finally:
            con.close()
    attach_files = list((home / "attachments").rglob("*")) if (home / "attachments").exists() else []
    attach_files = [p for p in attach_files if p.is_file()]
    return {
        "sqlite_exists": db_path.exists(),
        "sqlite_tables": sqlite_rows,
        "attachment_files": len(attach_files),
        "attachment_bytes": sum(p.stat().st_size for p in attach_files),
    }


def write_profile(
    out: Path,
    condition: str,
    disclosure_mode: str,
    supports_dynamic: bool,
    probe_config: dict,
    demand_scope: str = "scope",
) -> tuple[Path, Path, Path, Path, Path]:
    out.mkdir(parents=True, exist_ok=True)
    cache, home, tmp, work = [out / name for name in ("cache", "data", "tmp", "work")]
    for p in (cache, home, tmp, work):
        p.mkdir(exist_ok=True)

    plugin_cfg = {
        "cacheDir": str(cache),
        "pythonPath": CR08_PYTHON,
        "frameLimit": 0,
        "ic01": True,
        "fullSourceIndex": True,
        "demandScope": demand_scope,
        "sampleFps": 5,
        "purposeGate": True,
        "disclosureMode": disclosure_mode,
        "supportsDynamicRegistration": supports_dynamic,
        "experimentCondition": condition,
    }
    rows = [
        {"id": "plan-mode", "disabled": True},
        {"id": "llm-retry", "disabled": True},
        {"id": "attachment-local", "config": {"dshHome": str(home)}},
        {"id": "session-persistence-jsonl", "config": {"root": str(home / "sessions")}},
        {"id": "storage-json", "config": {"root": str(home / "storages")}},
        {
            "insert": [
                {
                    "id": f"cr08-visureach-{probe_config['mode']}",
                    "name": CR08_ENTRY.as_uri(),
                    "config": plugin_cfg,
                },
                {
                    "id": "cr08-windows-probe",
                    "name": PROBE_SCRIPT.as_uri(),
                    "config": probe_config,
                },
            ]
        },
    ]
    profile = out / "profile.yml"
    profile.write_text(
        runner.OVERLAY_YML + "\n" + "".join("- " + json.dumps(row) + "\n" for row in rows),
        encoding="utf-8",
    )
    return profile, home, cache, tmp, work


def run_case(
    mode: str,
    condition: str,
    disclosure_mode: str,
    supports_dynamic: bool,
    full_analysis: bool = False,
) -> dict:
    run_dir = OUT_ROOT / mode
    force_rmtree(run_dir)
    probe_out = run_dir / "probe_result.json"
    media_m02 = runner.MANIFEST["sources"]["M02_micro_transient"]["file"]
    probe_cfg = {
        "mode": mode,
        "out": str(probe_out),
        "work": str(run_dir / "work"),
        "cacheDir": str(run_dir / "cache"),
        "fullAnalysis": full_analysis,
        "media": {"M02": media_m02},
    }
    profile, home, cache, temp, work = write_profile(
        out=run_dir,
        condition=condition,
        disclosure_mode=disclosure_mode,
        supports_dynamic=supports_dynamic,
        probe_config=probe_cfg,
    )

    host = runner.JournalTransport(run_dir, profile, temp)
    stop: dict = {"kind": "not_started"}
    usage: runner.Counter = runner.Counter()
    try:
        host.result(host.send("initialize", runner.ROUTE | {"cwd": str(work)}), 180)
        call = host.send(
            "session/prompt",
            {
                "sessionId": host.session,
                "contentBlocks": [{"type": "text", "text": f"CR-08 offline DSH check: {mode}"}],
            },
        )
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
                if event["type"] == "assistant/message":
                    msg_usage = event.get("data", {}).get("message", {}).get("usage") or {}
                    for k, v in msg_usage.items():
                        if isinstance(v, int) and not isinstance(v, bool):
                            usage[k] += v
                if event["type"] == "turn/end":
                    end = event["data"].get("reason")
            if msg.get("method") == "session.status" and params.get("status") == "idle" and end:
                stop = end
                break
    except (RuntimeError, ValueError, OSError, TimeoutError) as error:
        stop = {"kind": "technical_failure", "detail": str(error)}
    finally:
        host.close(orderly=True)

    rows, tail = runner.read_committed(run_dir / "sdk-receipts.jsonl")
    assert not tail, f"Corrupt journal tail in {mode}"
    assert probe_out.exists(), f"Missing probe output for {mode}: stop={stop}"
    data = json.loads(probe_out.read_text(encoding="utf-8"))
    assert data["paid_model_requests"] == 0, f"Paid request leaked in {mode}"
    assert data["provider_start_intercepted"] >= 1, f"Guard did not fire in {mode}"
    assert dict(usage) == {}, f"Unexpected usage in {mode}: {dict(usage)}"
    assert data.get("finish") == "passed", f"Probe failed in {mode}: {data.get('error')}"
    data["session_stop"] = stop
    data["wall_seconds"] = round(runner.time.monotonic() - host.start, 3)
    data["journal_lines"] = len(rows)
    data["storage"] = inspect_storage(home, cache)
    return data


def main() -> None:
    OUT_ROOT.mkdir(parents=True, exist_ok=True)
    cases = [
        ("C_dynamic_full_accept", "C", "dynamic", True, False),
        ("B_dynamic", "B", "dynamic", True, False),
        ("C_static", "C", "static", True, False),
        ("C_dynamic_fallback", "C", "dynamic", False, False),
        ("explicit_full", "C", "static", True, True),
    ]
    selected = set(sys.argv[1:])
    results = json.loads(SUMMARY_PATH.read_text(encoding="utf-8")) if (selected and SUMMARY_PATH.exists()) else {}
    for mode, cond, disc, dyn, full_a in cases:
        if selected and mode not in selected:
            continue
        print(f"Running {mode} (cond={cond}, disc={disc}, dyn={dyn}, full={full_a})...", flush=True)
        res = run_case(mode, cond, disc, dyn, full_a)
        results[mode] = res
        print(
            f"  -> {mode}: finish={res['finish']} init_tools={res['initial_surface']['tool_count']} "
            f"final_tools={res['final_surface']['tool_count']} wall={res['wall_seconds']}s paid={res['paid_model_requests']}",
            flush=True,
        )
    SUMMARY_PATH.parent.mkdir(parents=True, exist_ok=True)
    SUMMARY_PATH.write_text(json.dumps(results, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Saved {SUMMARY_PATH}")


if __name__ == "__main__":
    main()
