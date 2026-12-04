import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { CATALOG } from '../../video_observer_offline060/capability_catalog.js'
import { apply as stage18Apply } from '../stage18/index.mjs'
import { apply as directoryApply } from './index.mjs'

const [outArg] = process.argv.slice(2)
if (!outArg) throw new Error('Usage: node research/capability_directory/measure_burden.mjs <output-dir>')
const out = resolve(outArg)
await rm(out, { recursive: true, force: true })
await mkdir(out, { recursive: true })

// Minimal valid studyBundle + plan fixture in memory/disk solely to load tool registrations (no video execution).
const bundleDir = join(out, 'bundle')
await mkdir(bundleDir, { recursive: true })
const dummySha = '0'.repeat(64)
const files = {
  'manifest.json': JSON.stringify({ video_sha256: dummySha, sampled_frame_count: 1, source_frame_count: 1, pool: [] }),
  'catalog.json': JSON.stringify({ source: { sha256: dummySha }, frames: [] }),
  'wave.json': JSON.stringify({ points: [], cues: [], unknown_intervals: [] }),
  'routes.json': JSON.stringify({ source_sha256: dummySha, time_base: '1/1000', domains_by_pts: {}, per_pts: {}, evolution: [] }),
}
const fileHashes = {}
for (const [name, content] of Object.entries(files)) {
  await writeFile(join(bundleDir, name), content)
  fileHashes[name] = createHash('sha256').update(content).digest('hex')
}
const bindingBytes = JSON.stringify({
  version: 1,
  source_sha256: dummySha,
  research_binding_sha256: '1c46f9953ed4024dc9f764de63749490fd1ed6b1a5d946b723ca1e3c95bddf20',
  files: fileHashes,
})
await writeFile(join(bundleDir, 'binding.json'), bindingBytes)
const bindingSha = createHash('sha256').update(bindingBytes).digest('hex')
const planPath = join(out, 'plan.json')
await writeFile(planPath, JSON.stringify({ sha256: dummySha, width: 320, height: 240, time_base: '1/1000', clock: [], nodes: [], edges: [] }))
const videoPath = join(out, 'dummy.mp4')
await writeFile(videoPath, '')

function collect(plugin, extraConfig) {
  const tools = new Map()
  plugin(
    { effect: (f) => f(), tools: { register: (t) => tools.set(t.name, t) }, get: () => undefined },
    {
      authorizedSource: videoPath,
      studyBundle: { directory: bundleDir, bindingSha },
      navigationMode: 'D',
      amrEnabled: true,
      planPath,
      cacheDir: join(out, 'cache'),
      processLocks: false,
      ...extraConfig,
    },
  )
  const schemas = [...tools.values()].map((t) => ({ name: t.name, description: t.description, parameters: t.parameters }))
  const schemaJson = JSON.stringify(schemas)
  const descChars = schemas.reduce((sum, s) => sum + (s.description?.length ?? 0), 0)
  return { tools, schemas, schemaBytes: Buffer.byteLength(schemaJson, 'utf8'), schemaChars: schemaJson.length, descChars }
}

// Measure Before (legacy duplicated descriptions), After Static (compact descriptions + tree), After Dynamic (core-only initial).
const legacyStage18 = collect(stage18Apply, { compactToolDescriptions: false })
const staticDir = collect(directoryApply, { disclosureMode: 'static', compactToolDescriptions: true })
const dynamicDir = collect(directoryApply, { disclosureMode: 'dynamic', compactToolDescriptions: true })

// Count duplicated tool description strings (tool.description containing CATALOG.tools[name].when verbatim).
const countDuplicates = (toolsMap) => {
  let dups = 0
  for (const [name, def] of toolsMap) {
    const when = CATALOG.tools[name]?.when
    if (when && def.description.includes(when)) dups++
  }
  return dups
}

// Measure legacy flat observer_guide({}) vs new progressive root overview vs single branch vs full manifest.
const legacyOverviewText = 'Use the catalogue, wave and unviewed axis to navigate. Figure 1 summarizes observed regions; Figure 2 measures projected relationships. Exact original reads can use any valid PTS or your chosen interval and density. Candidate views, state chains and revision review connect receipts without proving physical identity. Originals, crops, calculations and text clues have different support. Choose your own evidence, tools and stopping point. Call observer_guide with a tool name or topic for examples and recovery.'
const legacyFlatGuidePayload = JSON.stringify({
  overview: legacyOverviewText,
  available: [...legacyStage18.tools.keys()],
  topics: Object.keys(CATALOG.topics),
})

