# VisuReach-BM01 · Pilot Round 1 Offline Request Replay Report

- **Replay Harness**: [replay_round1_cr08.py](file:///d:/agy/visureach-bm01/scripts/replay_round1_cr08.py) + [replay_round1_worker.mjs](file:///d:/agy/visureach-bm01/scripts/replay_round1_worker.mjs)
- **Raw Replay Telemetry**: [D:\vbm01\cr08_replay\replay_summary.json](file:///D:\vbm01\cr08_replay/replay_summary.json)
- **Benchmark Governance Rule**: CR-08 offline replay measures engineering workload and determinism ONLY (`0` LLM calls); all 20 Round 1 trajectories, scores, and costs in `D:\vbm01\runs` remain frozen and replay results are **never** counted as new real Agent comprehension scores.

---

## 1. Per-Run Replay Comparison (`frozen_full` vs `cr08_demand`)

| Run ID | Tool Calls | Hist Wall (s) | Frozen Replay (s) | CR-08 Replay (s) | Frozen 1st Orig (s) | CR-08 1st Orig (s) | Frozen CPU (s) | CR-08 CPU (s) | Frozen Peak RAM (MiB) | CR-08 Peak RAM (MiB) | PNG Match |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|:---:|
| `T03_micro_transient__B` | 48 | 571.03 | 147.30 | **78.97** (`-46.4%`) | 93.07 | **1.92** | 259.08 | **120.11** (`-53.6%`) | 1,717.35 | **1,426.54** | True (`68/68`) |
| `T03_micro_transient__C` | 59 | 352.67 | 130.08 | **76.97** (`-40.8%`) | 94.53 | **3.59** | 253.83 | **138.81** (`-45.3%`) | 1,715.58 | **1,429.80** | True (`41/41`) |
| `T04_before_after_occlusion__B` | 34 | 378.26 | 75.95 | **48.54** (`-36.1%`) | 68.99 | **40.76** | 145.67 | **52.02** (`-64.3%`) | 1,408.84 | **1,341.57** | True (`71/71`) |
| `T04_before_after_occlusion__C` | 29 | 377.24 | 81.18 | **67.41** (`-17.0%`) | 71.48 | **37.91** | 174.88 | **92.48** (`-47.1%`) | 1,407.64 | **1,355.31** | True (`54/54`) |
| `T06_pan_vs_local__B` | 52 | 433.02 | 112.02 | **74.65** (`-33.4%`) | 91.62 | **34.98** | 187.94 | **90.53** (`-51.8%`) | 1,759.05 | **1,421.66** | True (`80/80`) |
| `T06_pan_vs_local__C` | 27 | 350.44 | 104.33 | **47.47** (`-54.5%`) | 91.92 | **1.72** | 175.17 | **56.86** (`-67.5%`) | 1,760.23 | **1,396.42** | True (`76/76`) |
| `T08_long_localization__B` | 69 | 892.61 | 617.60 | **460.47** (`-25.4%`) | 424.66 | **250.08** | 1,242.69 | **865.19** (`-30.4%`) | 3,636.52 | **1,804.29** | True (`42/42`) |
| `T08_long_localization__C` | 47 | 758.20 | 509.71 | **294.89** (`-42.1%`) | 343.13 | **100.28** | 812.44 | **383.31** (`-52.8%`) | 3,633.41 | **1,597.51** | True (`89/89`) |
| **Aggregate (All 8 Runs)** | **365** | — | **1,778.18** | **1,149.38** (`-35.4%`) | — | — | **3,251.69** | **1,799.31** (`-44.7%`) | — | — | **8/8 (`521` imgs)** |

---

## 2. Explicit Metric Separation: Logical Evaluation Units vs Function Calls vs CPU/Decode Work

To prevent conflating heterogeneous work items under a single percentage, CR-08 replay reports four strictly separate metric axes:

| Run ID | Axis A: Capability × Frame Slots Skipped (Unweighted Units) | Axis B: Relation / Spatial Study Function Invocations (`Frozen -> CR-08`) | Axis C: Demand Dimension-Window Executions vs Reuse (`comp / reused`, `req hits/misses`) | Axis D: FFmpeg `analysis_raster` Subprocesses (`Frozen -> CR-08`) | Axis E: OS CPU Delta |
|---|---|---|---|---|---:|
| `T03__B` (`750f`) | `5,250 / 9,750` (`53.8%` = 0/5,250 rel+wave) | `Full R0..spatial..E + Fig1` → **0 calls** | `6` computed / `11` reused (`7 hits / 6 misses`) | `3 -> 2` | `-53.6%` |
| `T03__C` (`750f`) | `5,250 / 9,750` (`53.8%`) | `Full R0..spatial..E + Fig1` → **0 calls** | `6` computed / `25` reused (`4 hits / 3 misses`) | `3 -> 2` | `-45.3%` |
| `T04__B` (`700f`) | `4,900 / 9,100` (`53.8%`) | `Full R0..spatial..E + Fig1` → **0 calls** | `6` computed / `6` reused (`0 hits / 1 miss`) | `2 -> 1` | `-64.3%` |
| `T04__C` (`700f`) | `4,900 / 9,100` (`53.8%`) | `Full R0..spatial..E + Fig1` → **0 calls** | `6` computed / `6` reused (`0 hits / 4 misses`) | `2 -> 1` | `-47.1%` |
| `T06__B` (`750f`) | `5,250 / 9,750` (`53.8%`) | `Full R0..spatial..E + Fig1` → **0 calls** | `6` computed / `4` reused (`0 hits / 2 misses`) | `2 -> 1` | `-51.8%` |
| `T06__C` (`750f`) | `5,250 / 9,750` (`53.8%`) | `Full R0..spatial..E + Fig1` → **0 calls** | `6` computed / `1` reused (`0 hits / 2 misses`) | `2 -> 1` | `-67.5%` |
| `T08__B` (`2400f`) | `16,800 / 31,200` (`53.8%`) | `Full R0..spatial..E + Fig1` → **0 calls** | `48` computed / `232` reused (`10 hits / 5 misses`) | **`4 -> 10`** *(windowed)* | `-30.4%` |
| `T08__C` (`2400f`) | `16,800 / 31,200` (`53.8%`) | `Full R0..spatial..E + Fig1` → **0 calls** | `48` computed / `176` reused (`1 hit / 3 misses`) | **`5 -> 18`** *(windowed)* | `-52.8%` |

### Why Axis A (`53.8%`) Must Be Distinguished From Function Calls & CPU Time (`-44.7%`)
1. **Unweighted Logical Slots (`Axis A`) vs Actual Kernel Cost (`Axis B` & `E`)**: `119,600` (`13` capabilities × frames across all 8 sessions) weights a lightweight per-frame nomination dimension (`D1..D6`) identically (`1:1`) to heavy multi-frame relation tracking (`R3/R4/E`) or dense `Figure 1 SpatialStudy`. In reality, **`0 / 64,400` relation+wave evaluations (`0` `R0..R4/E/spatial/SpatialStudy` function invocations)** accounted for the bulk of the saved CPU (`-44.7%`) and **`50.4%–56.0%` peak RAM reduction on `M08`**.
2. **Global Legacy Dimension Triggers (`Axis C`)**: Because Round 1 agents called catalogue-wide tools (`change_triggers`, un-ranged `change_search`), CR-08 legitimately computed all `6` dimensions (`55,200 / 55,200` dimension-frame slots), reusing those computed windows `461` times across subsequent overlapping queries.
3. **More Subprocess Spawns Yet Lower Total CPU on `T08` (`Axis D` vs `Axis E`)**: On `2,400`-frame `T08`, lazy per-window decoding spawned more small `ffmpeg` `analysis_raster` calls (`4 -> 10` in `T08__B`, `5 -> 18` in `T08__C`) than single-shot upfront decode, yet skipping `Figure 1 SpatialStudy` and relation point-cloud fitting still reduced total CPU time by `30.4% – 52.8%`.

---

## 3. Contract & Replay Fixes Verified

- **Round 1 `video_text_search` (`is not lossless JSON`) Fixed**: `T08__B [7]` and `T08__C [41],[42]` passed cleanly (`old_errors -> replay_errors`: `4->3` and `7->5`). Remaining errors were strictly valid historical parameter rejections (`amr_scope` OOB, `amr_refine` endpoint PTS, invalid `source_resample`/`observation_record` inputs).
- **Windows `MAX_PATH` Fix Caught by `T08__B` Replay (`4257d80`)**: Preserving `native_cache_dir` across `resolveDemand` and passing short `HERE` as `cwd` eliminated `spawn ffmpeg ENOENT` on `appearance_search` (`[28]`) and `change_recheck` (`[38]`).
- **Disk Cache Footprint**: Retaining `rgb24/*.raw` rasters (`120.4–1,239.8 MiB`) traded higher disk cache vs frozen `A` (`20.0–683.5 MiB`) for zero-decode cache hits on overlapping follow-ups.
