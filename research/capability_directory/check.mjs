import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CATALOG } from '../../video_observer_offline060/capability_catalog.js'
import { apply as offlineApply } from '../../video_observer_offline060/index.js'
import { apply as liveApply } from '../../video_observer_offline060/live_plugin.js'
import { apply as dimensionsApply } from '../dimensions/index.mjs'
import { apply as amrApply } from '../amr/index.mjs'
import { apply as stage18Apply } from '../stage18/index.mjs'
import { apply as directoryApply, CORE_AUTONOMOUS_TOOLS } from './index.mjs'

const [outArg, pythonArg] = process.argv.slice(2)
if (!outArg || !pythonArg) {
  throw new Error('Usage: node research/capability_directory/check.mjs <new-output-dir> <python>')
}
const out = resolve(outArg)
const pythonPath = resolve(pythonArg)
await rm(out, { recursive: true, force: true })
await mkdir(out, { recursive: true })

const hash = (raw) => createHash('sha256').update(raw).digest('hex')

// 1. Generate a deterministic synthetic textured video with moving shapes (no private assets).
const videoPath = join(out, 'synthetic.mp4')
const frameDir = join(out, 'synth_frames')
await mkdir(frameDir, { recursive: true })
execFileSync(pythonPath, [
  '-B', '-X', 'utf8', '-c',
  `
import cv2, numpy as np
from pathlib import Path
out = Path(${JSON.stringify(frameDir)})
rng = np.random.default_rng(42)
bg = rng.integers(30, 95, (240, 320, 3), dtype=np.uint8)
for idx in range(25):
    img = bg.copy()
    x1 = 40 + idx * 5
    cv2.rectangle(img, (x1, 70), (x1 + 36, 106), (20, 220, 240), -1)
    cv2.rectangle(img, (x1 + 4, 74), (x1 + 32, 102), (240, 60, 40), 2)
    if idx >= 10:
        x2 = 220 - (idx - 10) * 6
        cv2.circle(img, (x2, 160), 18, (60, 240, 80), -1)
    cv2.imwrite(str(out / f"{idx:04d}.png"), img)
`,
], { stdio: 'inherit' })
execFileSync('ffmpeg', [
  '-v', 'error', '-y', '-framerate', '10',
  '-i', join(frameDir, '%04d.png'),
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18',
  videoPath,
], { stdio: 'inherit' })
await rm(frameDir, { recursive: true, force: true })

const videoSha = hash(await readFile(videoPath))

// Build base offline index once so we can also construct a signed Stage 18-style bundle for A/B/C/D + AMR tests.
let attachments = []
const services = {
  llm: { resolveModelInfo: async () => ({ inputModalities: ['image'] }) },
  attachments: {
    saveImage: async ({ data, mediaType }) => {
      const sha = hash(data)
      attachments.push(sha)
      return {
        attachmentId: 'sha256:' + sha,
        mediaType,
        width: data.readUInt32BE(16),
        height: data.readUInt32BE(20),
        bytes: data.length,
      }
    },
  },
}

function makeHarness(plugin, config, id = 'agent-1') {
  const tools = new Map()
  const session = { requestHeader: () => ({ config: { provider: 'engineering', model: 'engineering' } }) }
  const exec = { agent: { id, session } }
  plugin({ effect: (f) => f(), tools: { register: (t) => tools.set(t.name, t) }, get: (k) => services[k] }, config)
  const call = async (name, args) => {
    const t = tools.get(name)
    assert.ok(t, `Expected registered tool ${name}`)
    const value = await t.execute(args, exec)
    const rendered = t.output.render(args, value)
    assert.ok(Array.isArray(rendered))
    return value
  }
  return { tools, call, exec }
}

// 2. Test formal offline plugin (v0.6.0) + dimensions + Stage 18 bundle setup.
const formalCache = join(out, 'formal-cache')
const formal = makeHarness(offlineApply, { cacheDir: formalCache, pythonPath, processLocks: false }, 'formal-agent')
const beforeOpenAttach = attachments.length
const rootOverview = await formal.call('observer_guide', {})
assert.equal(rootOverview.mode, 'progressive_tree')
assert.equal(rootOverview.top_level.length, 6)
assert.ok(rootOverview.overview.length < 650)
assert.equal(attachments.length, beforeOpenAttach, 'Root catalog query must deliver 0 images')

