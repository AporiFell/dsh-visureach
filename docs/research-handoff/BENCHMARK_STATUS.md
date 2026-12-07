# Benchmark Status & Empirical Evidence (`BENCHMARK_STATUS`)

> **Empirical Discipline**: Real LLM benchmarks (`56` recorded sessions across `Round 1`, `Round 2 Batch 1`, `System B2 / Option 3`, and `SO-01`) are strictly separated from zero-paid deterministic SO-02 engineering microbenchmarks and offline trace replays (`0` paid model calls in SO-02 so far). Offline tool wall time is NEVER conflated with real end-to-end Agent runtime.

---

## 1. Real Agent Benchmark Ledger (`56` Completed Recorded Runs)

All sanitized call-level receipts, 4 checkpoint evaluation ledgers, 7-dimension metric JSON/CSV suites (`Evaluations Protocol 2.0.1`), and SVG `AUBC/AUBT` + Pareto plots live in [`EvidenWeft-Archive/bm01/`](https://github.com/AporiFell/EvidenWeft-Archive/tree/eb328f32f003666927e16d163e98f1e875731953/bm01).

### 1.1 Product-Level Comparison Across All 13 Tasks (`Checkpoint 01` Baseline: `39` Product Runs)
*(Round 1: `4` tasks × `C, P1, P2` + Round 2 B1/System B2: `9` tasks × `C, P1, P2`; plus `17` historical `A`/`B` ablation runs = `56` total real runs)*

| Product System | Clean Completions (`U=1.0, false_claims=0`) | `Refuted / Overclaimed` | Standard Final Pareto Seats | Total Proxy Cost (CNY) | CPU Total (`9/13` instrumented) | Evidence Provenance & Isolation Status |
|---|---:|---:|---:|---:|---:|---|
| **Full `VisuReach (C)`** | **13 / 13 (`100.0%`)** | **`0 / 0`** | `5 / 13` | `5.5936` | **`294.8 s`** | `13/13` `pass_immutable_id`, `0` shell escapes |
| **`Storyboard (P1, 0.8.3)`** | `10 / 13` (`76.9%`) | `3 / 0` (`T03`, `T05`, `T09`) | `5 / 13` | `4.5389` | `263.8 s` | `13/13` `pass_unhashed_grid`, `0` escapes |
| **`Watch-skill (P2, 1.4.3)`** | `11 / 13` (`84.6%`) | `0 / 1` (`T08`) + `T09` `1/3` | `6 / 13` *(un-isolated)* | `4.8671` | **`1,588.7 s` (`5.4× C`)** | `mutable_path_overwrite_hazard` + **`40` `verify_contract` non-visual shell calls** (`T02, T07a, T11`) |

### 1.2 `SO-01` vs Matched Historical `CP01-C` Regression (`5` Real Tasks: `T09, T11, T07a, T02, T12`)
Under `Checkpoint 02` (`optimization/so01-observation-economy@1925c3a`):
- **Understanding**: **5 / 5 clean completions** (`supported_fact_coverage = 1.0000`, `0` refuted, `0` overclaimed, `unknown_preservation = 1.0000`).
- **Speed & Economics**: Total wall **`1,461.454 s → 1,305.551 s` (`-10.7%`)**, Model Wait **`1,332.937 s → 1,071.317 s` (`-19.6%`)**, Cost **`CNY 2.3600 → 1.7038` (`-27.8%`)**, Output Tokens **`-33.8%`**, Tool Calls **`125 → 89` (`-28.8%`)**, Tool Errors **`2 → 0`**, Duplicate Images **`52 → 0` (`-100%`)**, Delivered Bytes **`-28.7%` (`43.23 → 30.81 MiB`)**.
- **Pareto Position (among `CP01-C`, `SO01-C`, `P1`, `P2`)**: `SO01-C` captured `3 / 5` seats under both `[Z]` (`T11` solo, `T09` shared w/ `P2`, `T02` shared w/ `P1`) and `[CZ]` (`T09` & `T11` solo, `T02` shared w/ `P1`) vs `CP01-C`'s `2 / 5`.

---

## 2. `SO-02` Deterministic Engineering & Offline Replay Verification (`0` Paid LLM Calls)

### 2.1 `T02` Same-Semantic Acceleration & 3-Factor Decomposition
From [`so02_semantic_decomposition_and_cache_audit.json`](https://github.com/AporiFell/EvidenWeft-Archive/blob/eb328f32f003666927e16d163e98f1e875731953/bm01/evaluations/so02/so02_semantic_decomposition_and_cache_audit.json) (`T02`, `0..24s`, `600` frames, `ROI=[630,60,290,150]`):

| Configuration | `ranking_scope` | Exact Same Set (`global_filtered`) | Tool Wall (`s`) | CPU Total (`s`) | Peak Job RAM (`MB`) | Cache Files | Notes |
|---|---|---|---:|---:|---:|---:|---|
| **`CP02_full_reqs`** (`D2+R0,R1,R3,R4`) | legacy (`global`) | baseline (`4` PTS) | `133.5340` | `68.4062` | `1,314.50` | `9,324` | Per-pair `.json.gz`, eager `coherent`, double decode |
| **`SO02_global_filtered_full_reqs`** | **`global_filtered`** | **`true`** (`[7960,8000,11960,12000]`) | **`19.7051`** (**`6.78×`**) | **`23.4531`** (`-65.7%`) | **`959.04`** | **`25`** (`-99.7%`) | **Pure same-semantic engineering speedup** (`comparison_root_count=2,026`) |
| **`SO02_roi_local_full_reqs`** | `roi_local` | local D2 + global rels | `19.3523` | `22.1406` | `956.52` | `26` | Only `-0.3528 s` delta (heavy global `R0..R4` dominates) |
| **`CP02_d2_only`** (`D2` no relations) | legacy | baseline | `9.6841` | `5.3125` | `816.62` | `617` | Full-frame `D2` only |
| **`SO02_global_filtered_d2_only`** | `global_filtered` | **`true`** | **`3.5305`** (`2.74×`) | `5.5156` | `820.43` | `19` | Workload reduction (`-16.1746 s` from omitting unneeded rels) |
| **`SO02_roi_local_d2_only`** | `roi_local` | **`false`** | **`2.8395`** | `4.7031` | `820.62` | `20` | Guarded `[500,0,548,340]` native + `599` global registrations |

### 2.2 Complete Product Offline Trace Replay (`CP02` vs `SO-02`: `5` SO-01 Traces + `T08` 240s Long Video)
Preserving exact historical call order with zero future lookahead ([`SO02_OFFLINE_REPLAY_REPORT.md`](https://github.com/AporiFell/EvidenWeft-Archive/blob/eb328f32f003666927e16d163e98f1e875731953/bm01/reports/SO02_OFFLINE_REPLAY_REPORT.md)):

| Trace (`calls`, unique PNGs) | `CP02` Tool Wall / 1st Orig / CPU / RAM / Files | `SO-02` Tool Wall / 1st Orig / CPU / RAM / Files | Key Parity & Diagnostic Finding |
|---|---|---|---|
| **`T02_corner_indicator`** (`9`, `13`, `600f`) | `136.4962 s` / `2.8989 s` / `81.88 s` / `1,377.66 MB` / `9,337` | **`22.7127 s` (`6.01×`)** / **`2.4792 s`** / **`35.86 s`** / **`1,027.29 MB`** / **`39`** | `13/13` PNG SHA-256 identical; `observation_query` `132.23 → 18.84 s` |
| **`T12_m01_open_observation`** (`23`, `22`, `600f`) | `68.5357 s` / `11.1322 s` / `82.42 s` / `1,312.78 MB` / `669` | **`65.6118 s`** / **`5.8187 s`** / `85.25 s` / `1,321.33 MB` / **`71`** | `22/22` PNG identical; `observation_query(global)` `9.13 → 3.54 s`; `catalog_search D1/D3/D4/D5` still **`49.98 s`** (`76.2%`) |
| **`T07a_endpoints_active`** (`25`, `71`, `500f`) | `15.0945 s` / `1.7097 s` / `23.20 s` / `854.23 MB` / `589` | **`12.2793 s`** / `1.9286 s` / `25.58 s` / `855.03 MB` / **`93`** | `71/71` PNG identical; `roi_local` (`2.59 s`) refuses cross-ROI hit on subsequent no-ROI `global_filtered` (`2.45 s`) |
| **`T09_real_bottle_flip`** (`16`, `65`, `208f`) | `3.5749 s` / `1.8872 s` / `8.39 s` / `655.86 MB` / `76` | `3.6237 s` / `1.9567 s` / `8.88 s` / `657.81 MB` / `76` | `65/65` PNG identical (zero regression on light resample path) |
| **`T11_m09_competing_trajectory`** (`16`, `66`, `208f`) | `4.4569 s` / `1.6479 s` / `10.00 s` / `658.54 MB` / `77` | `4.6974 s` / `1.9525 s` / `11.02 s` / `659.10 MB` / `77` | `66/66` PNG identical |
| **SO-01 5-Trace Aggregate** | `228.1582 s` / mean `3.8552 s` / `205.89 s` / `10,748` | **`108.9249 s` (`-52.3%`)** / **`2.8271 s`** / `166.58 s` / **`356` (`-96.7%`)** | **`237/237` PNG SHA-256 100% identical** |
| **`T08_long_localization`** (`47`, `79`, `240s/2400f`) | `287.9319 s` / `96.2379 s` / `384.22 s` / `1,701.87 MB` / `7,385` | **`263.4065 s` (`-8.5%`)** / **`82.0986 s`** / `383.94 s` / `1,744.76 MB` / **`2,617`** | `79/79` PNG identical; `computation-units` **`4,856 → 88` (`-98.2%`)**; `context_resample(ROI)` **`1.99×`** (`32.22 → 16.21 s`); historical `change_search + change_triggers` = **`220.55 s` (`83.7%`)** |

---

## 3. Ready Minimal Real-Agent Validation Plan (Awaiting Approval)

Defined in [`bm01/plans/SO02_EXPERIMENT_PLAN.md`](https://github.com/AporiFell/EvidenWeft-Archive/blob/eb328f32f003666927e16d163e98f1e875731953/bm01/plans/SO02_EXPERIMENT_PLAN.md):
- **Primary Core (`Option 1`: `T02 + T12 + T08` × Complete `VisuReach-SO02`)**: Hard cap **`CNY 2.00`** (`CNY 0.15` in-flight reserve, `CNY 0.90/slot`; historical 3-run sum `CNY 0.8640`).
- **Extended Option (`Option 2`: add `T07a + T11` = 5 runs)**: Hard cap **`CNY 3.20`** (`CNY 1.10/slot`).
