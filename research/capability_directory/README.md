# Capability Directory Research Profile

`research/capability_directory/index.mjs` wraps the Stage 18 unified offline candidate (or standalone `video_observer_offline060`) with the unified machine-readable capability catalog (`video_observer_offline060/capability_catalog.json`) and progressive tree discovery through `observer_guide`.

## Modes

- `disclosureMode: 'static'` (default): Registers the profile's tools statically while eliminating duplicated guidance text from tool descriptions and enabling progressive 6-branch tree discovery via `observer_guide`.
- `disclosureMode: 'dynamic'` (experimental DSH candidate): Registers only the 8 core autonomous tools at startup (`video_open`, `observation_goal`, `observation_coverage`, `catalog_search`, `delivery_request`, `source_resample`, `evidence_list`, `observer_guide`) and dynamically registers discovered branch tools into `exec.agent.ctx.tools` per session when `observer_guide` expands a capability or tool. Falls back to static registration when `supportsDynamicRegistration: false`.

## Checks

```powershell
node research/capability_directory/check.mjs <output-dir> <python>
node research/capability_directory/measure_burden.mjs <output-dir>
```

## Reports & Machine-Readable Source of Truth

- Machine-readable catalog: [`video_observer_offline060/capability_catalog.json`](../../video_observer_offline060/capability_catalog.json) & [`video_observer_offline060/capability_catalog.js`](../../video_observer_offline060/capability_catalog.js)
- Tool audit inventory: [`TOOL_INVENTORY.md`](./TOOL_INVENTORY.md)
- Capability tree hierarchy & responsibilities: [`CAPABILITY_TREE.md`](./CAPABILITY_TREE.md)
- Progressive disclosure design & implementation: [`CAPABILITY_DISCOVERY_REPORT.md`](./CAPABILITY_DISCOVERY_REPORT.md)
- DSH dynamic tool-loading feasibility audit: [`DYNAMIC_TOOL_FEASIBILITY.md`](./DYNAMIC_TOOL_FEASIBILITY.md)
- Deterministic engineering acceptance & burden comparison: [`TOOL_DISCOVERY_REGRESSION.md`](./TOOL_DISCOVERY_REGRESSION.md)