// Verify single-branch expansion excludes unrelated branches and reports formal vs research differences.
const scopeBranch = await formal.call('observer_guide', { capability: 'scope_refinement' })
assert.equal(scopeBranch.id, 'scope_refinement')
assert.ok(Array.isArray(scopeBranch.children) && scopeBranch.children.length === 5)
assert.ok(!('top_level' in scopeBranch))
const amrLeafInFormal = await formal.call('observer_guide', { capability: 'scope_refinement.amr_time_space_refine' })
assert.equal(amrLeafInFormal.availability.status, 'unavailable')
assert.equal(amrLeafInFormal.tool_specs[0].available, false)

const liveLeafInFormal = await formal.call('observer_guide', { capability: 'overview.live_stream' })
assert.equal(liveLeafInFormal.availability.status, 'unavailable')

// Unknown capability & unknown tool handling.
const unknownCap = await formal.call('observer_guide', { capability: 'nonexistent.branch' })
assert.equal(unknownCap.status, 'unknown_capability')
assert.equal(unknownCap.available_top_level.length, 6)
const unknownTool = await formal.call('observer_guide', { tool: 'nonexistent_tool' })
assert.equal(unknownTool.status, 'unknown_tool')

// Direct leaf lookup with live schemas and consistency check across ALL registered tools.
const directLeaf = await formal.call('observer_guide', { capability: 'original_access.direct_pts_delivery' })
assert.equal(directLeaf.availability.status, 'available')
assert.equal(directLeaf.delivers_images, true)
assert.equal(directLeaf.direct_access, true)
assert.equal(directLeaf.tool_specs[0].name, 'delivery_request')
assert.deepEqual(directLeaf.tool_specs[0].parameters, formal.tools.get('delivery_request').parameters)

// Full manifest query on demand, zero images.
const fullManifest = await formal.call('observer_guide', { manifest: true })
assert.ok(fullManifest.capability_count >= Object.keys(CATALOG.capabilities).length)
assert.equal(attachments.length, beforeOpenAttach, 'All metadata/manifest queries must deliver 0 images')

// Every tool in CATALOG.tools must match real registered names/schemas where registered.
for (const [toolName, toolDef] of formal.tools) {
  assert.ok(CATALOG.tools[toolName], `Tool ${toolName} missing from capability_catalog.json`)
  const lookedUp = await formal.call('observer_guide', { tool: toolName })
  assert.equal(lookedUp.tool, toolName)
  assert.equal(lookedUp.availability.status, 'available')
  assert.deepEqual(lookedUp.parameters, toolDef.parameters)
}

// Open synthetic video on formal plugin so we get a real indexed catalog/manifest/wave to build a Stage 18 bundle & plan.
const openedFormal = await formal.call('video_open', { path: videoPath })
assert.equal(openedFormal.video_sha256, videoSha)
await formal.call('observation_goal', { goal: 'Verify consistency of original access and measurement outputs.' })
const formalCatalogSearch = await formal.call('catalog_search', { mode: 'earliest', page_size: 4 })
const samplePts = Number(formalCatalogSearch.frames.match(/pts=(-?\d+)/)[1])
const formalOriginal = await formal.call('delivery_request', { pts: [samplePts], reason: 'Read formal original frame for byte comparison.' })
const formalAttachmentId = formalOriginal.images[0].attachmentId

// Verify pre-existing index files and construct a valid Stage 18 bundle + AMR plan.
const probe = JSON.parse(execFileSync('ffprobe', [
  '-v', 'error', '-select_streams', 'v:0', '-show_frames', '-show_streams',
  '-show_entries', 'frame=pts,pts_time:stream=time_base,width,height', '-of', 'json', videoPath,
], { encoding: 'utf8' }))
const { width, height, time_base } = probe.streams[0]
const clock = probe.frames.map((f, frame) => ({ pts: Number(f.pts), seconds: Number(f.pts_time), frame }))
const [leftClock, rightClock] = [clock[0], clock.at(-1)]

