"""Count actual FFmpeg/FFprobe invocations without logging media paths."""
import argparse
from collections import Counter
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from time import perf_counter

parser = argparse.ArgumentParser()
for key in ("package", "video", "out"):
    parser.add_argument(key, type=Path)
args = parser.parse_args()
args.out.mkdir(parents=True, exist_ok=True)
bin_dir = args.out / "decoder-trace"
bin_dir.mkdir(exist_ok=True)
trace = args.out / "decoder.jsonl"
for exe in ("ffmpeg", "ffprobe"):
    original = shutil.which(exe)
    if not original:
        raise RuntimeError(f"Required decoder is unavailable: {exe}")
    py_wrapper = bin_dir / f"_{exe}_trace.py"
    py_wrapper.write_text(
        "from pathlib import Path\n"
        "import json,os,subprocess,sys\n"
        f"exe={exe!r}; target={original!r}\n"
        "args=sys.argv[1:]\n"
        "phase = ('version' if '-version' in args else "
        "('frame_clock_probe' if '-show_frames' in args else 'other_probe') if exe=='ffprobe' else "
        "'sparse_rasters' if any(a.startswith('select=') for a in args) or '-filter_script:v' in args else "
        "'raw_rasters' if 'rawvideo' in args else 'other_decode')\n"
        "with Path(os.environ['IC01_DECODER_TRACE']).open('a',encoding='utf-8') as f:\n"
        "    f.write(json.dumps({'decoder':exe,'phase':phase})+'\\n')\n"
        "if os.name == 'nt':\n"
        "    raise SystemExit(subprocess.call([target, *args]))\n"
        "os.execv(target,[target,*args])\n",
        encoding="utf-8",
    )
    if os.name == "nt":
        wrapper = bin_dir / f"{exe}.cmd"
        wrapper.write_text(f'@echo off\r\n"{sys.executable}" -B "{py_wrapper}" %*\r\n', encoding="utf-8")
    else:
        wrapper = bin_dir / exe
        wrapper.write_text(f'#!/bin/sh\nexec "{sys.executable}" -B "{py_wrapper}" "$@"\n', encoding="utf-8")
        wrapper.chmod(0o755)
env = os.environ | {"PATH":str(bin_dir.absolute()) + os.pathsep + os.environ["PATH"],
                    "IC01_DECODER_TRACE":str(trace.absolute())}
for name in ("EVIDENWEFT_PATH", "PREDILOOM_PATH", "PYTHONPATH"):
    env.pop(name,None)


def bridge(op, values):
    trace.write_text("", encoding="utf-8")
    req = args.out / "request.json"
    req.write_text(json.dumps(values), encoding="utf-8")
    started = perf_counter()
    raw = subprocess.check_output([sys.executable,"-B",str(args.package/"python/ic01_bridge.py"),
                                   op,str(req)],env=env)
    counters = Counter(f"{item['decoder']}:{item['phase']}" for line in trace.read_text().splitlines()
                       if (item := json.loads(line)))
    return json.loads(raw), {"invocations":dict(sorted(counters.items())),
                             "elapsed_seconds":round(perf_counter()-started,3),
                             "bridge_json_bytes":len(raw)}


work = args.out / "candidate"
source = str(args.video.resolve())
opened, cold = bridge("index_full", {"video":source, "out":str(work), "keep_analysis":True})
manifest = opened["manifest"]
pts = [r["pts"] for r in manifest["pool"]]
current = {"video":source, "manifest_path":str(work/"manifest.json"),
           "catalog_path":manifest["catalog_path"], "routes_path":str(work/"routes.json"),
           "runtime_key":manifest["runtime_key"]}
rows = {"cold_index_with_relations":cold}
_, rows["nomination_intersection"] = bridge("resample", current | {"mode":"A","source_dimension":"D6","target_dimension":"D2"})
weighted = current | {"form":{"weights_for":["D2"]},"include_live_weights":True,"weight_carrier":"D6"}
first, rows["cold_native_weights"] = bridge("requirement_query", weighted)
again, rows["warm_native_weights"] = bridge("requirement_query", weighted)
assert first["native_measurement_cache_hit"] is False
assert again["native_measurement_cache_hit"] is True
assert first["dynamic_attribute_matrix"] == again["dynamic_attribute_matrix"]
_, rows["warm_b"] = bridge("resample", current | {"mode":"B","source_dimension":"D6","target_dimension":"D2"})
_, rows["warm_d_roi"] = bridge("resample", current | {"mode":"D","source_dimension":"D2","target_dimension":"D2",
                                                    "bounds_pts":pts[4:17:12],"roi":[0,0,100,80]})
_, rows["sparse_c"] = bridge("resample", current | {"mode":"C","target_dimension":"D2","context_pts":pts[::4]})
_, rows["scope_enumeration"] = bridge("amr_scope", current | {"bounds_pts":pts[4:17:12],"level":"space","roi":[0,0,100,80]})
_, rows["scope_with_dacf"] = bridge("amr_scope", current | {"bounds_pts":pts[4:17:12],"level":"space","roi":[0,0,100,80],
                                                           "include_dacf_advisory":True})
assert all(not rows[key]["invocations"] for key in ("nomination_intersection","warm_native_weights","warm_b","warm_d_roi"))
output = {"source_sha256":manifest["video_sha256"],"source_frames":len(pts),"operations":rows,
          "notes":["Counts are process invocations, not decoded GOPs or unique pixels.",
                   "Bridge bytes precede VisuReach paging; agent-facing envelope is measured in host-results.json."]}
(args.out/"cost-results.json").write_text(json.dumps(output,indent=2)+"\n",encoding="utf-8")
print(json.dumps(output,indent=2))
