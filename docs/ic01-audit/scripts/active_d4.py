"""Verify independent D4 shutdown on an actual nonempty D4 source."""
import argparse
import json
from pathlib import Path

from evidenweft_runtime import index_full_source
from parity import flat_nominations, read

parser = argparse.ArgumentParser()
for key in ("source", "runtime", "reference", "out"):
    parser.add_argument(key, type=Path)
args = parser.parse_args()
m = index_full_source(args.source, args.out, runtime_root=args.runtime, disabled_dimensions=("D4",))
before = flat_nominations(read(args.reference))
after = flat_nominations(read(args.out/"catalog.json"))
assert before["D4"] and not after["D4"]
assert all(before[d] == after[d] for d in before if d != "D4")
print(json.dumps({"source_sha256":m["video_sha256"],"time_base":m["time_base"],
                  "D4_before":len(before["D4"]),"D4_after":len(after["D4"]),
                  "remaining_dimensions_exact":True},indent=2))