const bundleDir = join(out, 'stage18-bundle')
await mkdir(join(bundleDir, 'checkpoints'), { recursive: true })
const indexRoot = join(formalCache, 'observer-index-v5', `${videoSha}-fps5-analysis`)
const origManifest = JSON.parse(await readFile(join(indexRoot, 'manifest.json'), 'utf8'))
const origCatalog = JSON.parse(await readFile(join(indexRoot, 'catalog.json'), 'utf8'))
const origWave = JSON.parse(await readFile(join(indexRoot, 'wave.json'), 'utf8'))

// Ensure full pool covers every real clock frame as required by stage18/index.mjs.
const catPts = new Set(origCatalog.frames.map((f) => f.pts))
const fullPool = clock.map((c) => ({
  frame_id: `${videoSha}:${c.frame}:${c.pts}:${time_base}`,
  source_frame: c.frame,
  pts: c.pts,
  seconds: c.seconds,
  in_catalog: catPts.has(c.pts),
}))
const s18Manifest = {
  ...origManifest,
  sampled_frame_count: fullPool.length,
  pool: fullPool,
}
const anchorRow = origCatalog.frames[0]
const nextRow = origCatalog.frames[Math.min(1, origCatalog.frames.length - 1)]
const s18Routes = {
  schema: 1,
  source_sha256: videoSha,
  time_base,
  coordinate_scope: 'unrotated 320-wide analysis pixels',
  domains_by_pts: {
    [anchorRow.pts]: [{
      dimension_id: 'D3',
      role: 'component_near_repeatable_edge',
      evidence_root_ids: [`${anchorRow.frame_id}:registered_neighborhood`],
      comparison_frame_ids: [nextRow.frame_id],
      confidence_scope: 'measured analysis domain',
      measurement: { kind: 'projected_point_group_near_change', points_grid_xy: [[80, 90], [90, 95]] },
    }],
  },
  per_pts: {
    [anchorRow.pts]: [{
      id: `${anchorRow.frame_id}|${nextRow.frame_id}:R3:0`,
      channel: 'R3',
      root: `${anchorRow.frame_id}|${nextRow.frame_id}:cr02_correspondence`,
      pts: [anchorRow.pts, nextRow.pts],
      source_frame_ids: [anchorRow.frame_id, nextRow.frame_id],
      measurement: { relation: 'separating', scope: 'coherent point groups', geometry: { distance_delta_px: 4.5 } },
    }],
  },
  evolution: [{
    id: 'evol-001',
    channel: 'R3',
    pts: [clock[0].pts, clock[Math.min(5, clock.length - 1)].pts, clock[Math.min(10, clock.length - 1)].pts],
    frame_ids: [fullPool[0].frame_id, fullPool[Math.min(5, fullPool.length - 1)].frame_id, fullPool[Math.min(10, fullPool.length - 1)].frame_id],
    roots: [`${fullPool[0].frame_id}|${fullPool[5].frame_id}:cr02_correspondence`],
    states: ['comotion', 'separating'],
    shared_point_counts: [4],
    catalogue_addresses: [clock[0].pts],
    scope: 'verified intermediate rasters',
  }],
}
await writeFile(join(bundleDir, 'manifest.json'), JSON.stringify(s18Manifest))
await writeFile(join(bundleDir, 'catalog.json'), JSON.stringify(origCatalog))
await writeFile(join(bundleDir, 'wave.json'), JSON.stringify(origWave))
await writeFile(join(bundleDir, 'index.json'), JSON.stringify({ ok: true }))
await writeFile(join(bundleDir, 'routes.json'), JSON.stringify(s18Routes))

const bindingObj = {
  version: 1,
  source_sha256: videoSha,
  research_binding_sha256: '1c46f9953ed4024dc9f764de63749490fd1ed6b1a5d946b723ca1e3c95bddf20',
  files: Object.fromEntries(await Promise.all(['manifest.json', 'catalog.json', 'wave.json', 'index.json', 'routes.json'].map(async (f) => [f, hash(await readFile(join(bundleDir, f)))]))),
}
const bindingBytes = Buffer.from(JSON.stringify(bindingObj))
await writeFile(join(bundleDir, 'binding.json'), bindingBytes)
const bindingSha = hash(bindingBytes)

