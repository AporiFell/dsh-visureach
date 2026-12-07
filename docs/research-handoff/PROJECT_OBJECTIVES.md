# Project Objectives & Evolution (`PROJECT_OBJECTIVES`)

## 1. Original Scientific Objective (`BM01 · Holistic Observation System`)

VisuReach treats **dsh-visureach**, **EvidenWeft**, and **PrediLoom** as **one unified autonomous visual observation system**, evaluated head-to-head against peer external vision systems:
- **Condition `C` — Full VisuReach** (`dsh-visureach` + `EvidenWeft` + `PrediLoom`)
- **Condition `P1` — `dsh-video-storyboard`** (`0.8.3`, contact-sheet grid paradigm)
- **Condition `P2` — `watch-skill`** (`core-v1.4.3`, `phash` deduplication + JPEG frame summary, isolated to pure-visual MCP tools via `watch_skill_pure_visual_mcp.py` after auditing `verify_contract` shell escapes)

Core scientific questions:
1. Can the full observation system autonomously select a goal-appropriate observation route (from lightweight frame reads to scoped multidimensional queries, crops, and relation checks) to reach reliable understanding at lower time and economic cost?
2. How do information gaps, targeted blindspot sampling, falsification checks, explicit unknown boundaries, and redundant observation interact across task archetypes (`T01`–`T12` across 8 demand categories)?
3. Under the frozen **7-Dimension Evaluation Protocol (`2.0.1`)**, how does `VisuReach (C)` move along the 3-objective Pareto frontier (`Understanding ↑`, `Wall Time ↓`, `Proxy Cost ↓`) under both **Zero-Error Non-Dominated (`[Z]`)** and **Complete Zero-Error Non-Dominated (`[CZ]`)** definitions, alongside real-time `AUBC` / `AUBT` benefit curves?

---

## 2. Optimization Progression (`CP01 → SO-01 → SO-02`)

### 2.1 `Checkpoint 01` (`CR-08 Autonomous Observation`)
- Eliminated `video_open` eager precomputation; introduced scope-bounded `demandScope="scope"` execution and Windows-safe atomic indexing.
- Established the initial 51-run BM01 baseline (`Round 1` 20 runs + `Round 2 Batch 1` 10 runs + `Option 3 System B2` 21 runs).
- **Exposed Bottlenecks**:
  1. High duplicate PNG attachments (`16.35%` duplicate rate across 5 baseline tasks; `52` redundant attachments), driving avoidable input token load and `model_wait` (`91.21%` of total runtime).
  2. Multi-crop fragmentation (`30` separate `evidence_crop` calls on `T11`) and `observer_guide` parameter recovery errors.
  3. Trailing verification loops after reaching `U=1.0` (`redundant_loop_tail` on `T07a` & `T09`).

### 2.2 `Checkpoint 02 Candidate` (`SO-01 Observation Economy`)
- Added **composite native/scaled delivery** (`evidence_view_pack`), **goal-driven entry** (`observation_query`), **`delivery_request` snapping & bilateral nearest hints**, **batch/cross-call `[REUSED]` deduplication**, and **`observation_coverage` gap/reuse convergence summaries**.
- 5-run regression (`T09, T11, T07a, T02, T12`): maintained **5/5 clean completions (`0` refuted/overclaimed)** while cutting cost **-27.8% (`CNY 2.3600 → 1.7038`)**, model wait **-19.6%**, tool errors **2 → 0**, duplicate images **52 → 0**, and pushed `VisuReach (C)` onto `3/5` `[Z]` & `[CZ]` Pareto seats (exclusively owning `T09` & `T11` `[CZ]`).
- **Primary Remaining Bottleneck Exposed by `SO01-C`**: On `T02_corner_indicator`, `observation_query(roi=[630,60,290,150], relations=["R0","R1","R3","R4"])` spent **`129.494 s`** executing full-frame relation graphs over `600` frames even though `roi` covered only `4.82%` of the frame!

### 2.3 `Checkpoint 03 Candidate` (`SO-02 Spatial Demand Execution` — Current State)
- Objective: Eliminate wasted full-frame and empty relation work when spatial scope (`roi`) or dimension-only intent is clear, while **strictly preserving measurement semantics and explicit user requests**:
  1. Equivalent engineering speedups: pre-gated `if active` before `describe_groups`, bundled window storage (`win-{w}.bundle.zlib` replacing `8,104` per-pair `.json.gz` files), `dual_raster_stream` single-decode `split=2` eliminating ±4 `libswscale` rounding divergence, and atomic `.pak + .idx.json` raster pooling.
  2. Guarded spatial ROI execution for `D1/D2/D3` (`32px`/`28px` moat, global `phaseCorrelate` registration, full-frame area denominator, connected-component closure expansion), explicitly separated as `ranking_scope="roi_local"` vs `global_filtered`.
  3. Honest preservation of `global` context for `R4/E/D4/D5` and any explicitly requested relations (never silently dropped).
- Deterministic outcome: `T02` full same-semantic request sped up **`6.78×`** (`133.5340 s → 19.7051 s`); 5-trace `SO-01` offline replay tool wall cut **`-52.3%`** (`228.1582 s → 108.9249 s`) with **`316/316`** delivered PNG SHA-256 exact identity.

---

## 3. Next Objective for Codex
1. Evaluate minimal real-Agent validation of `VisuReach-SO02 (C)` (proposed 3-run core: `T02`, `T12`, and `240s` long-video `T08`, hard budget cap `CNY 2.00`) once budget is approved.
2. Focus system-level diagnosis on **long-video autonomous convergence (`T08`)** and **open-observation dimension cost (`T12`)** using full-product trajectories rather than single-tool microbenchmarks.
