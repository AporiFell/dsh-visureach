# System Architecture (`SYSTEM_ARCHITECTURE`)

VisuReach integrates a **Node.js 24 DSH / MCP Plugin Layer**, an **EvidenWeft Python Visual Runtime**, a **PrediLoom Pure-Python Requirement Layer**, and **FFmpeg/FFprobe** subprocess media decoding.

```
DSH Host (Cordis ScopedLayers dynamic disclosure)  OR  Standalone MCP stdio (mcp_stdio.js, static mode)
   │
   ▼
[dsh-visureach / video_observer_offline060]
   ├── ic01_plugin.js       Cordis plugin: condition gating (A/B/C), dynamic ScopedLayers disclosure (11→37 tools)
   ├── index.js             Core tools (video_open, catalog_search, delivery_request, source_resample, ledger)
   ├── demand.js            resolveDemand(), SHA-256 request digest key (roi_local vs global_filtered isolated)
   ├── integration.js       crop_pack (evidence_view_pack), visual_compare, relation graphs, process locks
   ├── observation_tools.js object_candidate, compare_object_views, immutable ledger revisions
   ├── ic01_tools.js        requirement_query/expand, observation_query, evidence_views, context_resample, amr_scope
   └── python/ic01_bridge.py & evidence.py   Process boundary into EvidenWeft & PrediLoom
          │
          ├──► [EvidenWeft (`evidenweft_runtime` 0.7.0rc2)]
          │      ├── clock.py       FFprobe PTS clock, dual_raster_stream (split=2 rgb24+bgr24 single decode)
          │      ├── demand.py      Atomic byte writes, ROI validation, .pak+.idx.json rasters, shared decode pool
          │      ├── indexing.py    Global phaseCorrelate registration, Guarded ROI D1/D2/D3, D4/D5/D6, isolated roi-* cache
          │      ├── relations.py   if-active pre-gate, R0/R1/R3/R4/E, IEEE-754 zlib bundled window store
          │      └── resampling.py  CR-06 context_resample (sparse max_gap_s & cross-dimension re-evaluation)
          │
          └──► [PrediLoom (`prediloom` 0.4.0rc1)]
                 └── pl04 / adapters  Possible-world constraint propagation over 29 attributes & live carrier weights
```

---

## 1. Key Architectural Invariants

1. **Zero Eager Computation on `video_open`**: `video_open` probes container metadata via FFprobe, builds exact `clock.json` / `pool` mappings in genuine integer `pts` + `time_base`, and leaves all visual measurements (`dimensions`, `relations`, `wave`) `"uncomputed"`.
2. **Request-Scoped Demand Resolution (`demand.js`)**:
   - `prepare()` / `resolveDemand()` keys work folders in `requests/<sha256>/` using `dimensions`, `relations`, `bounds_pts`, `wave`, `analysis_rasters`, and **conditionally `roi` + `ranking_scope` + `relation_spatial_mode` ONLY when `rankingScope === 'roi_local'` or `relationSpatialMode === 'guarded_roi'`**.
   - **Why conditional keying matters**: Under `global_filtered`, full-frame computations share a single full-frame digest and filter ROI at output time (`~0.003 s` hit on follow-up global or shifted-ROI queries). Under `roi_local`, outside-ROI regions remain uncomputed (`outside_roi = "uncomputed"`), so strict keying prevents follow-up global queries from falsely hitting partial ROI caches (verified in real `T07a` replay).
3. **Pixel Exactness via `dual_raster_stream` (`clock.py`)**:
   - Empirically, `ffmpeg ... -vf scale=W:H,format=rgb24` and `scale=W:H,format=bgr24` differ by up to **4 intensity levels** due to `libswscale` internal routing, which shifted `T02` `R0` matches (`5 → 10`) when sharing naive color conversions.
   - `dual_raster_stream` decodes the compressed video stream **once** and splits in filtergraph (`[0:v:0]split=2[s1][s2]`) to produce bit-exact `rgb24` (for `D1–D5` & `SpatialStudy`) and `bgr24` (for `R0/R1/R3/R4/E`) outputs simultaneously (`rgb_exact=True, bgr_exact=True`), while emitting only `rgb24` when relations are unrequested.
4. **Immutable Evidence Provenance (`index.js` & `proof.js`)**:
   - Every delivered image generates an `evidence_id` (`ev-*`) backed by `png_sha256`, `pts`, `source_frame`, `time_base`, and append-only session JSONL ledger snapshots (`archive/index.json`).
   - Composite `evidence_view_pack` panels stamp per-tile `parent_evidence_id`, `parent_png_sha256`, `pts`, `native_xywh`, and panel bounding coordinates, verified with `pixel_parity_max_diff == 0` for lossless tile extraction.
5. **Dual Mode Tool Registration (`ic01_plugin.js`)**:
   - **DSH Host (`disclosureMode: "dynamic"`)**: Registers **11 core tools** initially (`video_open`, `observation_goal`, `observation_coverage`, `catalog_search`, `delivery_request`, `source_resample`, `evidence_list`, `observer_guide`, `observation_query`, `requirement_query`, `requirement_expand`) and unlocks deferred capabilities on demand via `observer_guide` (`Cordis ScopedLayers`).
   - **Standard MCP (`mcp_stdio.js` / `fallbackToStatic`)**: Cleanly exposes the full static tool surface (`listChanged: false`) while enforcing directory containment (`trustedInputPath`).

---

## 2. Workspace Cache & Atomic Storage Layout

Each indexed video stores artifacts under `<cacheDir>/observer-index-v5/<video_sha256>-source-<runtime_key>/`:
- `clock.json`, `manifest.json`, `catalog.json`: Exact source frame table & runtime bindings.
- `computation-units/registration/win-<w>-motion.json`: Shared full-frame `phaseCorrelate` `(dx, dy, sharpness)` roots.
- `computation-units/nominations/`: `<w>-<dim>.json` (`global_filtered`) vs `roi-<digest>-<w>-<dim>.json` (`roi_local`).
- `computation-units/rasters/{rgb24,bgr24}/batch-<hash>.{pak,idx.json}`: Atomic bundled analysis frames eliminating thousands of tiny frame files.
- `computation-units/relation/windows/win-<w>.bundle.zlib`: Compressed IEEE-754 track/group/relation store written atomically per `128`-pair chunk (supports crash resumption & corrupted-chunk recovery).