const planPath = join(out, 'amr-plan.json')
await writeFile(planPath, JSON.stringify({
  sha256: videoSha,
  width,
  height,
  time_base,
  clock,
  edges: [],
  nodes: [{
    id: 'source',
    kind: 'source_range',
    parent_id: null,
    start: leftClock.seconds,
    end: rightClock.seconds,
    bounds_pts: [leftClock.pts, rightClock.pts],
    known_pts: [leftClock.pts, rightClock.pts],
    children: [],
    nominees: [],
    stops: {},
  }],
}))

// 3. Compare Stage 18 Modes A/B/C/D and Directory Static Profile on same source & measurements.
const baselineD = makeHarness(stage18Apply, {
  authorizedSource: videoPath,
  studyBundle: { directory: bundleDir, bindingSha },
  navigationMode: 'D',
  amrEnabled: true,
  planPath,
  cacheDir: join(out, 's18-d-cache'),
  pythonPath,
  processLocks: false,
}, 's18-d')

const dirStaticD = makeHarness(directoryApply, {
  authorizedSource: videoPath,
  studyBundle: { directory: bundleDir, bindingSha },
  navigationMode: 'D',
  amrEnabled: true,
  planPath,
  cacheDir: join(out, 'dir-d-cache'),
  pythonPath,
  processLocks: false,
  disclosureMode: 'static',
}, 'dir-static-d')

// Also test Mode B (no local_measurement / relation_evolution / AMR) and Mode A (no observer_guide).
const dirModeB = makeHarness(directoryApply, {
  authorizedSource: videoPath,
  studyBundle: { directory: bundleDir, bindingSha },
  navigationMode: 'B',
  amrEnabled: false,
  planPath,
  cacheDir: join(out, 'dir-b-cache'),
  pythonPath,
  processLocks: false,
}, 'dir-b')

const dirModeA = makeHarness(directoryApply, {
  authorizedSource: videoPath,
  studyBundle: { directory: bundleDir, bindingSha },
  navigationMode: 'A',
  amrEnabled: false,
  planPath,
  cacheDir: join(out, 'dir-a-cache'),
  pythonPath,
  processLocks: false,
}, 'dir-a')
assert.ok(!dirModeA.tools.has('observer_guide'), 'Mode A keeps observer_guide absent')

// Check Mode B vs Mode D differences via observer_guide.
const bRel = await dirModeB.call('observer_guide', { capability: 'spatial_relation_evidence.scoped_point_and_group_relations' })
const dRel = await dirStaticD.call('observer_guide', { capability: 'spatial_relation_evidence.scoped_point_and_group_relations' })
assert.equal(bRel.availability.status, 'unavailable')
assert.equal(dRel.availability.status, 'available')
const dAmr = await dirStaticD.call('observer_guide', { capability: 'scope_refinement.amr_time_space_refine' })
assert.equal(dAmr.availability.status, 'available')
assert.equal(dAmr.tool_specs[0].name, 'amr_refine')
assert.deepEqual(dAmr.tool_specs[0].parameters, dirStaticD.tools.get('amr_refine').parameters)

// Check horizontal related links exist and resolve cleanly.
assert.ok(dAmr.related.some((r) => r.id === 'original_access.direct_pts_delivery'))
for (const rel of dAmr.related) {
  const target = await dirStaticD.call('observer_guide', { capability: rel.id })
  assert.equal(target.id, rel.id)
}

// Check measurement consistency before & after capability directory expansion!
await baselineD.call('video_open', { path: videoPath })
await baselineD.call('observation_goal', { goal: 'Measure visual_compare and AMR before directory.' })
const basePair = await baselineD.call('visual_compare', { pts_a: clock[0].pts, pts_b: clock[10].pts })
const baseAmr = await baselineD.call('amr_refine', { node_id: 'source', mode: 'time', reason: 'Bisect source interval baseline.' })

const attachBeforeDir = attachments.length
await dirStaticD.call('observer_guide', {})
await dirStaticD.call('observer_guide', { capability: 'spatial_relation_evidence' })
await dirStaticD.call('observer_guide', { capability: 'spatial_relation_evidence.discrete_relation_evolution' })
await dirStaticD.call('observer_guide', { dimension: 'D2' })
assert.equal(attachments.length, attachBeforeDir, 'Directory expansion must deliver 0 images')

