#!/usr/bin/env bash
set -euo pipefail
self=$(cd "$(dirname "$0")" && pwd)
plugin=$(cd "$self/../../.." && pwd)
ew=$(realpath "${1:?EvidenWeft audit checkout}")
pl=$(realpath "${2:?PrediLoom audit checkout}")
archive=$(realpath "${3:?EvidenWeft-Archive frozen checkout}")
research=$(realpath "${4:?EvidenWeft CR-07 frozen checkout}")
scratch=$(realpath -m "${5:?CR-07 fixture scratch root}")
out=$(realpath -m "${6:?Empty or dedicated audit output root}")
mkdir -p "$out"/{packs,unpacked,python-runtime,python-prediloom,wheels,consumer,sdk}
python3.12 - "$self/../RELEASE_CANDIDATE_LOCK.json" "$plugin" "$ew" "$pl" "$archive" "$research" <<'PY'
import json
from pathlib import Path
import sys
import subprocess

lock = json.loads(Path(sys.argv[1]).read_text())
for key, path in zip(("VisuReach","EvidenWeft","PrediLoom","EvidenWeft-Archive","research_cr07"),sys.argv[2:],strict=True):
    pinned = lock["audited_source"][key]
    subprocess.run(["git","-C",path,"cat-file","-e",pinned+"^{commit}"], check=True)
    parts = ["video_observer_offline060"] if key == "VisuReach" else []
    subprocess.run(["git","-C",path,"diff","--quiet",pinned,"--",*parts], check=True)
PY
python3.12 -m venv "$out/venv"
python="$out/venv/bin/python"
git -C "$ew" archive HEAD | tar -xf - -C "$out/python-runtime"
git -C "$pl" archive HEAD | tar -xf - -C "$out/python-prediloom"
"$python" -m pip install -r "$out/python-runtime/requirements.txt" 'setuptools==84.2.1' 'wheel==0.48.0'
"$python" -m pip wheel --no-build-isolation --no-deps --wheel-dir "$out/wheels" \
  "$out/python-runtime" "$out/python-prediloom"
"$python" -m pip install --no-index "$out/wheels/"*.whl
"$python" -I -c 'import evidenweft_runtime,prediloom; print(evidenweft_runtime.__file__,prediloom.__file__)' > "$out/import-paths.log"
(cd "$plugin/video_observer_offline060" && npm --cache "$out/npm-cache" pack --json --pack-destination "$out/packs") > "$out/pack.json"
tar -xf "$out/packs/"*.tgz -C "$out/unpacked"
npm --cache "$out/npm-cache" install --prefix "$out/consumer" --ignore-scripts --no-audit --no-fund "$out/packs/"*.tgz
npm --cache "$out/npm-cache" install --prefix "$out/sdk" --ignore-scripts --no-audit --no-fund \
  @deepseek-ai/dsh-tools@0.2.0-rc.2 @deepseek-ai/dsh-scope@0.2.0-rc.2 @deepseek-ai/cordis@4.0.5
if [[ ! -f "$scratch/cr07/new/media/cr07-h-masked-return/source.mp4" ]]; then
  CR07_PYTHON="$python" "$research/research/cloud-cr07/reproduce.sh" "$scratch" "$plugin" "$pl"
fi
export PYTHONHASHSEED=0 OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1
unset EVIDENWEFT_PATH PREDILOOM_PATH PYTHONPATH
EVIDENWEFT_VISUREACH_RUNTIME="$out/unpacked/package" "$python" -B -m unittest discover -s "$ew/tests" -v
"$python" -B -m unittest discover -s "$pl/tests" -v
"$python" -B "$self/archive.py" "$archive" "$research" > "$out/archive.json"
"$python" -B "$self/parity.py" "$research" "$scratch" "$out/unpacked/package" "$out/parity"
node "$self/figures.mjs" "$research" "$scratch" "$out/unpacked/package" "$python" "$out/figures"
node "$self/host.mjs" "$out/unpacked/package" "$out/sdk/node_modules" "$python" \
  "$scratch/cr07/new/media/cr07-h-masked-return/source.mp4" \
  "$scratch/cr07/new/media/cr07-h-staggered-transfer/source.mp4" "$out/host"
npm --cache "$out/npm-cache" uninstall --prefix "$out/consumer" --ignore-scripts --no-audit --no-fund @local/dsh-video-observer
test ! -e "$out/consumer/node_modules/@local/dsh-video-observer"
