"""Run sequential matched request-sequence benchmark & parity suite on M02 (750f) and M08 (2400f).

Arms:
  A: Frozen baseline VisuReach (c5e5ea8) + frozen EvidenWeft (f00a4b3) + frozen PrediLoom (9e21208)
  B: Integrated CR-08 VisuReach (bm01/cr08-integrated) demandScope='capability' + CR-08 EvidenWeft (bm01/cr08-win-fix) + frozen PrediLoom
  C: Integrated CR-08 VisuReach (bm01/cr08-integrated) demandScope='scope'      + CR-08 EvidenWeft (bm01/cr08-win-fix) + frozen PrediLoom

Uses a Win32 Job Object to record OS-level tree CPU time, peak memory commit,
total spawned processes, and I/O byte counts, plus a benchmark-only subprocess hook
to count FFmpeg/FFprobe invocations by class without editing any repository code.
"""
from __future__ import annotations

from collections import Counter
import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
import verify_cr08_parity as parity  # noqa: E402

NODE_EXE = Path("C:/Users/Administrator/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node.exe")
SEQUENCE_JS = Path(__file__).resolve().parent / "bm01_cr08_sequence.mjs"
MANIFEST = json.loads((Path(__file__).resolve().parent.parent / "TASK_MANIFEST.json").read_text(encoding="utf-8"))

FROZEN_PLUGIN = Path("D:/codex/ic01r/install/node_modules/@local/dsh-video-observer")
FROZEN_PYTHON = Path("D:/codex/p1-transition/ic01-agent-2026-12-04/frozen/venv/Scripts/python.exe")
FROZEN_EVIDENWEFT = Path("D:/codex/p1-transition/ic01-agent-2026-12-04/frozen/EvidenWeft")
FROZEN_PREDILOOM = Path("D:/codex/p1-transition/ic01-agent-2026-12-04/frozen/PrediLoom")

CR08_PLUGIN = Path("D:/vbm01/install/visureach-cr08/node_modules/@local/dsh-video-observer")
CR08_PYTHON = Path("D:/vbm01/cr08-venv/Scripts/python.exe")
CR08_SITE = Path("D:/vbm01/cr08-venv/Lib/site-packages")

OUT_ROOT = Path("D:/vbm01/cr08_benchmark")

MEDIA_SPECS = {
    "M02": {
        "video": MANIFEST["sources"]["M02_micro_transient"]["file"],
        "meta": {
            "range1": [6, 15],
            "range2": [12, 20],
            "overlapAmr": [9, 14],
            "refineIdx": 11,
            "figureIdx": 10,
            "evoRange": [16, 37],
            "firstOriginalIdx": [3, 39],
            "roi": [4, 4, 230, 150],
        },
    },
    "M08": {
        "video": MANIFEST["sources"]["M08_long_monitor"]["file"],
        "meta": {
            "range1": [6, 15],
            "range2": [12, 20],
            "overlapAmr": [9, 14],
            "refineIdx": 11,
            "figureIdx": 10,
            "evoRange": [285, 325],  # Crosses the 30.0s analysis-window boundary (28.5s..32.5s @ 10fps)
            "firstOriginalIdx": [3, 39],
            "roi": [4, 4, 230, 150],
        },
    },
}

# --- Win32 Job Object Accounting ---
kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
JobObjectBasicAccountingInformation = 1
JobObjectBasicAndIoAccountingInformation = 8
JobObjectExtendedLimitInformation = 9
JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000


class LARGE_INTEGER(ctypes.Structure):
    _fields_ = [("QuadPart", ctypes.c_longlong)]


class JOBOBJECT_BASIC_ACCOUNTING_INFORMATION(ctypes.Structure):
    _fields_ = [
        ("TotalUserTime", LARGE_INTEGER),
        ("TotalKernelTime", LARGE_INTEGER),
        ("ThisPeriodTotalUserTime", LARGE_INTEGER),
        ("ThisPeriodTotalKernelTime", LARGE_INTEGER),
        ("TotalPageFaultCount", wintypes.DWORD),
        ("TotalProcesses", wintypes.DWORD),
        ("ActiveProcesses", wintypes.DWORD),
        ("TotalTerminatedProcesses", wintypes.DWORD),
    ]


class IO_COUNTERS(ctypes.Structure):
    _fields_ = [
        ("ReadOperationCount", ctypes.c_uint64),
        ("WriteOperationCount", ctypes.c_uint64),
        ("OtherOperationCount", ctypes.c_uint64),
        ("ReadTransferCount", ctypes.c_uint64),
        ("WriteTransferCount", ctypes.c_uint64),
        ("OtherTransferCount", ctypes.c_uint64),
    ]