await dirStaticD.call('video_open', { path: videoPath })
await dirStaticD.call('observation_goal', { goal: 'Measure visual_compare and AMR after directory.' })
const dirPair = await dirStaticD.call('visual_compare', { pts_a: clock[0].pts, pts_b: clock[10].pts })
const dirAmr = await dirStaticD.call('amr_refine', { node_id: 'source', mode: 'time', reason: 'Bisect source interval after directory.' })
assert.deepEqual(dirPair.channels.phase, basePair.channels.phase)
assert.equal(dirPair.channels.hsv_total_variation, basePair.channels.hsv_total_variation)
assert.deepEqual(dirAmr.summary.pts, baseAmr.summary.pts)
assert.equal(dirAmr.images.length, 0)

// Check original access independence (off-catalogue PTS without touching tree or AMR).
const offCat = fullPool.find((r) => !r.in_catalog)
if (offCat) {
  await dirModeA.call('video_open', { path: videoPath })
  await dirModeA.call('observation_goal', { goal: 'Verify off-catalogue original independent of navigation.' })
  const aImg = await dirModeA.call('delivery_request', { pts: [offCat.pts], reason: 'Read off-catalogue frame in Mode A.' })
  const dImg = await dirStaticD.call('delivery_request', { pts: [offCat.pts], reason: 'Read off-catalogue frame in Mode D.' })
  assert.equal(aImg.images[0].attachmentId, dImg.images[0].attachmentId)
}
const sameFormalImg = await dirStaticD.call('delivery_request', { pts: [samplePts], reason: 'Verify formal original byte identity.' })
assert.equal(sameFormalImg.images[0].attachmentId, formalAttachmentId)

// 4. Test Live Plugin capability availability accuracy!
const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
if (DatabaseSync) {
  const dbPath = join(out, 'live.sqlite')
  const db = new DatabaseSync(dbPath)
  db.exec('CREATE TABLE metadata(key TEXT PRIMARY KEY, value TEXT); CREATE TABLE events(sequence INTEGER PRIMARY KEY, event TEXT, committed_pts INTEGER, document TEXT); CREATE TABLE frames(pts INTEGER PRIMARY KEY, seconds REAL, source_frame INTEGER, width INTEGER, height INTEGER, sha TEXT, information REAL, delta_mad REAL, exposure REAL, png BLOB);')
  db.prepare('INSERT INTO metadata(key,value) VALUES (?,?)').run('stream_id', 'stream-test')
  db.prepare('INSERT INTO metadata(key,value) VALUES (?,?)').run('source_sha256', videoSha)
  db.prepare('INSERT INTO metadata(key,value) VALUES (?,?)').run('time_base', time_base)
  db.prepare('INSERT INTO metadata(key,value) VALUES (?,?)').run('closed', 'false')
  db.close()
  const live = makeHarness(liveApply, { streamDb: dbPath }, 'live-agent')
  const liveOverview = await live.call('observer_guide', {})
  assert.equal(liveOverview.mode, 'progressive_tree')
  const liveLeaf = await live.call('observer_guide', { capability: 'overview.live_stream' })
  assert.equal(liveLeaf.availability.status, 'available')
  const offlineLeafInLive = await live.call('observer_guide', { capability: 'multidimensional_evidence.catalog' })
  assert.equal(offlineLeafInLive.availability.status, 'unavailable')
}

// 5. Test Dynamic Disclosure Candidate + Session Isolation + Fallback + Real Tool Execution!
// Create a lightweight Cordis-compatible scoped ToolRuntime simulation (mirrors @deepseek-ai/dsh-tools ScopedLayers).
function createScopedToolRuntime() {
  const globalTools = new Map()
  const scopedTools = new WeakMap()
  const events = []
  const getScopeMap = (agent) => {
    if (!agent) return null
    if (!scopedTools.has(agent)) scopedTools.set(agent, new Map())
    return scopedTools.get(agent)
  }
  const visibleFor = (agent) => {
    const merged = new Map(globalTools)
    const own = getScopeMap(agent)
    if (own) for (const [k, v] of own) merged.set(k, v)
    return merged
  }
  const makeAgent = (id) => {
    const session = { id, requestHeader: () => ({ config: { provider: 'engineering', model: 'engineering' } }) }
    const agent = { id, session }
    agent.ctx = {
      tools: {
        register(t) {
          getScopeMap(agent).set(t.name, t)
          events.push({ type: 'tools/change', scope: id, tool: t.name })
          return () => getScopeMap(agent).delete(t.name)
        },
      },
    }
    return agent
  }
  const ctx = {
    effect: (f) => f(),
    tools: {
      register(t) {
        globalTools.set(t.name, t)
        events.push({ type: 'tools/change', scope: 'global', tool: t.name })
        return () => globalTools.delete(t.name)
      },
    },
    get: (k) => services[k],
  }
  const execute = async (agent, name, args) => {
    const tool = visibleFor(agent).get(name)
    if (!tool) {
      const err = new Error(`Unknown tool: ${name}`)
      err.code = 'UNKNOWN_TOOL'
      throw err
    }
    return tool.execute(args, { agent })
  }
  return { ctx, makeAgent, visibleFor, execute, events }
}

