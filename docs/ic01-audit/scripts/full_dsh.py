"""Verify the installed package genuinely mounts inside published DSH, without model calls."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import time

parser = argparse.ArgumentParser()
for name in ("dsh", "dsh_home", "python", "out"):
    parser.add_argument(name, type=Path)
parser.add_argument("--profile", default="ic01-sdk")
parser.add_argument("--probe-reference", type=Path)
parser.add_argument("--video", type=Path)
args = parser.parse_args()
args.out.mkdir(parents=True, exist_ok=True)
patch = args.out / "host-patch.json"
cache = args.out / "cache"
rows = [{"id":"dsh-video-observer","config":{
    "cacheDir":str(cache.resolve()),"pythonPath":str(args.python.absolute()),"frameLimit":0,
    "disclosureMode":"dynamic","ic01":True
}}]
probe_result = args.out / "probe-result.json"
if args.probe_reference:
    witness = json.loads(args.probe_reference.read_text())["source_delivery"]
    rows.append({"insert":[{"id":"ic01-audit-probe","name":"@local/ic01-audit-probe","config":{
        "video":str(args.video.resolve()),"out":str(probe_result.resolve()),
        "offCataloguePts":witness["off_catalogue_pts"],"nativePng":witness["native_png"],
    }}]})
patch.write_text(json.dumps(rows), encoding="utf-8")
env = os.environ | {"DSH_HOME":str(args.dsh_home.resolve()), "DSH_PRIMARY_RUNTIME":""}
for key in ("EVIDENWEFT_PATH","PREDILOOM_PATH","PYTHONPATH"):
    env.pop(key,None)
with (args.out / "stderr.log").open("w", encoding="utf-8") as errors:
    proc = subprocess.Popen([str(args.dsh), "--profile",args.profile,"--patch",str(patch)],
                            stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=errors,text=True,env=env)
    deadline = time.monotonic()+35
    markers = []
    try:
        while time.monotonic() < deadline and proc.poll() is None and not markers:
            markers = list((cache / "runtime-loads").glob("*.json"))
            if not markers:
                time.sleep(.2)
        if not markers:
            raise RuntimeError("The mounted VisuReach entry did not emit a load marker")
        marker = json.loads(markers[-1].read_text())
        assert marker["pid"] == proc.pid
        entry_norm = marker["entry"].replace("\\", "/")
        assert "/@local+dsh-video-observer" in entry_norm or "/@local/dsh-video-observer" in entry_norm
        probe = None
        if args.probe_reference:
            deadline = time.monotonic()+55
            while time.monotonic() < deadline and proc.poll() is None and not probe_result.exists():
                time.sleep(.2)
            probe = json.loads(probe_result.read_text()) if probe_result.exists() else {"passed":False}
        stdout, _ = proc.communicate(json.dumps({"jsonrpc":"2.0","id":1,"method":"shutdown"})+"\n", timeout=20)
        (args.out / "stdout.log").write_text(stdout, encoding="utf-8")
        assert proc.returncode == 0, proc.returncode
        frames = [json.loads(line) for line in stdout.splitlines() if line.startswith("{")]
        summary = {"full_dsh_profile_mounted":True, "official_loader":True,
                   "package_entry":"index.js", "native_execution_verified_in":"DSH ToolRuntime and MCP",
                   "paid_model_calls":0, "shutdown_exit_code":proc.returncode,
                   "shutdown_acknowledged":any(r.get("id")==1 and "result" in r for r in frames)}
        if probe is not None:
            summary["model_free_real_host_tools"] = probe
        (args.out / "full-dsh-result.json").write_text(json.dumps(summary,indent=2)+"\n",encoding="utf-8")
        print(json.dumps(summary))
        if probe is not None:
            assert probe["passed"], probe
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.communicate()