class JOBOBJECT_BASIC_AND_IO_ACCOUNTING_INFORMATION(ctypes.Structure):
    _fields_ = [
        ("BasicInfo", JOBOBJECT_BASIC_ACCOUNTING_INFORMATION),
        ("IoInfo", IO_COUNTERS),
    ]


class JOBOBJECT_BASIC_LIMIT_INFORMATION(ctypes.Structure):
    _fields_ = [
        ("PerProcessUserTimeLimit", LARGE_INTEGER),
        ("PerJobUserTimeLimit", LARGE_INTEGER),
        ("LimitFlags", wintypes.DWORD),
        ("MinimumWorkingSetSize", ctypes.c_size_t),
        ("MaximumWorkingSetSize", ctypes.c_size_t),
        ("ActiveProcessLimit", wintypes.DWORD),
        ("Affinity", ctypes.c_size_t),
        ("PriorityClass", wintypes.DWORD),
        ("SchedulingClass", wintypes.DWORD),
    ]


class JOBOBJECT_EXTENDED_LIMIT_INFORMATION(ctypes.Structure):
    _fields_ = [
        ("BasicLimitInformation", JOBOBJECT_BASIC_LIMIT_INFORMATION),
        ("IoInfo", IO_COUNTERS),
        ("ProcessMemoryLimit", ctypes.c_size_t),
        ("JobMemoryLimit", ctypes.c_size_t),
        ("PeakProcessMemoryUsed", ctypes.c_size_t),
        ("PeakJobMemoryUsed", ctypes.c_size_t),
    ]


def force_rmtree(path: Path) -> None:
    def _clear_ro(func, target, _exc):
        os.chmod(target, stat.S_IWRITE)
        func(target)

    if path.exists():
        shutil.rmtree(path, onexc=_clear_ro)


def write_subprocess_hook(hook_dir: Path) -> None:
    hook_dir.mkdir(parents=True, exist_ok=True)
    (hook_dir / "sitecustomize.py").write_text(
        """import json, os, pathlib, subprocess, time
_LOG = os.environ.get("CR08_PROCESS_LOG")
if _LOG:
    _orig_popen = subprocess.Popen

    def _classify(cmd):
        if isinstance(cmd, (list, tuple)) and cmd:
            exe = pathlib.Path(str(cmd[0])).stem.lower()
            args = [str(a) for a in cmd[1:]]
        else:
            s = str(cmd)
            exe = s.split()[0].lower()
            args = s.split()[1:]
        joined = " ".join(args)
        if "-version" in args:
            return exe, "version"
        if "ffprobe" in exe:
            return exe, ("exact_clock" if ("-show_frames" in args or "frame=" in joined) else "probe")
        if "ffmpeg" in exe:
            return exe, ("analysis_raster" if "rawvideo" in args else "original_or_derived")
        return exe, "other"

    class _TrackedPopen(_orig_popen):
        def __init__(self, args, *p, **kw):
            self._cr08_exe, self._cr08_kind = _classify(args)
            self._cr08_t0 = time.perf_counter()
            self._cr08_logged = False
            try:
                with open(_LOG, "a", encoding="utf-8") as fh:
                    fh.write(json.dumps({"event": "start", "exe": self._cr08_exe, "kind": self._cr08_kind}) + "\\n")
            except OSError:
                pass
            super().__init__(args, *p, **kw)

        def _cr08_log_exit(self, rc):
            if not self._cr08_logged and rc is not None:
                self._cr08_logged = True
                try:
                    with open(_LOG, "a", encoding="utf-8") as fh:
                        fh.write(json.dumps({
                            "event": "exit",
                            "exe": self._cr08_exe,
                            "kind": self._cr08_kind,
                            "status": rc,
                            "wall_ms": round(1000.0 * (time.perf_counter() - self._cr08_t0), 3),
                        }) + "\\n")
                except OSError:
                    pass

        def wait(self, timeout=None):
            rc = super().wait(timeout=timeout)
            self._cr08_log_exit(rc)
            return rc

        def poll(self):
            rc = super().poll()
            self._cr08_log_exit(rc)
            return rc

    subprocess.Popen = _TrackedPopen
""",
        encoding="utf-8",
    )


