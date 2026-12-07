# Current Product Capabilities & Tool Contracts (`CURRENT_CAPABILITIES`)

As of **`checkpoint-03-spatial-demand-candidate`** (`@local/dsh-video-observer@0.7.0-rc.2`), VisuReach exposes **37+ offline video observation tools** across 6 capability branches defined in `video_observer_offline060/capability_catalog.json`. In DSH dynamic mode (`disclosureMode="dynamic"`), **11 core tools** register upfront and deferred branches unlock automatically on demand via `observer_guide`. In standalone MCP stdio mode (`mcp_stdio.js`), all static tools are exposed upfront (`listChanged: false`).

---

## 1. Core Upfront Autonomous Tools (`IC01_CORE_AUTONOMOUS_TOOLS`)

| Tool | Image Delivery | Primary Purpose & Key Behavioral Contract |
|---|:---:|---|
| `video_open` | 0 | Validates path containment (`mcp_stdio`), computes content `sha256`, probes true FFprobe `time_base` + integer `pts` pool. **Zero visual computation on open.** |
| `observation_goal` | 0 | Registers agent observation intent (`task-*`) and lifts the initial image-route gate. Does NOT cap images or force stopping. |
| `catalog_search` | 0 | Overview (`mode="overview"`), per-dimension (`D1..D6`), or metadata browsing. Note: un-ROI'd legacy `D1..D5` calls still evaluate full frames truthfully. |
| `observation_query` | 0 | Goal-oriented unified query entry (`ic01_tools.js`). Routes natural-language `intent`/`goal`, `start/end` or `bounds_pts`, `roi`, optional `dimensions`, `relations`, `ranking_scope`, `relation_spatial_mode`, and `lookup_only`. |
| `delivery_request` | `1..8` | Delivers exact source PNGs by `frame_ids` or integer `pts` (`snap_mode`: `strict` \| `nearest_before` \| `nearest_after` \| `nearest`; bilateral nearest hints on mismatch). Supports `reuse_existing` deduplication (`false` by default for active re-inspection). |
| `source_resample` | `>=1` | Re-decodes true source frames at denser FPS (`fps` OR `count`) over `[start, end]`, automatically returning `[REUSED]` `evidence_id` references without re-attaching duplicate PNGs unless force-requested. |
| `observation_coverage` | 0 | Reports watched `unique_pts`, `gaps`, `rois`, per-dimension `computed_scope` (`full_frame_computed_dimensions` vs `roi_scoped_computations`), and non-forcing reuse statistics (`dup_ratio`, `panel_count`). |
| `evidence_list` | 0 | Lists every delivered `evidence_id` (`ev-*`), original `pts`, `source_frame`, and delivery mechanism in the session ledger. |
| `observer_guide` | 0 | Progressive capability tree explorer (`{capability}`, `{tool}`, `{dimension}`, `{topic}`). Calling this in dynamic mode dynamically activates deferred session tools. |
| `requirement_query` | 0 | Optional `PrediLoom` PL-04 structured retrieval across 29 need/measurement attributes (`yes`/`no`/`unknown`/`not_needed`, `excluded`, optional `measure_weights=true`), returning compatible capability IDs and activation guides. |
| `requirement_expand` | 0 | Expands a session-bound `requirement_query` handle, optionally persisting pageable attribute audit receipts (`result_ref`). |

---

## 2. On-Demand / Extended Observation & Verification Tools

| Capability Family | Key Tools | Purpose & Contract |
|---|---|---|
| **Localized Visual Packing & Crops** | `evidence_view_pack` (`1..24` ROIs → composite panels), `evidence_crop` | `evidence_view_pack` (in `integration.js`) packs localized ROIs from already delivered originals (`scale >= 1`, default `scale=1` 1:1 native pixels; `max_panel_width/height` up to `4096`) with chronological headers and full `parent_evidence_id` / `parent_png_sha256` provenance. Never silently clamps out-of-bounds boxes. |
| **Multidimensional & Context Scans** | `wave_query`, `evidence_views` (`CR-05` views), `context_resample`, `reference_sample`, `change_search`, `change_triggers`, `change_recheck` | Read-only multi-view projections (`time`, `dimension`, `temporal_ranges`, `spatial`, `common_root`, `endpoints`, `combined`), cross-dimension resampling (`mode="D"`/`"S"`/`"R"`, sparse `max_gap_s`), and temporal window bracket checks. |
| **Spatial Relation & Object Views** | `visual_compare`, `compare_object_views`, `relation_figure2`, `evidence_routes`, `evidence_graph`, `state_chain`, `object_candidate`, `appearance_search` | Pairwise photometry vs phase shifts, target vs excluded-background SIFT alignment (`compare_object_views`), coherent structural group tracking (`R0/R1/R3/R4`), and `E` discrete state-evolution chains (`zero image delivery` for graph/route metadata). |
| **Hierarchical Refinement** | `amr_scope`, `amr_query`, `amr_refine`, `investigation_regions` | Temporal/spatial/nested bisection (`amr-computation-v3.sqlite`) with optional `dacf_advisory` marked strictly `experimental` and zero automatic attachments. |
| **OCR & Ledger Verification** | `frame_ocr`, `video_text_search`, `observation_record`, `observation_review`, `observation_dispute`, `claim_verify`, `evidence_detail` | Immutable observation revision ledger (`obs-*`, `rev-*`), dependency lineage audits, and direct PNG re-decode SHA verification (`claim_verify`). |

---

## 3. SO-02 `observation_query` Spatial Scope Contract

When `roi = [x, y, width, height]` is passed to `observation_query` (strict integer native pixels; out-of-bounds throws explicit error):
1. **`ranking_scope`**:
   - Default **`"roi_local"`**: Evaluates guarded `D1/D2/D3` (`32px` moat for `D1/D2`, `28px` edge moat for `D3`, global `phaseCorrelate` registration, full-frame area denominator, automatic connected-component closure expansion). Sets `parity_with_global_filtered: false` and isolates cache under `roi-<digest>-<w>-<dim>.json` (`outside_roi: "uncomputed"`).
   - Optional **`"global_filtered"`**: Computes full-frame dimensions and filters matching candidates to `roi` at output time (`parity_with_global_filtered: true`), safely sharing full-frame demand cache digests across un-ROI'd and different-ROI `global_filtered` queries.
2. **`relation_spatial_mode`**:
   - Default **`"global"`**: Explicit `relations` (`R0/R1/R3/R4/E`) run over full-frame context (`relation_spatial_scope: "full_frame_global"`, `default_replaced: false`).
   - Optional **`"guarded_roi"`**: Available for `R0/R1/R3` when `R4` & `E` are NOT requested (explicitly alters local feature quotas). Whenever `R4` or `E` is included, global context is preserved unconditionally.
3. **Intent Routing Safeguard (`ic01_tools.js#L541-L563`)**:
   - Generic state/color/text/boundary change queries default to `["D2"]` with empty `relations = []` unless relation-oriented keywords or explicit `relations` parameters are supplied—avoiding gratuitous `R0/R1/R3/R4` overhead on localized change localization like `T02`.