const sim = createScopedToolRuntime()
directoryApply(sim.ctx, {
  authorizedSource: videoPath,
  studyBundle: { directory: bundleDir, bindingSha },
  navigationMode: 'D',
  amrEnabled: true,
  planPath,
  cacheDir: join(out, 'dyn-cache'),
  pythonPath,
  processLocks: false,
  disclosureMode: 'dynamic',
})

const agentA = sim.makeAgent('session-A')
const agentB = sim.makeAgent('session-B')

// Initially only core autonomous tools are visible in both sessions.
assert.deepEqual([...sim.visibleFor(agentA).keys()].sort(), [...CORE_AUTONOMOUS_TOOLS].sort())
assert.deepEqual([...sim.visibleFor(agentB).keys()].sort(), [...CORE_AUTONOMOUS_TOOLS].sort())

// Direct call to deferred tool before discovery fails with UNKNOWN_TOOL.
await assert.rejects(sim.execute(agentA, 'amr_query', { detail: 'guide' }), (e) => e.code === 'UNKNOWN_TOOL')

// Open video & read original directly WITHOUT touching tree or AMR (autonomy preserved!).
await sim.execute(agentA, 'video_open', { path: videoPath })
await sim.execute(agentA, 'observation_goal', { goal: 'Verify autonomous original read before any branch expansion.' })
const dynDirect = await sim.execute(agentA, 'delivery_request', { pts: [samplePts], reason: 'Autonomous read in dynamic mode.' })
assert.equal(dynDirect.images[0].attachmentId, formalAttachmentId)

// Session A expands scope_refinement -> amr_query & amr_refine become ACTUALLY callable in Session A!
const expandedA = await sim.execute(agentA, 'observer_guide', { capability: 'scope_refinement' })
assert.equal(expandedA.disclosure_status, 'dynamic_session_registration')
assert.ok(expandedA.newly_exposed_tools.includes('amr_query'))
assert.ok(expandedA.newly_exposed_tools.includes('amr_refine'))
assert.ok(sim.visibleFor(agentA).has('amr_query'))
const amrGuideA = await sim.execute(agentA, 'amr_query', { detail: 'guide' })
assert.ok(amrGuideA.purpose)

// Session isolation: Session B STILL does NOT see amr_query or amr_refine!
assert.ok(!sim.visibleFor(agentB).has('amr_query'))
await assert.rejects(sim.execute(agentB, 'amr_query', { detail: 'guide' }), (e) => e.code === 'UNKNOWN_TOOL')

// Fallback check: when host lacks dynamic registration support, falls back cleanly to static.
const fallbackHarness = makeHarness(directoryApply, {
  authorizedSource: videoPath,
  studyBundle: { directory: bundleDir, bindingSha },
  navigationMode: 'D',
  amrEnabled: true,
  planPath,
  cacheDir: join(out, 'fallback-cache'),
  pythonPath,
  processLocks: false,
  disclosureMode: 'dynamic',
  supportsDynamicRegistration: false,
}, 'fallback-agent')
assert.equal(fallbackHarness.tools.size, baselineD.tools.size)

