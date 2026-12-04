#!/usr/bin/env bash
set -euo pipefail
scripts=$(cd "$(dirname "$0")" && pwd)
dsh=${1:?Path to the installed DSH CLI}
python=${2:?Path to venv Python}
package=$(realpath "${3:?Path to the candidate tarball}")
video=$(realpath "${4:?Path to the synthetic video}")
receipt=$(realpath "${5:?Path to MCP and ToolRuntime host-results.json}")
out=$(realpath -m "${6:?New output directory}")
mkdir -p "$out/probe-package"
export DSH_HOME="$out/profile-state"
export DSH_PRIMARY_RUNTIME=
profile=ic01-sdk
cp "$scripts/full_dsh_probe.mjs" "$out/probe-package/index.mjs"
printf '%s\n' '{"name":"@local/ic01-audit-probe","version":"0.0.1","type":"module","exports":"./index.mjs"}' \
  > "$out/probe-package/package.json"
(cd "$out/probe-package" && npm --cache "$out/npm-cache" pack --json --pack-destination "$out") > "$out/probe-pack.json"
"$dsh" --profile "$profile" --from-default-profile sdk --dump-config > "$out/initial-config.log"
"$dsh" plugin --profile "$profile" add "$package" "$out/local-ic01-audit-probe-0.0.1.tgz" --store-dir "$out/store" --ignore-scripts \
  > "$out/install.log" 2>&1
"$dsh" --profile "$profile" --dump-config > "$out/installed-config.log"
rg -q '^  name: .@local/dsh-video-observer' "$out/installed-config.log"
"$python" -B "$scripts/full_dsh.py" "$dsh" "$DSH_HOME" "$python" "$out/real-host" \
  --profile "$profile" --probe-reference "$receipt" --video "$video"
"$dsh" plugin --profile "$profile" remove @local/dsh-video-observer @local/ic01-audit-probe \
  --store-dir "$out/store" > "$out/uninstall.log" 2>&1
"$dsh" --profile "$profile" --dump-config > "$out/uninstalled-config.log"
test ! -e "$DSH_HOME/profiles/$profile/node_modules/@local/dsh-video-observer"
test ! -e "$DSH_HOME/profiles/$profile/node_modules/@local/ic01-audit-probe"
if rg -q '^  name: .@local/dsh-video-observer' "$out/uninstalled-config.log"; then
  echo 'Removed plugin still appears in official DSH composition' >&2
  exit 1
fi
"$python" - "$out/real-host/full-dsh-result.json" "$out/dsh-results.json" <<'PY'
import json
from pathlib import Path
import sys

proof = json.loads(Path(sys.argv[1]).read_text())
proof["plugin_manager_install"] = "passed"
proof["plugin_manager_uninstall"] = "passed"
proof["uninstalled_manifest_entry_absent"] = True
proof["uninstalled_installed_package_absent"] = True
Path(sys.argv[2]).write_text(json.dumps(proof, indent=2) + "\n", encoding="utf-8")
PY
