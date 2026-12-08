/**
 * Stage E End-to-End Engineering Verification Suite for VisuReach IC-01.
 *
 * Exercises the real Node plugin + real EvidenWeft unified runtime + real PrediLoom
 * PL-04 core + real FFmpeg decoding on deterministic synthetic clips (no fake returns).
 *
 * Usage:
 *   node verify_ic01.mjs <output-dir> <python-exe>
 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply as applyIc01, IC01_CORE_AUTONOMOUS_TOOLS } from './ic01_plugin.js'
import { apply as applyClassic } from './index.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const [outArg, pyArg] = process.argv.slice(2)
if (!outArg || !pyArg) {
  throw new Error('Usage: node verify_ic01.mjs <output-dir> <python-exe>')
}
const out = resolve(outArg)
const pythonPath = resolve(pyArg)
await rm(out, { recursive: true, force: true })
await mkdir(out, { recursive: true })

const sha = (buf) => createHash('sha256').update(buf).digest('hex')

// 1. Generate deterministic textured synthetic MP4 with moving patch, camera pan, and transient flash.
const videoPath = join(out, 'ic01_e2e.mp4')
execFileSync(
  pythonPath,
  [
    '-B',
    '-X',
    'utf8',
    '-c',
    `
import cv2, numpy as np, subprocess
rng = np.random.default_rng(20261204)
base = cv2.GaussianBlur(rng.integers(30, 210, (180, 320, 3), dtype=np.uint8), (3, 3), 0.7)
patch = rng.integers(40, 240, (36, 36, 3), dtype=np.uint8)
raw = bytearray()
for i in range(18):
    frame = np.roll(base, shift=(i, 0), axis=(0, 1)).copy()
    x = 55 + i * 5
    frame[70:106, x:x+36] = patch
    if i in (8, 9):
        cv2.rectangle(frame, (220, 25), (275, 75), (245, 245, 245), -1)
    raw.extend(frame.tobytes())
subprocess.run([
    'ffmpeg', '-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'bgr24',
    '-s', '320x180', '-r', '10', '-i', '-', '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p', '-video_track_timescale', '1000', ${JSON.stringify(videoPath)}
], input=bytes(raw), check=True)
`,
  ],
  { stdio: 'inherit' },
)
const videoSha = sha(await readFile(videoPath))

let attachments = []
const services = {
  llm: { resolveModelInfo: async () => ({ inputModalities: ['image'] }) },
  attachments: {
    saveImage: async ({ data, mediaType }) => {
      const s = sha(data)
      attachments.push(s)
      return {
        attachmentId: 'sha256:' + s,
        mediaType,
        width: data.readUInt32BE(16),
        height: data.readUInt32BE(20),
        bytes: data.length,
      }
    },
  },
}

function createScopedHost() {
  const globalTools = new Map()
  const scoped = new WeakMap()
  const scopeOf = (agent) => {
    if (!scoped.has(agent)) scoped.set(agent, new Map())
    return scoped.get(agent)
  }
  const visible = (agent) => {
    const merged = new Map(globalTools)
    for (const [k, v] of scopeOf(agent)) merged.set(k, v)
    return merged
  }
  const makeAgent = (id) => {
    const session = { id, requestHeader: () => ({ config: { provider: 'e2e', model: 'e2e' } }) }
    const agent = { id, session }
    agent.ctx = {
      tools: {
        register: (t) => {
          scopeOf(agent).set(t.name, t)
          return () => scopeOf(agent).delete(t.name)
        },
      },
    }
    return agent
  }
  const ctx = {
    effect: (fn) => fn(),
    tools: {
      register: (t) => {
        globalTools.set(t.name, t)
        return () => globalTools.delete(t.name)
      },
    },
    get: (k) => services[k],
  }
  const call = async (agent, name, args = {}) => {
    const t = visible(agent).get(name)
    if (!t) {
      const err = new Error(`UNKNOWN_TOOL:${name}`)
      err.code = 'UNKNOWN_TOOL'
      throw err
    }
    return t.execute(args, { agent })
  }
  return { ctx, makeAgent, visible, call }
}

// 2. Dynamic disclosure host + End-to-End Agent workflow (WITHOUT calling requirement_query first!)
const dynHost = createScopedHost()
applyIc01(dynHost.ctx, {
  cacheDir: join(out, 'dyn-cache'),
  pythonPath,
  processLocks: false,
  disclosureMode: 'dynamic',
})

const agentA = dynHost.makeAgent('e2e-agent-A')
const agentB = dynHost.makeAgent('e2e-agent-B')

// Verify initial dynamic core tools & deferred tools are not yet visible.
assert.deepEqual([...dynHost.visible(agentA).keys()].sort(), [...IC01_CORE_AUTONOMOUS_TOOLS].sort())
await assert.rejects(dynHost.call(agentA, 'evidence_views', { view: 'combined' }), (e) => e.code === 'UNKNOWN_TOOL')

// Step 1: Open video & record observation goal directly (PrediLoom NOT mandatory!)
const attach0 = attachments.length
const opened = await dynHost.call(agentA, 'video_open', { path: videoPath, analysis: 'full' })
assert.equal(opened.video_sha256, videoSha)
assert.equal(opened.source_frames, 18)
assert.equal(opened.sampled_frames, 18)
assert.equal(opened.sampling, 'all real source PTS')
assert.equal(attachments.length, attach0, 'video_open must deliver 0 images')

const goalRes = await dynHost.call(agentA, 'observation_goal', {
  goal: 'Locate moving patch displacement and verify native original frames.',
})
assert.ok(goalRes.recorded.includes('Opened observation task'))
assert.equal(attachments.length, attach0, 'observation_goal must deliver 0 images')

// Step 2: Initial catalog/wave query & native original delivery (including off-catalog PTS!)
const catRes = await dynHost.call(agentA, 'catalog_search', { mode: 'earliest', page_size: 8 })
assert.ok(catRes.matched > 0)
const catPtsMatches = [...catRes.frames.matchAll(/pts=(-?\d+)/g)].map((m) => Number(m[1]))
assert.ok(catPtsMatches.length > 0)
assert.equal(attachments.length, attach0, 'Metadata catalog_search must attach 0 images')

// Deliver 1 catalogued original + 1 non-catalog sampled PTS (if any, else direct PTS)
const cacheRoot = join(out, 'dyn-cache', 'observer-index-v5')
const indexFolder = (await readdir(cacheRoot)).find(name => name.startsWith('v2-ic01-') && !name.endsWith('-checkpoint'))
assert.ok(indexFolder)
const manifestOnDisk = JSON.parse(await readFile(join(cacheRoot, indexFolder, 'manifest.json'), 'utf8'))
assert.equal(manifestOnDisk.video_sha256, videoSha)
const offCatalog = manifestOnDisk.pool.find((r) => !r.in_catalog)
const reqPts = offCatalog ? [catPtsMatches[0], offCatalog.pts] : [catPtsMatches[0]]
const delivRes = await dynHost.call(agentA, 'delivery_request', {
  pts: reqPts,
  reason: 'Verify initial catalog frame and non-catalog source PTS.',
})
assert.equal(delivRes.delivered, reqPts.length)
assert.equal(delivRes.images[0].width, 320)
assert.equal(delivRes.images[0].height, 180)
assert.equal(attachments.length, attach0 + reqPts.length)

// Step 3: Express further needs via optional PrediLoom requirement_query (multi-solution + unknown + dynamic weights)
const attachBeforeReq = attachments.length
const reqPayload = await dynHost.call(agentA, 'requirement_query', {
  questions: [
    { terms: ['D2', 'D3'], operator: 'any', answer: 'yes' },
    { terms: ['R3', 'R4'], operator: 'any', answer: 'unknown' },
    { terms: ['native_original'], operator: 'any', answer: 'not_needed' },
  ],
  excluded: ['amr'],
  weights_for: ['D2', 'R3'],
  priorities: { D2: 2.0 },
  mode: 'progressive',
  suggest_questions: true,
})
assert.equal(reqPayload.mode, 'progressive')
assert.ok(reqPayload.compatible.length >= 2, 'Must preserve multiple compatible candidates')
assert.ok(reqPayload.compatible.every((c) => c.id !== 'amr_scope'), 'Excluded capability must be removed')
assert.ok(reqPayload.condition_summary.unknown_answers === 1)
assert.ok(reqPayload.condition_summary.not_needed_answers === 1)
assert.equal(attachments.length, attachBeforeReq, 'requirement_query must deliver 0 images')

// Expand handle in Session A -> succeeds; Session B cannot expand Session A handle; conflicting unknown query -> empty!
const handle0 = reqPayload.compatible[0].details
const expandedOpt = await dynHost.call(agentA, 'requirement_expand', {
  handle: handle0,
  questions: [
    { terms: ['D2', 'D3'], operator: 'any', answer: 'yes' },
    { terms: ['R3', 'R4'], operator: 'any', answer: 'unknown' },
    { terms: ['native_original'], operator: 'any', answer: 'not_needed' },
  ],
  excluded: ['amr'],
  weights_for: ['D2', 'R3'],
  priorities: { D2: 2.0 },
  include_evidence: true,
})
assert.ok(expandedOpt.option && expandedOpt.evidence)
await assert.rejects(
  dynHost.call(agentB, 'requirement_expand', {
    handle: handle0,
    questions: [{ terms: ['D2', 'D3'], operator: 'any', answer: 'yes' }],
    excluded: ['amr'],
  }),
  /valid handle/i,
)

const conflictReq = await dynHost.call(agentA, 'requirement_query', {
  questions: [
    { terms: ['physical_identity'], operator: 'any', answer: 'yes' },
    { terms: ['physical_identity'], operator: 'any', answer: 'no' },
  ],
  mode: 'full',
})
assert.equal(conflictReq.options.length, 0, 'Jointly unsatisfiable unknown attribute must return 0 candidates')

// Step 4: Progressive dynamic disclosure unlocks multidimensional_evidence, spatial_relation_evidence, scope_refinement, observation_ledger in Session A ONLY!
const expMulti = await dynHost.call(agentA, 'observer_guide', { capability: 'multidimensional_evidence' })
assert.equal(expMulti.disclosure_status, 'dynamic_session_registration')
assert.ok(dynHost.visible(agentA).has('wave_query'))
assert.ok(dynHost.visible(agentA).has('evidence_views'))
assert.ok(dynHost.visible(agentA).has('context_resample'))
assert.ok(dynHost.visible(agentA).has('reference_sample'))
assert.ok(!dynHost.visible(agentB).has('evidence_views'), 'Session B must remain isolated')
assert.ok(!dynHost.visible(agentB).has('reference_sample'), 'Session B must remain isolated')
const waveRes = await dynHost.call(agentA, 'wave_query', { page_size: 4 })
assert.equal(typeof waveRes.cues, 'string')
assert.ok(typeof waveRes.matched === 'number')

const needReq = await dynHost.call(agentA, 'requirement_query', {
  questions: [{ terms: ['separated_reference_candidates', 'hierarchical_refinement'], operator: 'any', answer: 'yes' }],
  mode: 'progressive',
})
assert.ok(needReq.compatible.some((c) => c.id === 'reference_sample'))
assert.ok(needReq.compatible.some((c) => c.id === 'amr_scope'))
assert.ok(needReq.attribute_descriptions.separated_reference_candidates.includes('【信息需求】'))

const refSample = await dynHost.call(agentA, 'reference_sample', { dimension: 'D2', max_centers: 2 })
assert.equal(refSample.automatic_attachments, 0)
assert.ok(typeof refSample.generation_basis === 'string' && refSample.generation_basis.includes('CR-07'))
assert.ok(refSample.parameters && typeof refSample.limits === 'string')
assert.ok(Array.isArray(refSample.sequence))

const expRel = await dynHost.call(agentA, 'observer_guide', { capability: 'spatial_relation_evidence' })
assert.ok(dynHost.visible(agentA).has('evidence_routes'))
assert.ok(dynHost.visible(agentA).has('relation_figure2'))
const expScope = await dynHost.call(agentA, 'observer_guide', { capability: 'scope_refinement' })
assert.ok(dynHost.visible(agentA).has('amr_scope'))
assert.ok(dynHost.visible(agentA).has('amr_query'))
assert.ok(dynHost.visible(agentA).has('amr_refine'))
assert.ok(!dynHost.visible(agentB).has('amr_refine'), 'Session B must remain isolated')
const expLedger = await dynHost.call(agentA, 'observer_guide', { capability: 'observation_ledger' })
assert.ok(dynHost.visible(agentA).has('observation_record'))
assert.ok(dynHost.visible(agentA).has('claim_verify'))

// Step 5: Read-only multi-view projection, optional CR-05 strategies, Figure 1 spatial sidecar & relation routes (zero images!)
const viewsRes = await dynHost.call(agentA, 'evidence_views', { view: 'all' })
assert.equal(viewsRes.image_cost, 0)
assert.equal(viewsRes.strategy, 'default')
assert.ok(viewsRes.views.combined.endpoint_routes > 0)

const viewsCr05 = await dynHost.call(agentA, 'evidence_views', { view: 'all', strategy: 'cr05' })
assert.equal(viewsCr05.image_cost, 0)
assert.equal(viewsCr05.strategy, 'cr05')
assert.ok(viewsCr05.cr05_orders.temporal_ranges.count > 0)
assert.ok(viewsCr05.cr05_orders.common_root.count >= 0)
const viewsCr05Ep = await dynHost.call(agentA, 'evidence_views', { view: 'endpoints', strategy: 'cr05_endpoints' })
assert.equal(viewsCr05Ep.strategy, 'cr05_endpoints')
assert.ok(Array.isArray(viewsCr05Ep.ordered_pts))

const routesMeas = await dynHost.call(agentA, 'evidence_routes', { channel: 'local_measurement', page_size: 10 })
assert.ok(routesMeas.items.length > 0, 'Expected live local_measurement spatial sidecar routes on synthetic video')
assert.ok(typeof routesMeas.items[0].measurement?.kind === 'string')
assert.ok(routesMeas.items[0].roots?.length > 0)
const targetPtsDetail = await dynHost.call(agentA, 'evidence_detail', {
  result_ref: routesMeas.result_ref,
  path: ['items', '0', 'measurement', 'target_pts'],
})
assert.equal(typeof targetPtsDetail.value, 'number')
const nativeScaleDetail = await dynHost.call(agentA, 'evidence_detail', {
  result_ref: routesMeas.result_ref,
  path: ['items', '0', 'measurement', 'native_scale_xy'],
})
assert.equal((nativeScaleDetail.entries ?? []).length, 2)
const routesMeasByRoot = await dynHost.call(agentA, 'evidence_routes', {
  channel: 'local_measurement',
  root: routesMeas.items[0].roots[0],
  page_size: 10,
})
assert.ok(routesMeasByRoot.items.length > 0 && routesMeasByRoot.items.every((r) => r.roots.includes(routesMeas.items[0].roots[0])))
const figPts = routesMeas.items.find((r) => catPtsMatches.includes(r.pts))?.pts ?? catPtsMatches[0]
const figRes = await dynHost.call(agentA, 'relation_figure2', { pts: figPts })
assert.equal(figRes.status, 'completed')
const figDetail = async (path) => {
  const page = await dynHost.call(agentA, 'evidence_detail', { result_ref: figRes.result_ref, path })
  return page.value ?? page.total ?? null
}
const figI = await figDetail(['figure1', 'I'])
const figScopedObs = await figDetail(['figure1', 'scoped_observations', 'count'])
const figRegionsCount = await figDetail(['candidate_regions'])
const figPairs = await figDetail(['figure2', 'distinct_pairs'])
assert.ok(figI >= 0)
assert.ok(figScopedObs > 0, 'Expected Figure 1 scoped_observations from Stage 18 spatial sidecar')
assert.equal(figRegionsCount, figScopedObs)
assert.ok(figPairs >= 0)

const routesLocal = await dynHost.call(agentA, 'evidence_routes', { channel: 'local_relation', page_size: 6 })
assert.ok(routesLocal.items.length > 0, 'Expected live local_relation routes on synthetic video')

// Step 6: Context resampling A -> B & AMR scope refinement (zero auto-images!)
const attachBeforeResample = attachments.length
const firstRound = await dynHost.call(agentA, 'context_resample', {
  mode: 'A', source_dimension: 'D2', target_dimension: 'D2',
})
const secondRound = await dynHost.call(agentA, 'context_resample', {
  mode: 'B', target_dimension: 'D2', previous_result_ref: firstRound.result_ref,
})
const resampleRes = await dynHost.call(agentA, 'context_resample', {
  mode: 'C', target_dimension: 'D3', previous_result_ref: secondRound.result_ref, max_gap_s: 0.15,
})
assert.equal(resampleRes.fallback_available, true)
assert.equal(resampleRes.source_sha256, videoSha)
assert.equal(secondRound.carrier_pts_count, firstRound.positive_pts_count)
assert.equal(resampleRes.carrier_pts_count, secondRound.positive_pts_count)
assert.equal(attachments.length, attachBeforeResample)

const firstPts = manifestOnDisk.pool[0].pts
const lastPts = manifestOnDisk.pool.at(-1).pts
const amrRes = await dynHost.call(agentA, 'amr_scope', {
  bounds_pts: [firstPts, lastPts],
  roi: [40, 50, 120, 80],
  level: 'nested',
  include_dacf_advisory: true,
})
assert.equal(amrRes.amr.automatic_attachments, 0)
assert.ok(amrRes.amr.amr_node_id)
assert.equal(amrRes.dacf_advisory.status, 'experimental')

// Complete Stage 18 AMR hierarchy: query -> time refine -> nested space refine -> evidence_routes(amr_node_id) -> cache & isolation
const amrGuide = await dynHost.call(agentA, 'amr_query', { detail: 'guide' })
assert.ok(amrGuide.purpose.includes('does not deliver an image'))
const amrList = await dynHost.call(agentA, 'amr_query', { start: 0, end: 2 })
assert.ok(amrList.items.some((n) => n.id === 'source'))
const amrSourceProof = await dynHost.call(agentA, 'amr_query', { node_id: 'source', detail: 'proof' })
assert.ok(amrSourceProof.proof.anchor_and_signal.sampled_frames === 18)

const amrTime1 = await dynHost.call(agentA, 'amr_refine', {
  node_id: 'source',
  mode: 'time',
  reason: 'Bisect source clock for sub-range comparison without images.',
})
assert.equal(amrTime1.images.length, 0)
assert.equal(amrTime1.summary.children.length, 2)
assert.equal(amrTime1.summary.scoped_calculations.length, 3)
assert.equal(amrTime1.summary.cache_hit, false)

const amrTimeCached = await dynHost.call(agentA, 'amr_refine', {
  node_id: 'source',
  mode: 'time',
  reason: 'Repeat identical refinement to verify cache reuse.',
})
assert.equal(amrTimeCached.summary.cache_hit, true)

const tChild = amrTime1.summary.children[0]
const amrNestedSpace = await dynHost.call(agentA, 'amr_refine', {
  node_id: tChild.id,
  mode: 'space',
  pts: tChild.bounds_pts,
  native_xywh: [40, 40, 80, 60],
  reason: 'Nested spatial quadrant refinement inside temporal child node.',
})
assert.equal(amrNestedSpace.images.length, 0)
assert.equal(amrNestedSpace.summary.children.length, 4)
assert.equal(amrNestedSpace.summary.scoped_calculations.length, 1)

const routesAmr = await dynHost.call(agentA, 'evidence_routes', { amr_node_id: tChild.id, page_size: 8 })
assert.equal(routesAmr.amr_node.id, tChild.id)
assert.ok(Array.isArray(routesAmr.known_calculation_refs))

// Cross-scope isolation: agentB must not see agentA's persisted AMR nodes!
await dynHost.call(agentB, 'video_open', { path: videoPath, analysis: 'full' })
await dynHost.call(agentB, 'observer_guide', { capability: 'scope_refinement' })
await assert.rejects(dynHost.call(agentB, 'amr_query', { node_id: tChild.id }), /UNKNOWN_NODE/)

// Persistence & replay: a fresh session for the same agent id restores SQLite tree and hits cache!
const agentARestart = dynHost.makeAgent('e2e-agent-A')
await dynHost.call(agentARestart, 'video_open', { path: videoPath, analysis: 'full' })
await dynHost.call(agentARestart, 'observer_guide', { capability: 'scope_refinement' })
const amrReplay = await dynHost.call(agentARestart, 'amr_refine', {
  node_id: 'source',
  mode: 'time',
  reason: 'Verify SQLite replay after session restart.',
})
assert.equal(amrReplay.summary.cache_hit, true)
assert.equal(attachments.length, attachBeforeResample, 'context_resample & AMR tools must attach 0 images')

// Step 7: Obtain new original evidence via source_resample & record observation + claim verify + evidence_list
const resampledImg = await dynHost.call(agentA, 'source_resample', {
  start: 0.2,
  end: 1.2,
  count: 2,
  reason: 'Verify intermediate displacement after context resampling.',
})
assert.equal(resampledImg.delivered, 2)
assert.equal(attachments.length, attachBeforeResample + 2)

const evList = await dynHost.call(agentA, 'evidence_list', {})
assert.ok(evList.total >= 2)
const evIds = evList.rows
  .split('\n')
  .map((line) => line.split(' | ')[0].trim())
  .filter(Boolean)
  .slice(0, 2)
assert.equal(evIds.length, 2)

const obsRec = await dynHost.call(agentA, 'observation_record', {
  action: 'create',
  kind: 'direct',
  content: 'Patterned square shifts right across sampled frames while background shifts slowly.',
  evidence_ids: evIds,
  claim_scope: 'visual',
  reason: 'Verified from native PNG originals.',
})
assert.ok(obsRec.revision_id)
const claimRes = await dynHost.call(agentA, 'claim_verify', {
  revision_id: obsRec.revision_id,
})
assert.equal(claimRes.source_integrity, 'verified')
assert.equal(claimRes.semantic_support, 'requires_independent_review')
const covRes = await dynHost.call(agentA, 'observation_coverage', {})
assert.ok(covRes.watched >= 2)

// 3. Verify static fallback when dynamic registration is unavailable + cache reuse + independent dimension disable
const staticHost = createScopedHost()
applyIc01(staticHost.ctx, {
  cacheDir: join(out, 'dyn-cache'),
  pythonPath,
  processLocks: false,
  disclosureMode: 'dynamic',
  supportsDynamicRegistration: false,
  amrJournal: false,
})
const staticAgent = staticHost.makeAgent('static-fallback')
assert.equal(staticHost.visible(staticAgent).size, 42, 'Static fallback must register all 42 IC-01 tools upfront')
const reopened = await staticHost.call(staticAgent, 'video_open', { path: videoPath, analysis: 'full' })
assert.equal(reopened.reused_index, true, 'Reopening same video with same params must reuse cache')
const [conc1, conc2] = await Promise.all([
  staticHost.call(staticAgent, 'amr_refine', { node_id: 'source', mode: 'time', reason: 'Concurrent dedupe & memory fallback check 1' }),
  staticHost.call(staticAgent, 'amr_refine', { node_id: 'source', mode: 'time', reason: 'Concurrent dedupe & memory fallback check 2' }),
])
assert.equal(conc1.summary.journal_mode, 'memory_fallback')
assert.deepEqual(conc1.summary.children.map((c) => c.id), conc2.summary.children.map((c) => c.id))

// Independent dimension disable check (D1 disabled)
const noD1Host = createScopedHost()
applyIc01(noD1Host.ctx, {
  cacheDir: join(out, 'dyn-cache'),
  pythonPath,
  processLocks: false,
  disclosureMode: 'static',
  disabledDimensions: ['D1'],
})
const noD1Agent = noD1Host.makeAgent('no-d1')
const openedNoD1 = await noD1Host.call(noD1Agent, 'video_open', { path: videoPath, analysis: 'full' })
assert.equal(openedNoD1.reused_index, false, 'Different disabled dimensions must not reuse the original cache')
assert.ok(!openedNoD1.nominations_by_dimension.includes('D1:'))

// 4. Verify mcp_stdio.js JSON-RPC initialize + tools/list + requirement_query over stdin/stdout!
const mcpCfgPath = join(out, 'mcp_config.json')
await writeFile(
  mcpCfgPath,
  JSON.stringify({
    cacheDir: join(out, 'mcp-cache'),
    pythonPath,
    processLocks: false,
  }),
)
const mcpInput = [
  JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
  JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
  JSON.stringify({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: {
      name: 'requirement_query',
      arguments: {
        questions: [{ terms: ['D2', 'R3'], operator: 'any', answer: 'yes' }],
        mode: 'progressive',
      },
    },
  }),
].join('\n') + '\n'
const mcpProc = spawnSync('node', [join(HERE, 'mcp_stdio.js'), mcpCfgPath, out], {
  input: mcpInput,
  encoding: 'utf8',
})
assert.equal(mcpProc.status, 0, mcpProc.stderr)
const mcpResponses = mcpProc.stdout.trim().split('\n').map((l) => JSON.parse(l))
assert.equal(mcpResponses[0].result.serverInfo.version, '0.7.0-ic01')
assert.equal(mcpResponses[1].result.tools.length, 42)
assert.deepEqual(mcpResponses[1].result.tools.map(tool => tool.name).sort(),
  [...staticHost.visible(staticAgent).keys()].sort(), 'MCP and static fallback must expose the same tools')
const mcpReqData = JSON.parse(mcpResponses[2].result.content[0].text)
assert.equal(mcpReqData.mode, 'progressive')
assert.ok(mcpReqData.compatible.length >= 2)

const summary = {
  passed: true,
  video_sha256: videoSha,
  time_base: opened.time_base,
  dynamic_initial_tools: IC01_CORE_AUTONOMOUS_TOOLS.size,
  static_fallback_tools: staticHost.visible(staticAgent).size,
  mcp_tools: mcpResponses[1].result.tools.length,
  local_relation_routes: routesLocal.items.length,
  explicit_image_attachments: attachments.length,
  metadata_auto_attachments: 0,
  e2e_evidence_count: evList.total,
}
await writeFile(join(out, 'e2e-summary.json'), JSON.stringify(summary, null, 2))
console.log(JSON.stringify(summary, null, 2))
