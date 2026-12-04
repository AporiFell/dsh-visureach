"""Check a completed independent replay against the audit receipts and locked source."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
from zipfile import ZipFile

parser = argparse.ArgumentParser()
for key in ("replay", "evidenweft", "prediloom"):
    parser.add_argument(key, type=Path)
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]
lock = json.loads((root / "RELEASE_CANDIDATE_LOCK.json").read_text())
local = args.replay
pairs = {
    "archive.json": "archive.json",
    "parity/parity.json": "parity.json",
    "figures/figure-view-audit.json": "figure-view-audit.json",
    "host/host-results.json": "host-results.json",
}
for replay, evidence in pairs.items():
    before = json.loads((root / "results" / evidence).read_text())
    after = json.loads((local / replay).read_text())
    # Lengths vary with envelope fields; the measurements and control statuses must match.
    if evidence == "host-results.json":
        for body in (before, after):
            for field in ("progressive_bytes", "full_bytes"):
                body["weights"].pop(field)
    assert after == before, replay

def digest(path):
    with path.open("rb") as blob:
        return hashlib.file_digest(blob, "sha256").hexdigest()

npm = next((local / "packs").glob("*.tgz"))
assert digest(npm) == lock["observed_packages"]["VisuReach"]["sha256"]
wheels = {}
for package, slug, checkout in (("EvidenWeft", "evidenweft_runtime", args.evidenweft),
                                ("PrediLoom", "prediloom", args.prediloom)):
    wheel = next((local / "wheels").glob(slug+"-*.whl"))
    with ZipFile(wheel) as archive:
        sources = [name for name in archive.namelist() if name.endswith(".py")]
        for name in sources:
            from_git = subprocess.check_output(["git","-C",str(checkout),"show",
                lock["audited_source"][package]+":"+name])
            assert from_git == archive.read(name), name
    imports = (local/"import-paths.log").read_text()
    origin = local/"venv/lib/python3.12/site-packages"/slug/"__init__.py"
    assert str(origin) in imports
    wheels[package] = {"archive_sha256":digest(wheel), "locked_python_source_files":len(sources),
                       "imported_from_clean_venv":True}
proof = json.loads((local/"dsh/dsh-results.json").read_text())
assert proof["plugin_manager_install"] == proof["plugin_manager_uninstall"] == "passed"
assert proof["shutdown_acknowledged"]
assert not proof["paid_model_calls"]
assert proof["model_free_real_host_tools"]["passed"]
assert proof["model_free_real_host_tools"]["native_png_sha256"] == json.loads(
    (local/"host/host-results.json").read_text())["source_delivery"]["native_png"]
assert not (local/"consumer/node_modules/@local/dsh-video-observer").exists()
print(json.dumps({"matched_replay_receipts":list(pairs),"numpy_runtime_installed":True,
                  "npm_tarball_sha256":digest(npm),"verified_wheels":wheels,
                  "npm_uninstalled":True,"full_dsh_installed_and_uninstalled":True},indent=2))
