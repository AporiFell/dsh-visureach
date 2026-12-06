"""Run the A/B/C product request sequence and record actual subprocess activity on Linux."""
from pathlib import Path
import argparse
import json
import os
import shutil
import subprocess
from time import perf_counter

HERE = Path(__file__).resolve().parent


def executable_probes(folder):
    folder.mkdir(parents=True, exist_ok=True)
    for tool in ("ffmpeg", "ffprobe"):
        binary = shutil.which(tool)
        if not binary:
            raise FileNotFoundError(tool)
        # Store only operation class and per-process resource counters.
        path = folder / tool
        path.write_text(f"""#!{shutil.which('python3')}
import json, os, resource, subprocess, sys, time
args = sys.argv[1:]
name = {tool!r}
kind = ('version' if '-version' in args else
        'exact_clock' if name == 'ffprobe' and ('-show_frames' in args or 'frame=' in ' '.join(args)) else
        'probe' if name == 'ffprobe' else
        'analysis_raster' if 'rawvideo' in args else 'original_or_derived')
log = os.environ['CR08_PROCESS_LOG']
with open(log,'a') as stream:
    stream.write(json.dumps({{'event':'start','kind':kind}}) + '\\n')
started = time.perf_counter()
status = subprocess.call([{binary!r}, *args])
usage = resource.getrusage(resource.RUSAGE_CHILDREN)
with open(log,'a') as stream:
    stream.write(json.dumps({{'event':'exit','kind':kind,'status':status,
        'wall_ms':1000*(time.perf_counter()-started),'peak_rss_kib':usage.ru_maxrss,
        'blocks_read':usage.ru_inblock,'blocks_written':usage.ru_oublock}}) + '\\n')
sys.exit(status)
""", encoding="utf-8")
        path.chmod(0o755)


def run(args):
    out = args.out.resolve()
    out.mkdir(parents=True, exist_ok=True)
    probes = out / "bin"
    executable_probes(probes)
    timings = {}
    for arm in args.arms:
        target = out / arm
        target.mkdir(exist_ok=False)
        plugin = args.frozen_plugin if arm == "A" else args.plugin
        runtime = args.frozen_runtime if arm == "A" else args.runtime
        env = os.environ | {"PATH": str(probes) + os.pathsep + os.environ["PATH"],
                            "CR08_PROCESS_LOG": str(target / "processes.jsonl"),
                            "CR08_REAL_FFPROBE": shutil.which("ffprobe")}
        started = perf_counter()
        with (target / "tool-run.log").open("w") as log:
            command = ["node", str(HERE / "request_sequence.mjs"), str(plugin), str(runtime),
                       str(args.prediloom), str(args.python), str(args.video), arm, str(target)]
            child = subprocess.Popen(command, env=env, stdout=log, stderr=log)
            _, status, usage = os.wait4(child.pid, 0)
            child.returncode = os.waitstatus_to_exitcode(status)
            if child.returncode:
                raise subprocess.CalledProcessError(child.returncode, command)
        timings[arm] = {"runner_wall_ms": 1000 * (perf_counter() - started),
                        "peak_child_rss_kib": usage.ru_maxrss, "block_inputs": usage.ru_inblock,
                        "block_outputs": usage.ru_oublock, "user_cpu_seconds": usage.ru_utime,
                        "system_cpu_seconds": usage.ru_stime}
    (out / "runner.json").write_text(json.dumps(timings, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    for field in ("out", "plugin", "runtime", "frozen-plugin", "frozen-runtime", "prediloom", "python", "video"):
        parser.add_argument("--" + field, type=Path, required=True)
    parser.add_argument("--arms", default="ABC")
    run(parser.parse_args())
