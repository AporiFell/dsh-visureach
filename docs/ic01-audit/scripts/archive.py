"""Independently verify the declared archive blobs against both repos."""
import argparse
import json
from pathlib import Path
import subprocess

parser = argparse.ArgumentParser()
parser.add_argument("archive", type=Path)
parser.add_argument("research", type=Path)
args = parser.parse_args()
counts = {}
for path in sorted(args.archive.glob("research/*/PROVENANCE.json")):
    item = json.loads(path.read_text())
    for row in item["frozen_files"]:
        reference = subprocess.check_output(
            ["git", "-C", str(args.research), "rev-parse", f"{item['revision']}:{row['path']}"],
            text=True,
        ).strip()
        archived = subprocess.check_output(
            ["git", "-C", str(args.archive), "hash-object", str((args.archive / row["path"]).resolve())],
            text=True,
        ).strip()
        assert archived == reference == row["git_blob"], row["path"]
    counts[path.parent.name] = len(item["frozen_files"])
assert sum(counts.values()) == 120
print(json.dumps({"total":120,"matching":120,"by_stage":counts},indent=2))
