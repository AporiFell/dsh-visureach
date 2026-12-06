import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { pathToFileURL } from 'node:url'

const [pluginArg, siteArg, pyArg, traceArg, outArg, modeArg] = process.argv.slice(2)
const pluginDir = resolve(pluginArg)
const sitePackages = !siteArg || siteArg === 'NONE' ? undefined : resolve(siteArg)
const pythonPath = resolve(pyArg)
const trace = JSON.parse(await readFile(resolve(traceArg), 'utf8'))
const outDir = resolve(outArg)
const replayMode = modeArg || 'C'

await mkdir(outDir, { recursive: true })
const cacheDir = join(outDir, 'cache')

const { apply } = await import(pathToFileURL(join(pluginDir, 'ic01_plugin.js')))
const tools = new Map()
let imageCount = 0
const pictureHashes = []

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
              const h = createHash('sha256').update(data).digest('hex')
              pictureHashes.push(h)
              return {
                attachmentId: 'sha256:' + h,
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
    pythonPath,
    ...(sitePackages ? { evidenweftPath: sitePackages, prediloomPath: sitePackages } : {}),
    frameLimit: 0,
    ic01: true,
    fullSourceIndex: true,
    demandScope: replayMode === 'B' ? 'capability' : 'scope',
    disclosureMode: 'static',
    experimentCondition: trace.condition || 'C',
  },
)

const exec = {
  agent: {
    id: `replay-${trace.run_id}`,
    session: { requestHeader: () => ({ config: { provider: 'test', model: 'explicit-native' } }) },
  },
}

const idMap = new Map()

function remapValue(v) {
  if (typeof v === 'string') return idMap.get(v) ?? v
  if (Array.isArray(v)) return v.map(remapValue)
  if (v && typeof v === 'object') {
    const out = {}
    for (const [k, val] of Object.entries(v)) out[k] = remapValue(val)
    return out
  }
  return v
}

function pairJsonIds(oldVal, newVal) {
  if (typeof oldVal === 'string' && typeof newVal === 'string') {
    if (/^(?:ev-|derived-|vo-|scope-|T\d+-|S\d+-|[0-9a-f]{8}-[0-9a-f]{4}-)/.test(oldVal)) {
      idMap.set(oldVal, newVal)
    }
    return
  }
  if (Array.isArray(oldVal) && Array.isArray(newVal)) {
    const n = Math.min(oldVal.length, newVal.length)
    for (let i = 0; i < n; i++) pairJsonIds(oldVal[i], newVal[i])
    return
  }
  if (oldVal && newVal && typeof oldVal === 'object' && typeof newVal === 'object') {
    for (const k of Object.keys(oldVal)) {
      if (k in newVal) pairJsonIds(oldVal[k], newVal[k])
    }
  }
}

function registerMappings(oldText, newResult) {
  const newText = typeof newResult === 'string' ? newResult : JSON.stringify(newResult)
  const extractMatches = (txt, re) => [...String(txt || '').matchAll(re)].map((m) => m[1])
  for (const re of [
    /\b(ev-[a-f0-9]+)\b/g,
    /\b(derived-[a-f0-9-]+)\b/g,
    /\b(vo-[a-f0-9]+)\b/g,
  ]) {
    const olds = [...new Set(extractMatches(oldText, re))]
    const news = [...new Set(extractMatches(newText, re))]
    if (olds.length === news.length) {
      for (let i = 0; i < olds.length; i++) idMap.set(olds[i], news[i])
    }
  }
  try {
    const oldObj = JSON.parse(oldText)
    const newObj = typeof newResult === 'object' ? newResult : JSON.parse(newText)
    pairJsonIds(oldObj, newObj)
  } catch {
    // Non-JSON text output (expected for delivery_request/source_resample)
  }
}

const files = async (root) => {
  const result = []
  for (const file of await readdir(root, { withFileTypes: true }).catch((e) => (e.code === 'ENOENT' ? [] : Promise.reject(e)))) {
    const p = join(root, file.name)
    if (file.isDirectory()) result.push(...(await files(p)))
    else result.push(p)
  }
  return result
}

const receipts = []
const tStart = performance.now()
for (let i = 0; i < trace.calls.length; i++) {
  const call = trace.calls[i]
  const rawArgs = typeof call.arguments === 'string' ? JSON.parse(call.arguments) : (call.arguments || {})
  const args = remapValue(rawArgs)
  const tool = tools.get(call.name)
  assert.ok(tool, `Missing tool during replay: ${call.name}`)
  const imgBefore = imageCount
  const t0 = performance.now()
  let value = null
  let isError = false
  let errText = null
  try {
    value = await tool.execute(args, exec)
    registerMappings(call.old_text, value)
  } catch (err) {
    isError = true
    errText = String(err?.message || err)
  }
  receipts.push({
    index: i,
    tool: call.name,
    ms: Number((performance.now() - t0).toFixed(2)),
    attachments: imageCount - imgBefore,
    is_error: isError,
    error_text: errText,
    old_had_error: Boolean(call.old_error),
    computation: value?.computation ?? value?.visual_computation ?? null,
    cache_hit: value?.computation_cache_hit ?? null,
    matched_count: value?.matched ?? value?.total ?? null,
  })
}
const totalMs = performance.now() - tStart
const cacheBytes = (await Promise.all((await files(cacheDir)).map((p) => stat(p)))).reduce((s, x) => s + x.size, 0)

await writeFile(
  join(outDir, 'replay_result.json'),
  JSON.stringify(
    {
      run_id: trace.run_id,
      task_id: trace.task_id,
      condition: trace.condition,
      replay_mode: replayMode,
      calls_replayed: receipts.length,
      total_ms: Number(totalMs.toFixed(2)),
      cache_bytes: cacheBytes,
      images_delivered: imageCount,
      picture_hashes: pictureHashes,
      receipts,
    },
    null,
    2,
  ) + '\n',
)
