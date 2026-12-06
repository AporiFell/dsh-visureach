import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { pathToFileURL } from 'node:url'

const rawArgs = process.argv.slice(2)
const [plugin, evidenweftRaw, prediloomRaw, pythonPath, video, mode, out, metaRaw] = rawArgs
const resolveOpt = (v) => (!v || v === 'NONE' || v === 'null' ? undefined : resolve(v))
const pluginDir = resolve(plugin)
const evidenweftPath = resolveOpt(evidenweftRaw)
const prediloomPath = resolveOpt(prediloomRaw)
const pyPath = resolve(pythonPath)
const videoPath = resolve(video)
const outDir = resolve(out)
const meta = metaRaw ? JSON.parse(metaRaw) : {}

assert(['A', 'B', 'C'].includes(mode))
await mkdir(outDir, { recursive: true })

const { apply } = await import(pathToFileURL(join(pluginDir, 'ic01_plugin.js')))
const tools = new Map()
let imageCount = 0
const pictureHashes = []
const cacheDir = join(outDir, 'cache')

apply(
  {
    effect: (fn) => fn(),
    tools: { register: (t) => tools.set(t.name, t) },
    get: (name) =>
      name === 'llm'
        ? { resolveModelInfo: async () => ({ inputModalities: ['image'] }) }
        : {
            saveImage: async ({ data, mediaType }) => {
              imageCount++
              const attachmentId = createHash('sha256').update(data).digest('hex')
              pictureHashes.push(attachmentId)
              return {
                attachmentId: 'sha256:' + attachmentId,
                mediaType,
                width: data.readUInt32BE(16),
                height: data.readUInt32BE(20),
                bytes: data.length,
              }
            },
          },
  },
  {
    cacheDir,
    pythonPath: pyPath,
    ...(evidenweftPath ? { evidenweftPath } : {}),
    ...(prediloomPath ? { prediloomPath } : {}),
    demandScope: mode === 'B' ? 'capability' : 'scope',
  },
)

const exec = {
  agent: {
    id: 'cr08-bm01',
    session: { requestHeader: () => ({ config: { provider: 'test', model: 'explicit-native' } }) },
  },
}

const sessionsLog = process.env.CR08_PROCESS_LOG
const readProcessEvents = async () => {
  if (!sessionsLog) return []
  const txt = await readFile(sessionsLog, 'utf8').catch(() => '')
  if (!txt) return []
  return txt
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line))
}

const receipts = []
const outputs = {}
let totalStart

async function call(label, tool, args = {}, opts = {}) {
  const evBefore = (await readProcessEvents()).length
  const before = performance.now()
  const images = imageCount
  const result = await tools.get(tool).execute(args, opts.signal ? { ...exec, signal: opts.signal } : exec)
  const millis = performance.now() - before
  const increment = imageCount - images
  if (!opts.images) assert.equal(increment, 0, `Unexpected images from ${tool} (${label})`)
  const evAfter = await readProcessEvents()
  const spawned = evAfter.slice(evBefore).filter((e) => e.event === 'exit')
  receipts.push({
    label,
    tool,
    ms: Number(millis.toFixed(2)),
    cumulative_ms: Number((performance.now() - totalStart).toFixed(2)),
    attachments: increment,
    response_bytes: Buffer.byteLength(JSON.stringify(result)),
    media_processes: spawned.length,
    media_process_kinds: spawned.reduce((acc, row) => {
      acc[row.kind] = (acc[row.kind] || 0) + 1
      return acc
    }, {}),
    computation: result.computation ?? result.visual_computation ?? null,
    cache_hit: result.computation_cache_hit ?? null,
  })
  outputs[label] = result
  return result
}

const files = async (root) => {
  const result = []
  for (const file of await readdir(root, { withFileTypes: true }).catch((err) => (err.code === 'ENOENT' ? [] : Promise.reject(err)))) {
    const p = join(root, file.name)
    if (file.isDirectory()) result.push(...(await files(p)))
    else result.push(p)
  }
  return result
}

