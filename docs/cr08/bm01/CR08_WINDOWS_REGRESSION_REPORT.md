# VisuReach-BM01 · CR-08 Windows Host & Architecture Regression Report

- **Target Artifact**: `@local/dsh-video-observer@0.7.0-rc.1` (`bm01/cr08-integrated@4257d80`), `evidenweft-runtime-0.7.0rc1` (`bm01/cr08-win-fix@3661b42`), frozen `prediloom-0.4.0rc1` (`9e21208`)
- **Host**: Windows (`D:\vbm01\cr08_accept`), real `@deepseek-ai/dsh@0.2.0-rc.2` SDK host + `ReceiptJournal` + local attachment store
- **Paid Model Calls**: **0** (`BM01_NO_PAID_PREFLIGHT` guard verified in every DSH run)

---

## 1. Upstream & CR-08 Deterministic Suites on Windows

All four deterministic test suites executed inside `D:\vbm01\cr08-venv` with `FFmpeg 9.0.2`:

| Suite | Scope | Result | Key Verified Facts |
|---|---|---|---|
| **1. `EvidenWeft` `unittest discover`** | `demand.py`, `indexing.py`, unified runtime, resampling & weights | **6 / 6 OK** (`21.780s`) | Passed after Windows `"r+b"` `fsync` fix in `demand.py:25` (`3661b42`) |
| **2. `PrediLoom` `unittest discover`** | PL-02/03/04 parity, progressive disclosure, CR-06/07 | **39 / 39 OK** (`1.285s`) | Independent possible-worlds check: `4344 forms x 27 profiles` |
| **3. `VisuReach` `verify_ic01.mjs`** | Cordis dynamic/static/MCP E2E | **`passed: true`** | `dynamic_initial_tools: 10`, `static_fallback_tools: 40`, `mcp_tools: 40`, `metadata_auto_attachments: 0`, `e2e_evidence_count: 4` |
| **4. CR-08 `check_host.mjs` + `check_additional_views.mjs`** | Holdout clip (`exact_pts: 800`), DSH host, DACF, CR-05 spatial, wave | **All Passed** (`paid_model_calls: 0`) | `sdk_initial: 10 -> sdk_activated: 11`, `session_isolation: true`, `source_files_at_open: [catalog.json, clock.json, manifest.json, wave.json]`, `native_addresses_verified: 50` |

*(All four upstream suites and the 5-mode Windows DSH regression below were re-executed cleanly after final commit `4257d80` & `3661b42`.)*

---

## 2. Real `@deepseek-ai/dsh` Windows Host Acceptance (§3 & §4)

Executed via [run_cr08_windows_dsh.py](file:///d:/agy/visureach-bm01/scripts/run_cr08_windows_dsh.py) and [cr08_windows_dsh_probe.mjs](file:///d:/agy/visureach-bm01/scripts/cr08_windows_dsh_probe.mjs) on `M02_micro_transient.mp4` (`750` frames, `1280x720`, `25/1`, `time_base=1/1000`, `last_pts=29960`), output saved to [D:\vbm01\cr08_accept\dsh_windows_verify.json](file:///D:/vbm01/cr08_accept/dsh_windows_verify.json):

| Mode | Condition / Config | Init Tools (Bytes) | Final Tools (Bytes) | `video_open` (ms) | Wall (s) | Paid Calls | Status |
|---|---|---:|---:|---:|---:|---:|---|
| `C_dynamic_full_accept` | C, `dynamic`, `dynReg=true` | 10 (`9,180`) | 22 (`18,524`) | `1,658.42` (`uncomputed`) | `87.305` | 0 | **Passed** |
| `B_dynamic` | B, `dynamic`, `dynReg=true` | 8 (`6,830`) | 15 (`10,898`) | `1,513.95` (`uncomputed`) | `33.299` | 0 | **Passed** |
| `C_static` | C, `static`, `dynReg=true` | 40 (`30,837`) | 40 (`30,837`) | `1,557.11` (`uncomputed`) | `33.209` | 0 | **Passed** |
| `C_dynamic_fallback` | C, `dynamic`, `dynReg=false` | 40 (`30,837`) | 40 (`30,837`) | `1,599.35` (`uncomputed`) | `33.259` | 0 | **Passed** |
| `explicit_full` | C, `analysis:"full"` | 40 (`30,837`) | 40 (`30,837`) | `92,990.29` (`computed`) | `124.251` | 0 | **Passed** |

### Verified Architectural Invariants & BM Contracts inside `C_dynamic_full_accept`
- **Source-bind only on default `video_open`**: `visual_computation="uncomputed"`, `source_frames=750`, `catalog_frames=0`. Cache contained strictly `["catalog.json", "clock.json", "manifest.json", "wave.json"]` — zero `.png`/`.raw`/`routes.json`/`complete.json`.
- **Unrestricted original access before visual compute**: after `observation_goal`, `delivery_request({pts:[14400, 0, 29960]})` delivered all 3 original native PNGs (`delivered_count=3`) with **0** background analysis rasters or `routes.json`/`complete.json`.
- **Zero-compute tool disclosure & PrediLoom lookup**: `requirement_query` without `measure_weights` returned `29` available attributes with `weight_status="uncomputed"` and 0 `.raw`/`routes.json`/`complete.json` artifacts; `observer_guide` grew the session surface `10 -> 11` (`wave_query`) -> `13` (`amr_query`, `amr_scope`). When `measure_weights=true` on `[13800, 15000]`, dynamic D2 weight measured `n=29, pass=29, fail=0, unknown=0, weight=1, source="original_context_predicate"`.
- **Real DSH Lossless JSON Fix (`navigation_links.js`, `bfeb5dc`)**: First run caught DSH SDK rejecting `evidence_routes` with `tool "evidence_routes" returned invalid output: value is not lossless JSON` due to bare `nomination_comparison: undefined` and `candidate_ids: undefined`. Fixed cleanly; `evidence_routes(R3)` then `evidence_routes(R4)` succeeded inside DSH with `r4_tracks_reused = 124`.
- **Interruption & Cache Persistence**: Aborting `evidence_routes(R0, 14.0..15.2)` via `AbortController` (`120ms`) left zero `complete.json` files (`interruption_aborted=true`, `interruption_no_complete_leak=true`); resuming ran cleanly (`cache_hit=false`), and repeating hit cache (`cache_hit=true`).
- **Windows D-drive Storage & Preserved BM Contract Fixes**:
  - `amr-computation-v3.sqlite` persisted (`records: 1`) alongside 4 local attachments (`258,993` bytes).
  - `video_text_search`: `["unavailable", "unavailable"]` (lossless JSON).
  - `evidence_crop`: OOB `[80,430,1120,300]` rejected with `1280x720` & `never silently clamped`.
  - `observation_record`: rejecting `derived-*` under `visual` cited `derived-... allows=[visual_region]`.
  - `frame_ocr`: `"eng" -> "en-US"`, `"chi_sim" -> "zh-Hans-CN"`, unknown `"zzz"` -> `"failed"` listing `installed_languages`.
  - `amr_scope` & `amr_refine`: OOB `[0,30000]` cited `[0, 29960], 750 frames`; bad array `[0,14400,29960]` cited `0 < pts < 29960`.
