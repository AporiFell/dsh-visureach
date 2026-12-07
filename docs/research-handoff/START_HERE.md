# VisuReach Research Handoff · Start Here (`START_HERE`)

This directory (`docs/research-handoff/`) is the self-contained engineering & scientific handoff package for **Codex** to resume **VisuReach (BM01 / SO-02 → next validation)** without requiring access to any historical Windows disks or prior chat transcripts.

---

## 1. Pinned Cross-Repository State (`checkpoint-03-spatial-demand-candidate`)

| Repository | Purpose | Pinned Commit / Branch / Tag |
|---|---|---|
| **`AporiFell/dsh-visureach`** | DSH / MCP plugin host, progressive disclosure, `observation_query`, `evidence_view_pack`, cache keys (`0.7.0-rc.2`) | Code Tag [`checkpoint-03-spatial-demand-candidate`](https://github.com/AporiFell/dsh-visureach/tree/checkpoint-03-spatial-demand-candidate) (`cf8d10e6d72f691f7bfb0802ac5de8922e2ddf3a`)<br>Docs Handoff Branch: `handoff/so02-codex-research` |
| **`AporiFell/EvidenWeft`** | Core Python visual indexer, `dual_raster_stream`, guarded ROI `D1/D2/D3`, `R0/R1/R3/R4/E`, batched relation stores (`0.7.0rc2`) | Code Tag [`checkpoint-03-spatial-demand-candidate`](https://github.com/AporiFell/EvidenWeft/tree/checkpoint-03-spatial-demand-candidate) (`dc61f595626f8285dc757536d4e5f46039d4b161`) |
| **`AporiFell/PrediLoom`** | Pure-stdlib structured requirement retrieval & PL-04 constraint propagation (`0.4.0rc1`) | Code Tag [`checkpoint-03-spatial-demand-candidate`](https://github.com/AporiFell/PrediLoom/tree/checkpoint-03-spatial-demand-candidate) (`9e212088c930bce2e02d24ef74dbc337ab0a0726`) |
| **`AporiFell/EvidenWeft-Archive`** | Complete `bm01/` archive: 56 real Agent runs (sanitized receipts + 4 checkpoint ledgers), CR-08/SO-01/SO-02 telemetry, `M01–M08` synthetic clips, portable scripts | Branch [`checkpoints/checkpoint-03-spatial-demand-candidate`](https://github.com/AporiFell/EvidenWeft-Archive/tree/eb328f32f003666927e16d163e98f1e875731953/bm01) (`eb328f32f003666927e16d163e98f1e875731953`) |

> **Freeze Guarantee**: `checkpoint-01-autonomous-observation`, `checkpoint-02-observation-economy-candidate`, `checkpoint-03-spatial-demand-candidate`, and `main` remain untouched and unmerged. No formal Release has been published.

---

## 2. Recommended Reading Order

1. **[PROJECT_OBJECTIVES.md](PROJECT_OBJECTIVES.md)** — Product-level research framing, non-negotiable engineering/scientific constraints, and current goal.
2. **[RESEARCH_HISTORY.md](RESEARCH_HISTORY.md)** — Evolution from CR-01..CR-08 -> BM01 (56 real Agent runs) -> SO-01 -> SO-02, validated findings, and closed/rejected paths.
3. **[SYSTEM_ARCHITECTURE.md](SYSTEM_ARCHITECTURE.md)** — Complete DSH/MCP + Node.js + Python (`EvidenWeft` + `PrediLoom`) architecture and dual-raster / cache isolation mechanics.
4. **[CURRENT_CAPABILITIES.md](CURRENT_CAPABILITIES.md)** — Exact tool surfaces, schemas, disclosure modes (`dynamic` vs `static`), and semantic contracts (`roi_local` vs `global_filtered`).
5. **[BENCHMARK_STATUS.md](BENCHMARK_STATUS.md)** — All 56 real Agent runs, `T02` `6.78×` same-semantic acceleration, SO-02 6-trace offline replay (`T02/T12/T07a/T09/T11/T08`), and the pending 3-run validation plan (`CNY 2.00`).
6. **[KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md)** — `T08` 240s long-video bottleneck (`220.55 s` non-ROI legacy scans), `T12` open-observation `catalog_search` cost (`49.98 s`), evidence vs comprehension boundaries, and excluded `M09` acquisition instructions.
7. **[REPRODUCTION_GUIDE.md](REPRODUCTION_GUIDE.md)** — Clean-room environment setup and zero-cost verification commands using pinned commits and `EvidenWeft-Archive/bm01`.
8. **[RESEARCH_MANIFEST.json](RESEARCH_MANIFEST.json)** — Machine-readable cross-repo commits, tags, EWA file paths, test entrypoints, and SHA-256 digests.

---

## 3. Non-Negotiable Research Principles

Codex must uphold these invariant constraints in all future work:
1. **Whole-Product Evaluation**: Evaluate complete **VisuReach (`C`)** (against Storyboard `P1` and Watch-skill `P2`), NOT single-module independent gains or internal module ablations.
2. **Agent Tool Autonomy**: Never force Agents in prompts or code to call specific tools (`observation_query`, `evidence_view_pack`, `requirement_query`, `roi_local`, etc.).
3. **No Frame Caps / No Auto-Stop**: Do not set cumulative image caps (`frameLimit: 0`) and never stop observation on the Agent's behalf; surface factual coverage and reuse evidence only as decision support.
4. **No Default Full Computation**: Never run unrequested all-dimension / all-relation background computation (`video_open` stays strictly zero-compute).
5. **No Shortcut Trade-offs**: Never sacrifice original image fidelity (`png_sha256`, true source `pts`, native resolution), measurement semantics (`R4/E` global context, `global_filtered` vs `roi_local` distinction), or autonomous falsification for synthetic speedups.
6. **Strict Empirical Separation**: Never present offline tool replay runtime (`total_tool_wall_s`) as real end-to-end Agent wall clock (which includes `model_wait` and endogenous Agent planning divergence).
7. **Improve Existing Capabilities Over New Algorithms**: Fix performance, ergonomics, caching, and convergence bottlenecks in the existing runtime rather than inventing new generic CV algorithms.

---

## 4. Immediate Next Action

- Zero real Agent SO-02 runs (`D:\vbm01\runs_so02`) have been executed yet (`paid_model_calls = 0`).
- Review the ready-to-run minimal 3-task validation plan (`T02_corner_indicator`, `T12_m01_open_observation`, `T08_long_localization`, cap **`CNY 2.00`**) in [`bm01/plans/SO02_EXPERIMENT_PLAN.md`](https://github.com/AporiFell/EvidenWeft-Archive/blob/eb328f32f003666927e16d163e98f1e875731953/bm01/plans/SO02_EXPERIMENT_PLAN.md) before authorizing any paid LLM runs.