// 6. Optional real @deepseek-ai/dsh-tools verification if DSH_TOOLS_PATH env var is provided.
let realDshToolsVerified = false
if (process.env.DSH_TOOLS_PATH) {
  const { ToolRuntime } = await import(pathToFileURL(resolve(process.env.DSH_TOOLS_PATH)).href)
  const { Context } = await import(pathToFileURL(resolve(process.env.DSH_CORDIS_PATH)).href)
  const { createScope } = await import(pathToFileURL(resolve(process.env.DSH_SCOPE_PATH)).href)
  const rootCtx = new Context()
  rootCtx.provide('systemPrompt', {
    tools: () => () => {},
    section: () => () => {},
    getSectionOrder: () => 0,
  })
  rootCtx.provide('llm', services.llm)
  rootCtx.provide('attachments', services.attachments)
  let toolChangeCount = 0
  rootCtx.on('tools/change', () => { toolChangeCount++ })
  await rootCtx.plugin(ToolRuntime)
  let loopCtx
  await rootCtx.plugin({
    name: 'test-loop-host',
    inject: ['tools'],
    apply(ctx) { loopCtx = ctx },
  })
  const toolsSvc = loopCtx.tools

  directoryApply(loopCtx, {
    authorizedSource: videoPath,
    studyBundle: { directory: bundleDir, bindingSha },
    navigationMode: 'D',
    amrEnabled: true,
    planPath,
    cacheDir: join(out, 'real-dsh-cache'),
    pythonPath,
    processLocks: false,
    disclosureMode: 'dynamic',
  })

  const sA = { id: 'real-A', session: { id: 'real-A', requestHeader: () => ({ config: { provider: 'engineering', model: 'engineering' } }) } }
  const sB = { id: 'real-B', session: { id: 'real-B', requestHeader: () => ({ config: { provider: 'engineering', model: 'engineering' } }) } }
  sA.ctx = createScope(loopCtx, sA).ctx
  sB.ctx = createScope(loopCtx, sB).ctx

  assert.equal(toolsSvc.schemas(sA).length, CORE_AUTONOMOUS_TOOLS.size)
  assert.equal(toolsSvc.schemas(sB).length, CORE_AUTONOMOUS_TOOLS.size)

  const beforeCall = await toolsSvc.execute({ callId: 'c1', name: 'amr_query', arguments: { detail: 'guide' }, agent: sA, signal: new AbortController().signal })
  assert.equal(beforeCall.isError, true)
  assert.equal(beforeCall.error.info.code, 'UNKNOWN_TOOL')

  const changesBefore = toolChangeCount
  const guideCall = await toolsSvc.execute({
    callId: 'c2',
    name: 'observer_guide',
    arguments: { capability: 'scope_refinement' },
    agent: sA,
    signal: new AbortController().signal,
  })
  assert.equal(guideCall.isError, false, JSON.stringify(guideCall))
  assert.ok(toolChangeCount > changesBefore, 'Dynamic registration must emit tools/change')
  assert.ok(toolsSvc.schemas(sA).some((s) => s.name === 'amr_query'))
  assert.ok(!toolsSvc.schemas(sB).some((s) => s.name === 'amr_query'), 'Scoped registration must not leak to session B')

  const amrCallA = await toolsSvc.execute({ callId: 'c3', name: 'amr_query', arguments: { detail: 'guide' }, agent: sA, signal: new AbortController().signal })
  assert.equal(amrCallA.isError, false)

  const amrCallB = await toolsSvc.execute({ callId: 'c4', name: 'amr_query', arguments: { detail: 'guide' }, agent: sB, signal: new AbortController().signal })
  assert.equal(amrCallB.isError, true)
  assert.equal(amrCallB.error.info.code, 'UNKNOWN_TOOL')
  realDshToolsVerified = true
}

const summary = {
  passed: true,
  video_sha256: videoSha,
  formal_tools: formal.tools.size,
  stage18_d_amr_tools: baselineD.tools.size,
  directory_static_d_tools: dirStaticD.tools.size,
  directory_dynamic_initial_tools: CORE_AUTONOMOUS_TOOLS.size,
  capabilities_in_manifest: Object.keys(CATALOG.capabilities).length,
  tools_in_manifest: Object.keys(CATALOG.tools).length,
  metadata_image_attachments: 0,
  explicit_image_attachments: attachments.length,
  real_dsh_tools_verified: realDshToolsVerified,
}
await writeFile(join(out, 'result.json'), JSON.stringify(summary, null, 2))
console.log(JSON.stringify(summary, null, 2))