const decoder = process.env.CR08_REAL_FFPROBE ?? 'ffprobe'
const clock = JSON.parse(
  execFileSync(decoder, ['-v', 'error', '-select_streams', 'v:0', '-show_frames', '-show_entries', 'frame=pts,pts_time', '-of', 'json', videoPath]),
).frames
const pt = (i) => Number(clock[i].pts)
const at = (i) => Number(clock[i].pts_time)
const bounds = (i, j) => [pt(i), pt(j)]
const interval = (i, j) => ({ start: at(i), end: at(j) })

const r1 = meta.range1 ?? [6, 15]
const r2 = meta.range2 ?? [12, 20]
const ovAmr = meta.overlapAmr ?? [9, 14]
const refineIdx = meta.refineIdx ?? 11
const figIdx = meta.figureIdx ?? 10
const evoIdx = meta.evoRange ?? [16, 37]
const firstOrigIdx = meta.firstOriginalIdx ?? [3, 39]
const roi = meta.roi ?? [4, 4, 230, 150]

const range1 = interval(r1[0], r1[1])
const range2 = interval(r2[0], r2[1])
const routeArgs = { channel: 'local_relation', page_size: 20, ...range1 }
const countFiles = async (re) => (await files(cacheDir)).filter((f) => re.test(f)).length

totalStart = performance.now()
const opened = await call('open', 'video_open', { path: videoPath, ...(mode === 'A' ? { analysis: 'full' } : {}) })
const openMs = performance.now() - totalStart
assert.equal(opened.source_frames, clock.length)
if (mode !== 'A') {
  assert.equal(opened.visual_computation, 'uncomputed')
  assert.equal(await countFiles(/(?:\.png|\.raw|routes\.json|complete\.json)$/), 0)
}

await call('time_clock', 'catalog_search', { mode: 'earliest', ...range1 })
await call('purpose', 'observation_goal', { goal: 'Verify what changed and locate stable original references.' })
await call('first_original', 'delivery_request', { pts: [pt(firstOrigIdx[0]), pt(firstOrigIdx[1])], reason: 'Verify two exact native observations.' }, { images: true })
const firstOriginalCumulativeMs = performance.now() - totalStart
assert.equal(imageCount, 2)
await call('coverage', 'observation_coverage', { zoom: 'summary' })

if (mode !== 'A') {
  const lookup = await call('pl_theoretical', 'requirement_query', {
    questions: [{ terms: ['D2'], answer: 'yes' }],
    weights_for: ['D2'],
    weight_carrier: 'D2',
    weight_bounds_pts: bounds(r1[0], r1[1]),
  })
  assert.equal(lookup.inventory_statistics.weight_status, 'uncomputed')
  assert.equal(await countFiles(/(?:\.raw|routes\.json|complete\.json)$/), 0)
}

await call('D2_first', 'catalog_search', { dimension: 'D2', mode: 'earliest', ...range1 })
await call('D2_overlap', 'catalog_search', { dimension: 'D2', mode: 'earliest', ...range2 })
await call('R3', 'evidence_routes', { ...routeArgs, relation_channel: 'R3' })
const r4 = await call('R4', 'evidence_routes', { ...routeArgs, relation_channel: 'R4' })
if (mode === 'C') assert.ok(r4.computation.relations.computation.tracks_reused > 0, 'Mode C must reuse R3 tracks for R4')
if (mode === 'B') assert.equal(r4.computation.relations.computation.tracks_reused ?? 0, 0, 'Mode B computes capability-wide R4 independently')

await call('spatial', 'evidence_routes', { channel: 'local_measurement', ...range1 })
await call('figure', 'relation_figure2', { pts: pt(figIdx) })
const amr1 = await call('amr_scope', 'amr_scope', { bounds_pts: bounds(r1[0], r1[1]), execute_measurement: true })
await call('amr_scope_overlap', 'amr_scope', { bounds_pts: bounds(ovAmr[0], ovAmr[1]), execute_measurement: true })
if (amr1.amr?.amr_node_id && tools.has('amr_refine')) {
  await call('amr_refine', 'amr_refine', {
    node_id: amr1.amr.amr_node_id,
    mode: 'time',
    pts: [pt(refineIdx)],
    reason: 'Multi-round AMR refinement parity check.',
  })
}
await call('evolution', 'evidence_routes', { channel: 'relation_evolution', ...interval(evoIdx[0], evoIdx[1]) })

