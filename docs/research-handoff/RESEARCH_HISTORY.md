# Research History & Decision Log (`RESEARCH_HISTORY`)

## 1. Chronological Progression (`CR-01` → `SO-02`)

| Phase | Core Work & Outcome | Key Verified Evidence (`EvidenWeft-Archive`) |
|---|---|---|
| **Stages 1–14 / BWI-01** | Replaced legacy `5 FPS` pooled scan ceilings with true PTS full-source indexing (`time_base`, integer `pts`) and established baseline `p1/V/B0`. | [`research/stage18`](https://github.com/AporiFell/EvidenWeft-Archive), release `records-2026-12-01-stage14` |
| **CR-01..CR-03 (Stages 15–17)** | Validated full-source scan superiority over 5 FPS; added `R0` local point-pair distance, `R3` motion-coherent grouping, `R4` background heldout validation, and `E` discrete intermediate evolution chains. **Rejected** `R5`, `U`/`J` alternative point domains, and M5 spatial `R` misuses. | `research/cloud-cr01..03` |
| **CR-04..CR-07 (Stages 20–23)** | Added DACF advisory intervals, AMR (`amr_scope` / `amr_refine`), CR-05 read-only multi-view projections (`views.mjs`), CR-06 `context_resample` (`max_gap_s`), and CR-07 progressive PrediLoom disclosure (`36.4%` summary byte reduction while preserving all `62` compatible abilities). | `research/cloud-cr04..07` |
| **BM01 Round 1 (20 runs)** | `T03, T04, T06, T08` × (`A, B, C, P1, P2`). Identified `video_open` precompute cold-start bottleneck (`345s` on `M08`), `video_text_search` serialization bug, and `P2` overclaiming on `T08` (`phash` collapsed 4 min to 5 frames). | [`bm01/observations/round1_20_receipts_sanitized.json`](https://github.com/AporiFell/EvidenWeft-Archive/blob/eb328f32f003666927e16d163e98f1e875731953/bm01/observations/round1_20_receipts_sanitized.json) |
| **CR-08 & `Checkpoint 01`** | Eliminated eager background full-frame compute (`demandScope="scope"`), fixed Windows `r+b fsync` & `MAX_PATH`, fixed `video_text_search`. Offline 8-trace replay cut CPU `-44.7%` and `M08` peak RAM `-50.4% to -56.0%`. | Tag `checkpoint-01-autonomous-observation` (`2fe76fa3` + `3661b423` + `9e212088`) |
| **BM01 Round 2 B1 + Option 3 (31 runs)** | Completed all `13` BM01 tasks (`T01–T12`) across products (`C, P1, P2`) + `T05/T09` `A/B/C`. `VisuReach (C)` achieved **`13/13` (`100%`) zero-error clean completion** (`P1` `10/13`, `P2` `11/13` with `40` `verify_contract` non-visual shell escapes). Exposed goal-conditioned adaptation (`T12__C` `123.1s / CNY 0.1766` vs `T02__C` `207.3s`), `redundant_loop_tail`, and duplicate frames (`52` duplicates). | [`bm01/reports/SYSTEM_B2_REPORT.md`](https://github.com/AporiFell/EvidenWeft-Archive/blob/eb328f32f003666927e16d163e98f1e875731953/bm01/reports/SYSTEM_B2_REPORT.md) |
| **SO-01 & `Checkpoint 02` (5 runs)** | Implemented `evidence_view_pack`, `observation_query`, `delivery_request` snap/reuse, dedup. 5-run regression (`T09, T11, T07a, T02, T12`): **5/5 clean (`CNY 1.7039`), cost `-27.8%`, dup `52→0`, tool errs `2→0`**. Exposed `T02` `observation_query` local bottleneck (`129.494 s`). | Tag `checkpoint-02-observation-economy-candidate` (`1925c3ae`), [`SO01_EXPERIMENT_REPORT.md`](https://github.com/AporiFell/EvidenWeft-Archive/blob/eb328f32f003666927e16d163e98f1e875731953/bm01/reports/SO01_EXPERIMENT_REPORT.md) |
| **SO-02 & `Checkpoint 03` (0 paid runs)** | Spatial demand execution + atomic relation bundle I/O + `dual_raster_stream` + `if active` pre-gate + scope-isolated caching. Verified via 6-mode host acceptance, `T05` `5,407` route / `317` `E` exact parity, `T02` `6.78×` same-semantic acceleration, and 6-trace offline replay (`-52.3%` tool wall across SO-01). | Tag `checkpoint-03-spatial-demand-candidate`, [`SO02_PRODUCT_PERFORMANCE_SUMMARY.md`](https://github.com/AporiFell/EvidenWeft-Archive/blob/eb328f32f003666927e16d163e98f1e875731953/bm01/reports/SO02_PRODUCT_PERFORMANCE_SUMMARY.md) |

---

## 2. Validated Conclusions vs Explicitly Rejected Paths

### Validated & Retained
- **On-Demand Source Support + Real PTS Binding**: Preserving native pixel provenance (`ev-*` + SHA-256) eliminates hallucinations common in downscaled grids/JPEG (`P1` directional/left-right errors, `P2` premature negative generalizations).
- **Explicit Distinction of `global_filtered` vs `roi_local` vs `full_frame_global`**: Prevents ROI-outside distractors from drowning weak local signals while ensuring callers know when results are NOT global-subset equivalent.
- **Zero-Duplicate Batch & Cross-Call Deduplication**: Eliminates wasted visual context without blocking intentional frame re-inspection.

### Explicitly Rejected / Discontinued Paths
1. **Internal Module Ablations (`EW` / `PL` isolated gain studies)**: Stopped permanently under BM01 product reconstruction; research targets full-product `VisuReach (C)` vs `P1`/`P2`.
2. **Naive Cropping of All Algorithms to ROI Bounds**: Rejected empirically (`SO02_SPATIAL_DEMAND_AUDIT_REPORT.md`) — tight-cropping `D2` caused `596/600` false positives on `T02` (`border_px` & area denominator distortion) and `120` missed frames on panning `T06`; tight-cropping `R4` failed `40/40` pairs on `T02` & `T05` because `reference_model` requires `>=20%` global frame area (`>=8` valid `45×45` grid tiles).
3. **Silent Omission of Explicitly Requested `relations`**: Rejected — explicitly requested `R0/R1/R3/R4/E` must run with truthful semantics or raise an explicit error if disabled.
4. **Forced Tool Usage / Hard Image Limits / Auto-Stopping**: Rejected — Agents maintain autonomy over tool routing and stopping criteria.
5. **Replacing Independent Dual Scaling with Naive Channel Swapping (`rgb[..., ::-1]`)**: Rejected after proving up to 4-intensity-level `libswscale` discrepancy affecting `R0` & `spatial` exact parity; solved cleanly by FFmpeg single-decode `split=2`.
6. **Historical Un-Isolated `P2` Benchmarking**: `watch-skill@1.4.3`'s `verify_contract` executed arbitrary Python/FFmpeg subprocesses in `40` calls across `T02/T07a/T11`; pure-visual isolation via `watch_skill_pure_visual_mcp.py` is mandatory for fair future `P2` baselines.