def run_in_job(cmd: list[str], env: dict[str, str], log_path: Path, timeout: int = 300) -> dict:
    job = kernel32.CreateJobObjectW(None, None)
    if not job:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        ext = JOBOBJECT_EXTENDED_LIMIT_INFORMATION()
        ext.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if not kernel32.SetInformationJobObject(
            job, JobObjectExtendedLimitInformation, ctypes.byref(ext), ctypes.sizeof(ext)
        ):
            raise ctypes.WinError(ctypes.get_last_error())

        creationflags = 0x01000000  # CREATE_BREAKAWAY_FROM_JOB
        started = time.perf_counter()
        with log_path.open("w", encoding="utf-8") as log_f:
            try:
                proc = subprocess.Popen(
                    cmd, env=env, stdout=log_f, stderr=subprocess.STDOUT, creationflags=creationflags
                )
            except OSError:
                proc = subprocess.Popen(cmd, env=env, stdout=log_f, stderr=subprocess.STDOUT)
            handle = proc._handle
            assigned = kernel32.AssignProcessToJobObject(job, int(handle))
            rc = proc.wait(timeout=timeout)
        wall_ms = 1000.0 * (time.perf_counter() - started)

        io_info = JOBOBJECT_BASIC_AND_IO_ACCOUNTING_INFORMATION()
        ext_out = JOBOBJECT_EXTENDED_LIMIT_INFORMATION()
        ret_len = wintypes.DWORD(0)
        q1 = kernel32.QueryInformationJobObject(
            job, JobObjectBasicAndIoAccountingInformation, ctypes.byref(io_info), ctypes.sizeof(io_info), ctypes.byref(ret_len)
        )
        q2 = kernel32.QueryInformationJobObject(
            job, JobObjectExtendedLimitInformation, ctypes.byref(ext_out), ctypes.sizeof(ext_out), ctypes.byref(ret_len)
        )
        if rc != 0:
            raise RuntimeError(f"Command failed (rc={rc}): {' '.join(cmd)}\nSee {log_path}")
        if not assigned or not q1 or not q2:
            return {"runner_wall_ms": round(wall_ms, 2), "job_accounting": False}
        return {
            "runner_wall_ms": round(wall_ms, 2),
            "job_accounting": True,
            "user_cpu_seconds": round(io_info.BasicInfo.TotalUserTime.QuadPart / 1e7, 4),
            "system_cpu_seconds": round(io_info.BasicInfo.TotalKernelTime.QuadPart / 1e7, 4),
            "total_cpu_seconds": round(
                (io_info.BasicInfo.TotalUserTime.QuadPart + io_info.BasicInfo.TotalKernelTime.QuadPart) / 1e7, 4
            ),
            "total_processes": int(io_info.BasicInfo.TotalProcesses),
            "peak_job_memory_kib": int(ext_out.PeakJobMemoryUsed // 1024),
            "peak_process_memory_kib": int(ext_out.PeakProcessMemoryUsed // 1024),
            "io_read_bytes": int(io_info.IoInfo.ReadTransferCount),
            "io_write_bytes": int(io_info.IoInfo.WriteTransferCount),
            "io_read_ops": int(io_info.IoInfo.ReadOperationCount),
            "io_write_ops": int(io_info.IoInfo.WriteOperationCount),
        }
    finally:
        kernel32.CloseHandle(job)


def summarize_processes(log_path: Path) -> dict:
    if not log_path.exists():
        return {"events": 0, "by_kind": {}}
    kinds = Counter()
    wall_by_kind = Counter()
    events = 0
    for line in log_path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        row = json.loads(line)
        if row.get("event") == "exit":
            events += 1
            k = row.get("kind", "other")
            kinds[k] += 1
            wall_by_kind[k] += float(row.get("wall_ms", 0.0))
    return {
        "total_media_subprocesses": events,
        "by_kind": dict(kinds),
        "wall_ms_by_kind": {k: round(v, 2) for k, v in wall_by_kind.items()},
    }


def summarize_cache(cache_dir: Path) -> dict:
    files = [p for p in cache_dir.rglob("*") if p.is_file()]
    units_dir = next(cache_dir.glob("observer-index-v5/*/computation-units"), None)
    unit_receipts = len(list(units_dir.rglob("complete.json"))) if units_dir and units_dir.exists() else 0
    req_receipts = len(list(cache_dir.glob("observer-index-v5/*/requests/*/complete.json")))
    raw_rasters = sum(1 for p in files if p.suffix == ".raw")
    native_pngs = sum(1 for p in files if p.parent.name == "native" and p.suffix == ".png")
    return {
        "total_bytes": sum(p.stat().st_size for p in files),
        "total_files": len(files),
        "raw_raster_files": raw_rasters,
        "native_png_files": native_pngs,
        "computation_unit_receipts": unit_receipts,
        "request_receipts": req_receipts,
    }


def run_arm(media_id: str, arm: str, hook_dir: Path, timeout: int = 2400) -> dict:
    spec = MEDIA_SPECS[media_id]
    target = OUT_ROOT / media_id / arm
    force_rmtree(target)
    target.mkdir(parents=True, exist_ok=True)
    proc_log = target / "processes.jsonl"

    if arm == "A":
        plugin, ew, pl, py = FROZEN_PLUGIN, FROZEN_EVIDENWEFT, FROZEN_PREDILOOM, FROZEN_PYTHON
    else:
        plugin, ew, pl, py = CR08_PLUGIN, CR08_SITE, CR08_SITE, CR08_PYTHON

    env = os.environ | {
        "CR08_PROCESS_LOG": str(proc_log),
        "CR08_REAL_FFPROBE": shutil.which("ffprobe") or "ffprobe",
        "PYTHONPATH": str(hook_dir) + (os.pathsep + os.environ["PYTHONPATH"] if os.environ.get("PYTHONPATH") else ""),
    }
    cmd = [
        str(NODE_EXE),
        str(SEQUENCE_JS),
        str(plugin),
        str(ew),
        str(pl),
        str(py),
        spec["video"],
        arm,
        str(target),
        json.dumps(spec["meta"]),
    ]
    print(f"  [{media_id}] Running arm {arm}...", flush=True)
    metrics = run_in_job(cmd, env, target / "tool-run.log", timeout=timeout)
    seq = json.loads((target / "sequence.json").read_text(encoding="utf-8"))
    proc_summary = summarize_processes(proc_log)
    cache_summary = summarize_cache(target / "cache")
    print(
        f"    -> {media_id}/{arm}: open={seq['open_ms']}ms first_orig={seq['first_original_cumulative_ms']}ms "
        f"pre_full={seq['pre_full_cumulative_ms']}ms total={seq['total_ms']}ms "
        f"cpu={metrics.get('total_cpu_seconds')}s peak_kib={metrics.get('peak_job_memory_kib')} "
        f"rasters={proc_summary['by_kind'].get('analysis_raster', 0)} cache_mb={round(cache_summary['total_bytes']/1048576, 3)}",
        flush=True,
    )
    arm_summary = {
        "metrics": metrics,
        "processes": proc_summary,
        "cache": cache_summary,
        "sequence_summary": {
            "source_frames": seq["source_frames"],
            "open_ms": seq["open_ms"],
            "first_original_cumulative_ms": seq["first_original_cumulative_ms"],
            "pre_full_cumulative_ms": seq["pre_full_cumulative_ms"],
            "explicit_full_ms": seq["explicit_full_ms"],
            "total_ms": seq["total_ms"],
            "stages": [
                {
                    "label": r["label"],
                    "tool": r["tool"],
                    "ms": r["ms"],
                    "cumulative_ms": r["cumulative_ms"],
                    "cache_hit": r["cache_hit"],
                    "media_processes": r["media_processes"],
                    "media_process_kinds": r["media_process_kinds"],
                    "computation": r["computation"],
                }
                for r in seq["receipts"]
            ],
        },
    }
    (target / "arm_summary.json").write_text(json.dumps(arm_summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return arm_summary


def main() -> None:
    OUT_ROOT.mkdir(parents=True, exist_ok=True)
    hook_dir = OUT_ROOT / "_pyhook"
    write_subprocess_hook(hook_dir)

    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("media", nargs="*", default=["M02", "M08"])
    ap.add_argument("--arms", default="ABC")
    args = ap.parse_args()

    selected_media = args.media
    arms_order = tuple(args.arms)
    summary_path = OUT_ROOT / "benchmark_and_parity.json"
    summary = json.loads(summary_path.read_text(encoding="utf-8")) if summary_path.exists() else {"paid_model_calls": 0, "media": {}}

    for media_id in selected_media:
        arms_data = dict(summary["media"].get(media_id, {}).get("arms", {}))
        for arm in arms_order:
            cached_summary = OUT_ROOT / media_id / arm / "arm_summary.json"
            if cached_summary.exists() and (OUT_ROOT / media_id / arm / "sequence.json").exists():
                arms_data[arm] = json.loads(cached_summary.read_text(encoding="utf-8"))
                print(f"  [{media_id}] Reusing completed arm {arm} from {cached_summary}", flush=True)
            else:
                arms_data[arm] = run_arm(media_id, arm, hook_dir, timeout=3600)
        summary["media"][media_id] = {"arms": arms_data, "parity": summary["media"].get(media_id, {}).get("parity")}
        if all(a in arms_data for a in ("A", "B", "C")):
            print(f"  [{media_id}] Verifying strict parity (missing + extra across B & C vs A)...", flush=True)
            parity_rep = parity.check_media(OUT_ROOT / media_id)
            (OUT_ROOT / media_id / "parity.json").write_text(json.dumps(parity_rep, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
            assert parity_rep["passed"], f"Strict parity failed on {media_id}"
            summary["media"][media_id]["parity"] = parity_rep
            print(f"    -> {media_id} PARITY PASSED (all_scoped_sets_equal={parity_rep['all_scoped_sets_equal']}, all_derived_equal={parity_rep['all_derived_equal']})", flush=True)
        summary_path.write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    print(f"Saved {summary_path}")


if __name__ == "__main__":
    main()
