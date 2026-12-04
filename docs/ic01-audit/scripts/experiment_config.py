"""Generate the three checked MCP configurations without starting an Agent."""
import argparse
import json
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("python", type=Path)
parser.add_argument("cache", type=Path)
parser.add_argument("out", type=Path)
args = parser.parse_args()
spec = json.loads((Path(__file__).resolve().parent.parent / "experiment-conditions.json").read_text())
common = {key: spec["common"][key] for key in (
    "ic01", "fullSourceIndex", "frameLimit", "sampleFps", "purposeGate",
)}
args.out.mkdir(parents=True, exist_ok=True)
for arm, profile in spec["profiles"].items():
    config = common | {
        "pythonPath": str(args.python.absolute()),
        "cacheDir": str(args.cache.absolute()),
        "experimentCondition": profile["experimentCondition"],
    }
    (args.out / f"mcp-{arm}.json").write_text(json.dumps(config,indent=2)+"\n",encoding="utf-8")