const a = await call('resample_A', 'context_resample', {
  mode: 'A',
  source_dimension: 'D6',
  target_dimension: 'D2',
  bounds_pts: bounds(r1[0], r1[1]),
})
const b = await call('resample_B', 'context_resample', {
  mode: 'B',
  target_dimension: 'D2',
  previous_result_ref: a.result_ref,
})
await call('resample_C', 'context_resample', {
  mode: 'C',
  target_dimension: 'D3',
  previous_result_ref: b.result_ref,
})
await call('resample_D', 'context_resample', {
  mode: 'D',
  target_dimension: 'D3',
  bounds_pts: bounds(r1[0], r1[1]),
  roi,
})
await call('reference', 'reference_sample', { dimension: 'D2', bounds_pts: bounds(r1[0], r1[1]) })

const measured = await call('pl_measure', 'requirement_query', {
  questions: [{ terms: ['D2'], answer: 'yes' }],
  weights_for: ['D2'],
  weight_carrier: 'D2',
  weight_bounds_pts: bounds(r1[0], r1[1]),
  measure_weights: true,
})
assert.ok(measured.dynamic_attribute_matrix)
if (mode !== 'A') {
  const option = measured.compatible.find((o) => o.capability_id === 'context_resample') ?? measured.compatible[0]
  await call('pl_expand', 'requirement_expand', { handle: option.details, include_evidence: true })
  const readback = await call('pl_cached', 'requirement_query', {
    questions: [{ terms: ['D2'], answer: 'yes' }],
    weights_for: ['D2'],
    weight_carrier: 'D2',
    weight_bounds_pts: bounds(r1[0], r1[1]),
  })
  assert.deepEqual(readback.dynamic_attribute_matrix, measured.dynamic_attribute_matrix)
}

await call('global_dimension', 'evidence_views', { view: 'dimension', dimension: 'D2' })
await call('local_again', 'catalog_search', { dimension: 'D2', mode: 'earliest', ...range1 })

if (mode !== 'A') {
  const abort = new AbortController()
  const before = await countFiles(/complete\.json$/)
  const interrupted = { channel: 'local_relation', relation_channel: 'R0', ...range2 }
  const timer = setTimeout(() => abort.abort(), 120)
  try {
    await assert.rejects(call('aborted', 'evidence_routes', interrupted, { signal: abort.signal }), /cancelled|aborted/i)
  } finally {
    clearTimeout(timer)
  }
  assert.equal(await countFiles(/complete\.json$/), before)
  const resumed = await call('resumed', 'evidence_routes', interrupted)
  assert.equal(resumed.computation_cache_hit, false)
  const repeated = await call('resumed_cached', 'evidence_routes', interrupted)
  assert.equal(repeated.computation_cache_hit, true)
}

const preFullMs = performance.now() - totalStart
const fullStart = performance.now()
await call('explicit_full', 'video_open', { path: videoPath, analysis: 'full' })
const explicitFullMs = performance.now() - fullStart
const totalMs = performance.now() - totalStart

const bytes = (await Promise.all((await files(cacheDir)).map((p) => stat(p)))).reduce((sum, s) => sum + s.size, 0)
await writeFile(
  join(outDir, 'sequence.json'),
  JSON.stringify(
    {
      mode,
      video: videoPath,
      video_sha: opened.video_sha256,
      source_frames: clock.length,
      clock: clock.map(({ pts, pts_time }) => [Number(pts), Number(pts_time)]),
      open_ms: Number(openMs.toFixed(2)),
      first_original_cumulative_ms: Number(firstOriginalCumulativeMs.toFixed(2)),
      pre_full_cumulative_ms: Number(preFullMs.toFixed(2)),
      explicit_full_ms: Number(explicitFullMs.toFixed(2)),
      total_ms: Number(totalMs.toFixed(2)),
      cache_bytes: bytes,
      pictureHashes,
      receipts,
    },
    null,
    2,
  ) + '\n',
)
await writeFile(join(outDir, 'outputs.json'), JSON.stringify(outputs) + '\n')
