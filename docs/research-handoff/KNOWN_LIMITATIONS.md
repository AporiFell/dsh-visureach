# Known Limitations, Performance Bottlenecks & Evidence Constraints (`KNOWN_LIMITATIONS`)

## 1. Active Performance Bottlenecks & Architectural Root Causes

### 1.1 `T08` 4-Minute Long Video (`240s`, `2,400` Frames) Cold Localization Overhead
- **Historical Round 1 Baseline (`T08_long_localization__C`)**: Total wall `758.201 s` (`model_wait = 253.556 s`, `tool_exec = 502.168 s`), `first_original_frame_latency_s = 350.18 s`, `AUBT_900s = 0.4398`, `CNY 0.4257`, `7` tool errors.
- **SO-02 Offline Replay Result (`287.93 s → 263.41 s`, `-8.5%`)**:
  - `context_resample(D2, roi=[60,388,465,118])` sped up `1.99×` (`32.22 → 16.21 s`), `computation-units` cache files dropped `98.2%` (`4,856 → 88`), and `first_original_frame_wall_s` dropped `14.14 s` (`96.24 → 82.10 s`).
  - **Why only `-8.5%` on literal replay?** Because the Round 1 trajectory lacked `observation_query` and invoked un-ROI'd full-video `change_search` (`79.20 s`) followed by un-ROI'd full-video `change_triggers` (`141.36 s`) across all `2,400` frames—accounting for **`220.55 s` (`83.7%`)** of SO-02's total `263.41 s` tool time!
  - Moreover, `requests/` preserved `2,400` frame PNGs (`~1,202 MiB` index footprint) under `static` full-source scanning.
- **Open Research Question**: When real `VisuReach-SO02 (dynamic)` runs natively on `T08`, can autonomous `observation_query(roi=...)` + temporal bracketing avoid blind full-video `change_triggers` scans and close the latency gap against `P1` (`134.73 s`) without picking up `P2`'s negative-control overclaiming (`1` `Overclaimed` in Round 1)?

### 1.2 `T12` Open Observation Economics (`T12_m01_open_observation`)
- **Historical `SO01-C` Regression Behavior**: `T12` asks the Agent to identify *all* modules and status changes without naming `INDICATOR-C` or providing an ROI.
- In `SO01-C`, the Agent produced the sole `observed_continuous` run (`AUBC = 0.8195`, `AUBT = 0.8747`), calling `observation_query` (`global_filtered`, no ROI) plus **4 full-frame legacy `catalog_search` passes (`D4`, `D5`, `D1`, `D3`)** plus `6` `compare_object_views` checks.
- **SO-02 Impact**: Initial `observation_query` improved `9.13 s → 3.54 s` (`first_original_frame` `11.13 s → 5.82 s`), but the 4 full-frame `catalog_search` scans (`D4 1.92 s + D5 16.57 s + D1 15.61 s + D3 15.88 s`) still require **`49.98 s` (`76.2%` of total `65.61 s` tool wall)**. Because open observation lacks an upfront spatial ROI and `D4/D5` require global frame context, `SO-02` cannot (and must not) blindly prune un-ROI'd full-frame scans.

### 1.3 Relation Cost Under Explicit `R0/R1/R3/R4` Requests (`T02`, `T05`)
- Even after `6.78×` engineering speedup (`133.53 s → 19.71 s`), explicit `R0/R1/R3/R4` computation on `600` frames still consumes `~19–24 s` (`cpu ~22–28 s`) because `R4` `reference_model` and `track_bank` require global multi-scale `GFTT+SIFT+PyrLK` matching (`comparison_root_count = 2,026` on `T02`, `1,981` active pairs on `T05`). Guarded ROI pruning alone gives only `0.35 s` (`19.71 → 19.35 s`) when global relations are requested (`ic01_tools.js` safeguards mitigate this on the *query prompt side* by not soliciting relations for plain color/text state queries).

---

## 2. Semantic Parity, Cache & Evidence Boundaries

1. **`roi_local` Non-Equivalence to `global_filtered`**: When distractors outside `ROI` trigger top-k crowding under `global_filtered` (`T06` `46` hits, `T07a` `118` hits), `roi_local` returns different rankings/candidates (`T06` `99` hits, `T07a` `219` hits) and marks `parity_with_global_filtered: false`.
2. **Non-Equivalent Downstream Requests After `roi_local`**:
   - **Cache level**: As proven in `T07a` replay, a follow-up un-ROI'd `global_filtered` query (`step[15]`) CANNOT reuse a prior `roi_local` nomination cache (`step[09]`) and must compute the full frame (`2.4527 s` vs `CP02`'s accidental cross-scope reuse `0.5052 s`).
   - **Agent trajectory level**: Offline replay feeds identical downstream `delivery_request` / `evidence_view_pack` calls from historical `CP02` logs (`316/316` PNGs identical), which **does not** predict trajectory divergence when a real LLM acts on reordered `roi_local` candidates.
3. **Pixel Losslessness ≠ LLM Visual Comprehension**: Exact `pixel_parity_max_diff == 0` in `evidence_view_pack` guarantees raster fidelity only; composite tile geometry, panel size limits (`4096px`), and OCR failures (Windows OCR failure in `T08__C`) must still be audited via comprehension metrics.
4. **Sampling Resolution & Physical Occlusion Limits**: `5 FPS` pooled scan (`sampleFps: 5`) can miss sub-200ms transients unless dense `source_resample` or true-clock `observation_query` bounds are used. Out-of-frame motion (`T09/T11`), full occlusions (`T04`), and unfilmed causes remain permanently `"unknown"`.

---

## 3. Excluded Materials & Environment Constraints

- **`M09_real_bottle_flip` (`v04.webm`) & `private/v04-rubric.md`**: Not hosted in Git (`CC BY-SA 4.0` external clip from Wikimedia Commons). `T09`/`T11` real-video replay requires externally downloading `Water_bottle_flipping.webm` matching `SHA-256: 9468eefac873f6c065b57c3f61f3d62ee89e35581881eedafb00c15092d72789` and setting `BM01_EXTERNAL_M09`. Synthetic clips must NEVER be substituted to claim `T09/T11` equivalence.
- **Un-uploaded Cache & Competitor Binaries**: Regenerable video caches (`>4.5 GB`), `data/attachments` (`184.8 MiB`), `dsh-video-storyboard` (`0.8.3`), `watch-skill` (`core-v1.4.3`), and historical private `IC01 V02` media are omitted per privacy, copyright, and size rules (see [`EvidenWeft-Archive/bm01/MISSING_AND_EXCLUDED_MATERIALS.md`](https://github.com/AporiFell/EvidenWeft-Archive/blob/0041538661696e47d71f656ac6b0028eb3f8d61c/bm01/MISSING_AND_EXCLUDED_MATERIALS.md)).