const exec = { agent: { id: 'measure', session: { requestHeader: () => ({ config: { provider: 'engineering', model: 'engineering' } }) } } }
const rootTreePayload = JSON.stringify(await staticDir.tools.get('observer_guide').execute({}, exec))

const branchSizes = {}
for (const rootId of CATALOG.root_ids) {
  const expanded = await staticDir.tools.get('observer_guide').execute({ capability: rootId }, exec)
  const serialized = JSON.stringify(expanded)
  branchSizes[rootId] = { chars: serialized.length, bytes: Buffer.byteLength(serialized, 'utf8'), child_count: expanded.children.length }
}
const leafSample = await staticDir.tools.get('observer_guide').execute({ capability: 'spatial_relation_evidence.discrete_relation_evolution' }, exec)
const fullManifest = await staticDir.tools.get('observer_guide').execute({ manifest: true, include_schemas: true }, exec)

// Compute total characters if someone had to call observer_guide({tool}) for all 34 tools + 6 dimensions in legacy setup.
let legacyAllToolGuidesChars = 0
for (const name of legacyStage18.tools.keys()) {
  const meta = CATALOG.tools[name]
  if (meta) legacyAllToolGuidesChars += JSON.stringify({ tool: name, when: meta.when, example: meta.example, recovery: meta.recovery, related: meta.next_suggested_tool, boundary: meta.boundary }).length
}

const report = {
  baseline_stage18_mode_d_amr: {
    initial_overview_prose_chars: legacyOverviewText.length,
    initial_guide_response_chars: legacyFlatGuidePayload.length,
    initial_registered_tools: legacyStage18.tools.size,
    initial_tool_schemas_chars: legacyStage18.schemaChars,
    initial_tool_schemas_bytes: legacyStage18.schemaBytes,
    initial_tool_descriptions_chars: legacyStage18.descChars,
    duplicated_guide_descriptions_in_schemas: countDuplicates(legacyStage18.tools),
    all_individual_tool_guides_chars: legacyAllToolGuidesChars,
    tool_discovery_hops: '1 call for flat names + up to N calls for individual tools (no branch grouping, no stage18/AMR/live capability map)',
  },
  after_static_capability_directory: {
    initial_overview_prose_chars: CATALOG.overview.length,
    initial_guide_response_chars: rootTreePayload.length,
    initial_registered_tools: staticDir.tools.size,
    initial_tool_schemas_chars: staticDir.schemaChars,
    initial_tool_schemas_bytes: staticDir.schemaBytes,
    initial_tool_descriptions_chars: staticDir.descChars,
    duplicated_guide_descriptions_in_schemas: countDuplicates(staticDir.tools),
    schema_reduction_chars: legacyStage18.schemaChars - staticDir.schemaChars,
    schema_reduction_pct: Number((((legacyStage18.schemaChars - staticDir.schemaChars) / legacyStage18.schemaChars) * 100).toFixed(2)),
    branch_expansion_sizes: branchSizes,
    sample_leaf_with_schema_chars: JSON.stringify(leafSample).length,
    full_manifest_with_schemas_chars: JSON.stringify(fullManifest).length,
    catalog_capability_count: Object.keys(CATALOG.capabilities).length,
    catalog_tool_count: Object.keys(CATALOG.tools).length,
    tool_discovery_hops: '1 call to expand branch or 1 direct call to leaf/tool/dimension',
  },
  after_dynamic_candidate_initial: {
    initial_registered_tools: dynamicDir.tools.size,
    initial_tool_schemas_chars: dynamicDir.schemaChars,
    initial_tool_schemas_bytes: dynamicDir.schemaBytes,
    initial_tool_descriptions_chars: dynamicDir.descChars,
    schema_reduction_vs_legacy_chars: legacyStage18.schemaChars - dynamicDir.schemaChars,
    schema_reduction_vs_legacy_pct: Number((((legacyStage18.schemaChars - dynamicDir.schemaChars) / legacyStage18.schemaChars) * 100).toFixed(2)),
  },
}

await writeFile(join(out, 'burden.json'), JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 2))
