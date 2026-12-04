# VisuReach Tool Discovery Regression & Acceptance Report (`TOOL_DISCOVERY_REGRESSION.md`)

> Acceptance executed deterministically with zero paid LLM/Agent calls, using synthetic textured video + synthetic Stage 18 bundle + SQLite live stream fixture + real `@deepseek-ai/dsh-tools` / `@deepseek-ai/dsh-scope` `ToolRuntime`.

---

## 1. Test Commands Executed

| Suite / Command | Scope |
| :--- | :--- |
| `node research/capability_directory/check.mjs <out> <python>` (with `DSH_TOOLS_PATH`, `DSH_CORDIS_PATH`, `DSH_SCOPE_PATH` pointing to `@deepseek-ai/dsh*`) | Formal v0.6.0, Stage 18 A/B/D parity, `live_plugin.js` SQLite fixture, static directory profile, dynamic DSH `ScopedLayers` + real `ToolRuntime` verification |
| `node research/capability_directory/measure_burden.mjs <out>` | Before/after initial schema chars, overview chars, duplicated description elimination, per-branch expansion sizes, full manifest size |
| `node research/amr/check.mjs <out> <python>` | Existing AMR refinement harness regression check |
| `node research/dimensions/check.mjs <out> <python>` | Existing D1–D6 + `dimensions/guide.mjs` integration check |
| `node research/stage18/check.mjs <out> <python>` | Existing Stage 18 Modes A/B/C/D regression check |

*(Pre-existing note: `research/core/check_revision.mjs` was left untouched and not re-targeted because it asserts specific private benchmark PTS timestamps `114176` / `579`.)*

---

## 2. Deterministic Acceptance Checklist

All checks in `research/capability_directory/check.mjs` assert the following behaviors deterministically:

| # | Acceptance Criterion | Observed Verification Behavior | Status |
| :--- | :--- | :--- | :--- |
| 1 | **Root capability directory query** | `observer_guide({})` returns `mode: 'progressive_tree'`, `top_level` length `6`, `overview.length < 650` (`593` chars), without schema bloat or other branches' internals. | PASS |
| 2 | **Single-branch expansion** | `observer_guide({ capability: 'scope_refinement' })` returns `id: 'scope_refinement'` and `children` length `5`, and omits `top_level` and unrelated branches. | PASS |
| 3 | **Lower-level / dimension query** | `observer_guide({ dimension: 'D2' })` and `observer_guide({ capability: 'spatial_relation_evidence.discrete_relation_evolution' })` return structured criteria, limitations, availability, and children/tool details. | PASS |
| 4 | **Direct leaf access** | `observer_guide({ capability: 'original_access.direct_pts_delivery' })` succeeds without first walking root -> branch, returning `availability.status: 'available'`, `delivers_images: true`, `direct_access: true`, and exact `delivery_request` `tool_specs[0].parameters`. | PASS |
| 5 | **Horizontal cross-links** | `scope_refinement.amr_time_space_refine` returns non-mandatory `related` links (including `original_access.direct_pts_delivery`), and every `related[].id` resolves cleanly via `observer_guide({ capability })`. | PASS |
| 6 | **Unknown & unavailable handling** | `observer_guide({ capability: 'nonexistent.branch' })` returns `status: 'unknown_capability'` + `available_top_level` (length `6`); `observer_guide({ tool: 'nonexistent_tool' })` returns `status: 'unknown_tool'`. Unavailable tools return `availability.status: 'unavailable'` with `tool_specs[0].available: false`. | PASS |
| 7 | **Formal vs Research vs Live runtime differences** | On formal `video_observer_offline060`, `scope_refinement.amr_time_space_refine` and `overview.live_stream` report `unavailable`. In Stage 18 Mode B (`amrEnabled: false`), `spatial_relation_evidence.scoped_point_and_group_relations` reports `unavailable`; in Stage 18 Mode D (`amrEnabled: true`), both report `available`. On `live_plugin.js` SQLite runtime, `overview.live_stream` is `available` while `multidimensional_evidence.catalog` is `unavailable`. Mode A omits `observer_guide` completely. | PASS |
| 8 | **Tool name & JSON schema consistency** | Every registered tool on formal `offline` and static `capability_directory` exists in `CATALOG.tools`, and `observer_guide({ tool })` returns `parameters` `assert.deepEqual` to the actually registered `tool.parameters`. Total manifest: `45` capabilities, `39` tools. | PASS |
| 9 | **Original access independence** | `delivery_request` on an off-catalogue PTS (`!r.in_catalog`) succeeds in Mode A and Mode D before any tree expansion or AMR call, returning identical `attachmentId` hashes matching formal `video_observer_offline060` byte-for-byte. | PASS |
| 10 | **Pre/post-directory measurement consistency** | `visual_compare` (`channels.phase`, `channels.hsv_total_variation`) and `amr_refine` (`summary.pts`, `images.length === 0`) return bit-identical results comparing baseline Stage 18 Mode D vs post-expansion `research/capability_directory`. | PASS |
| 11 | **Session isolation & real DSH `ToolRuntime` execution** | In `disclosureMode: 'dynamic'`, both simulated `ScopedLayers` and real `@deepseek-ai/dsh-tools` + `@deepseek-ai/dsh-scope` `ToolRuntime`: (a) start with `8` core tools (`CORE_AUTONOMOUS_TOOLS`); (b) reject `amr_query` with `UNKNOWN_TOOL` before disclosure; (c) register `amr_query` / `amr_refine` into Session A's scoped context only upon `observer_guide({ capability: 'scope_refinement' })`, emitting `tools/change`; (d) execute `amr_query` successfully in Session A; (e) keep Session B isolated (`!schemas(sB).some(...)` and `UNKNOWN_TOOL`). `supportsDynamicRegistration: false` falls back cleanly to all `34` tools. | PASS |
| 12 | **Zero automatic image attachments on metadata queries** | Across root overview, branch expansion, dimension query, tool lookup, and full `manifest: true` queries on all profiles, `metadata_image_attachments === 0` (`attachments.length` increases only on explicit `delivery_request` calls: `5` test frames total). | PASS |

