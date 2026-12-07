# Clean-Room Reproduction Guide (`REPRODUCTION_GUIDE`)

All deterministic benchmarks, unit tests, corpus integrity checks, offline trace replays, and 7-dimension statistical analyses can be reproduced **without access to historical Windows drives (`D:\vbm01`, `D:\agy`) and with ZERO paid LLM API calls**.

---

## 1. Prerequisites

- **Node.js**: `>= 24.x` (uses built-in `node:sqlite` and ES modules)
- **Python**: `>= 3.12`
- **Media Tools**: `ffmpeg` and `ffprobe` on `PATH`

---

## 2. Clone Pinned Repositories (`checkpoint-03-spatial-demand-candidate`)

```bash
mkdir visureach-workspace && cd visureach-workspace

# 1. VisuReach plugin + Codex handoff docs (branch includes docs/research-handoff/)
git clone --branch handoff/so02-codex-research https://github.com/AporiFell/dsh-visureach.git
# Verify frozen code commit matches tag checkpoint-03-spatial-demand-candidate:
git -C dsh-visureach rev-parse checkpoint-03-spatial-demand-candidate
# Expected: cf8d10e6d72f691f7bfb0802ac5de8922e2ddf3a

# 2. EvidenWeft unified visual runtime (exact frozen SO-02 tag)
git clone --branch checkpoint-03-spatial-demand-candidate --depth 1 https://github.com/AporiFell/EvidenWeft.git

# 3. PrediLoom pure-stdlib requirement layer (exact frozen tag)
git clone --branch checkpoint-03-spatial-demand-candidate --depth 1 https://github.com/AporiFell/PrediLoom.git

# 4. EvidenWeft-Archive BM01 complete research archive & synthetic media
git clone --branch checkpoints/checkpoint-03-spatial-demand-candidate --depth 1 https://github.com/AporiFell/EvidenWeft-Archive.git
```

Optional (`CP02` baseline checkout for head-to-head comparisons):
```bash
git clone --branch checkpoint-02-observation-economy-candidate --depth 1 https://github.com/AporiFell/dsh-visureach.git dsh-visureach-cp02
git clone --branch checkpoint-01-autonomous-observation --depth 1 https://github.com/AporiFell/EvidenWeft.git EvidenWeft-cp01
```

---

## 3. Install Python Runtimes (Isolated Environments)

```bash
python -m venv .venv-so02
source .venv-so02/bin/activate  # Windows: .venv-so02\Scripts\activate
pip install --upgrade pip
pip install -e ./EvidenWeft
pip install -e ./PrediLoom
```

Verify core unit tests (`0` paid calls):
```bash
# EvidenWeft SO-02 & core deterministic suite (expected: 9/9 PASS)
python -m unittest discover -s EvidenWeft/tests -p "test_*.py" -v

# PrediLoom PL-04 parity & possible-worlds suite
python -m unittest discover -s PrediLoom/tests -p "test_*.py" -v
```

Verify standalone VisuReach MCP server handshake (`0` paid calls):
```bash
cat > mcp_config.json <<'EOF'
{
  "pythonPath": ".venv-so02/bin/python",
  "sampleFps": 5,
  "frameLimit": 0,
  "ic01": true,
  "fullSourceIndex": true,
  "demandScope": "scope"
}
EOF
printf '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}\n{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}\n' | \
  node dsh-visureach/video_observer_offline060/mcp_stdio.js mcp_config.json ./EvidenWeft-Archive/bm01/corpus/media
```

---

## 4. Verify Synthetic Corpus & Run Offline BM01 Checks (`0` Paid Calls)

```bash
# 1. Verify M01-M08 SHA-256 checksums, task alignment, and M06/M07 identical endpoints
python EvidenWeft-Archive/bm01/tools/verify_corpus_integrity.py

# 2. (Optional) Regenerate M01-M08 deterministically from script
python EvidenWeft-Archive/bm01/tools/generate_corpus.py
```

### Re-Acquiring External `M09_real_bottle_flip` (`T09` / `T11`)
Binary `v04.webm` is excluded from Git. To test `T09`/`T11` locally:
1. Download `Water_bottle_flipping.webm` (creator `LittleT889`, `CC BY-SA 4.0`) from `https://commons.wikimedia.org/wiki/File:Water_bottle_flipping.webm`.
2. Verify SHA-256 equals **`9468eefac873f6c065b57c3f61f3d62ee89e35581881eedafb00c15092d72789`**.
3. Export `BM01_EXTERNAL_M09=/path/to/v04.webm` before running `verify_corpus_integrity.py`.

---

## 5. Reproducing Statistical Analysis & Plots

`EvidenWeft-Archive/bm01/evaluations/{round1,round2_batch1,system_b2,so01}_metrics/` already contain all archived metric outputs (`bm01_metrics_report.json`, `pareto_frontiers.json`, `per_run_metrics.csv`, and SVG plots).

Note on re-running `analyze_bm01.py` from scratch: `analyze_bm01.py` expects raw `result.json` + `sdk-receipts.jsonl` directories (`--runs-dir`); because raw LLM prose & session binaries are excluded from GitHub, re-run analysis either on newly generated local runs OR inspect `EvidenWeft-Archive/bm01/observations/*_receipts_sanitized.json` + `*_checkpoint_ledger.json` directly:
```bash
# Generate vector plots from an existing bm01_metrics_report.json
python EvidenWeft-Archive/bm01/tools/plot_bm01.py \
  --report EvidenWeft-Archive/bm01/evaluations/so01_metrics/bm01_metrics_report.json \
  --out-dir ./tmp_plots_so01
```

---

## 6. Guardrails Before Running Any Future Paid Agent Experiments

- Keep `evaluation_sealed/EVALUATION_LOCK.json` **strictly outside** any agent-readable workspace or sandbox.
- Never omit `--cap-cny` or remove the global in-flight overshoot reserve (`CNY 0.15`) in runner scripts (`bm01_so01_runner.py`, `bm01_round2_runner.py`).
- Refer to `EvidenWeft-Archive/bm01/plans/SO02_EXPERIMENT_PLAN.md` for the ready 3-run `VisuReach-SO02` validation design (`T02, T12, T08`, cap `CNY 2.00`).