---

## 3. Initial Description & Tool Schema Burden Comparison (`measure_burden.mjs`)

Comparing **Baseline Stage 18 Mode D + AMR** against **Capability Directory Static (`disclosureMode: 'static'`)** and **Dynamic Candidate Startup (`disclosureMode: 'dynamic'`)**:

| Metric | Baseline (Stage 18 Mode D + AMR) | Directory Static (`static`) | Directory Dynamic Startup (`dynamic`) |
| :--- | ---: | ---: | ---: |
| **Initial `registered_tools` count** | `34` | `34` | `8` (`-76.5%`) |
| **Initial `tool_schemas_chars` (name + description + JSON parameters)** | `28,036` | `24,797` (`-3,239`, `-11.55%`) | `6,882` (`-21,154`, `-75.45%`) |
| **Initial `tool_schemas_bytes`** | `28,038` | `24,799` | `6,884` |
| **Initial `tool_descriptions_chars`** | `12,101` | `8,862` (`-26.77%`) | `2,457` (`-79.70%`) |
| **Duplicated `GUIDE[tool][0]` descriptions in schemas** | `32` | `0` | `0` |
| **Initial overview prose (`overview` field)** | `512` chars | `593` chars | `593` chars |
| **Initial `observer_guide({})` structured JSON payload** | `1,237` chars | `3,512` chars (6 structured Level-1 summaries + queries hint) | `3,512` chars (+ mode/status fields) |
| **Catalog capability / tool coverage** | Ad-hoc partial guide (`32` tools, `GUIDE` dict) | `45` capabilities / `39` tools (`100%` of offline + AMR + live) | `45` capabilities / `39` tools on demand |
| **Full manifest (`manifest: true` w/ schemas)** | N/A | `150,721` chars | `150,721` chars |

### Per-Branch Progressive Expansion Payload Sizes (`disclosureMode: 'static'`)

| Level-1 Branch ID | Child Leaves | Expanded JSON Size (chars) | Expanded JSON Size (bytes) |
| :--- | ---: | ---: | ---: |
| `overview` | `5` | `3,255` | `3,433` |
| `multidimensional_evidence` | `11` | `5,544` | `5,892` |
| `spatial_relation_evidence` | `7` | `4,538` | `4,824` |
| `scope_refinement` | `5` | `3,545` | `3,767` |
| `original_access` | `4` | `3,097` | `3,257` |
| `observation_ledger` | `7` | `3,874` | `4,078` |
| **Sample single leaf (`spatial_relation_evidence.discrete_relation_evolution` w/ schema)** | `—` | `3,694` | `—` |

### Query Steps Needed & Distinction Between Prose Burden vs Schema Burden

1. **Discovery steps**:
   - Known leaf / tool: **1 step** (`observer_guide({ capability })` or `observer_guide({ tool })`, direct access without root traversal).
   - Unknown area via tree: **2 steps** (root `observer_guide({})` or direct branch `observer_guide({ capability: branch })`, then leaf/tool lookup).
2. **Prose burden vs. tool schema burden**:
   - Under **`disclosureMode: 'static'`**, **initial registered tool count stays unchanged (`34`)**, while tool schema payload drops by `3,239` chars (`-11.55%`) specifically because `compactToolDescriptions: true` removes `32` duplicated `GUIDE[tool][0]` summaries from `tool.description`—reducing duplicated guide prose without changing any parameter schemas or calling permissions. Meanwhile, structured root `observer_guide({})` grows from `1,237` chars to `3,512` chars because it replaces sparse text topics with 6 machine-usable Level-1 summaries while deferring the `150,721`-char full manifest and `3,097–5,544`-char branch payloads until queried.
   - Under **`disclosureMode: 'dynamic'`**, both prose burden **and** initial registered tool schema burden drop substantially (`34 -> 8` tools; `28,036 -> 6,882` schema chars, `-75.45%`) because non-core branch tools remain deferred until the session explicitly expands them via `observer_guide`.
   - These figures measure **payload size, duplication count, and deterministic API conformance only**; no claim is made about live LLM reasoning quality without running controlled model evaluations.
