/**
 * Video observation tools for DeepSeek Harness.
 *
 * Four tools let an image-capable Agent work over one local video:
 *   video_open        index a video (cached by content hash) and bind a handle
 *   catalog_search    query nominated keyframes and change hints, never images
 *   delivery_request  deliver exact source frames as native-resolution PNGs
 *   source_resample   re-decode the original video over a chosen interval
 *
 * Images travel as attachment references rendered into the tool result, so the
 * model receives the real PNG rather than a text placeholder. The plugin imports
 * no Harness package: it only uses services available on the context.
 */
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { appendFile, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { createReadStream, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ptsRange, resolveDemand } from './demand.js'
import { installExtensions } from './integration.js'
import { ic01ScopeId, installIc01Tools, runBridge } from './ic01_tools.js'
import { createAmrRuntime } from './amr_runtime.js'
import { apply as applyIc01 } from './ic01_plugin.js'
import { journal } from './journal.js'
import { processLocksAvailable, withProcessLock } from './process_lock.js'
import { OVERVIEW, registerGuided } from './guide.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const INDEXER = join(HERE, 'python', 'index_video.py')
const EVIDENCE_WORKER = join(HERE, 'python', 'evidence.py')
const EXCLUDED_SHA256 = '7f74580c0426420011267f3ad0c68bfa8a53c91b2ae74fa168912a72d4a201cf'
const CACHE_VERSION = 'observer-index-v5'
const indexing = new Map()
const archiveQueue = new Map()

export const name = 'video-observer'
export const inject = ['tools']

/** Per-Session video bindings, keyed by the owning Agent id. */
const activeBindings = new WeakMap()

/**
 * Append-only delivery ledger. Every catalogue query, frame read and resample
 * is recorded per session so "requested" stays distinguishable from "delivered",
 * and a failure or an interrupted run leaves a recoverable prefix behind.
 */
function ledger(cache, agentId) {
  const folder = join(cache, 'sessions')
  const file = join(folder, `${String(agentId ?? 'unbound').replace(/[^\w.-]/g, '_')}.jsonl`)
  let writing = Promise.resolve()
  async function readLive() {
    try { return await readFile(file, 'utf8') } catch (error) {
      if (error.code !== 'ENOENT') throw error
      const snapshotIndex = join(cache, 'archive', 'index.json')
      if (!existsSync(snapshotIndex)) return ''
      const snapshots = (await readJson(snapshotIndex)).entries?.[`${String(agentId).replace(/[^\w.-]/g, '_')}.jsonl`]?.snapshots ?? []
      for (const snapshot of [...snapshots].reverse()) {
        let bytes
        try { bytes = await readFile(snapshot.path) } catch (e) { if (e.code === 'ENOENT') continue; throw e }
        if (createHash('sha256').update(bytes).digest('hex') !== snapshot.hash) continue
        await mkdir(folder, { recursive: true })
        try { await writeFile(file, bytes, { flag: 'wx' }) } catch (e) { if (e.code !== 'EEXIST') throw e }
        return await readFile(file, 'utf8')
      }
      if (snapshots.length) throw new Error('Session ledger and verified archive copies are unavailable.')
      return ''
    }
  }
  return {
    file,
    async append(record) {
      writing = writing.catch(() => undefined).then(async () => {
        await readLive() // Restore the last verified archive before starting a new ledger.
        await mkdir(folder, { recursive: true })
        await appendFile(file, `\n${JSON.stringify(record)}\n`, 'utf8')
      })
      return writing
    },
    async read() {
      const parsed = []
      for (const [i, line] of (await readLive()).split('\n').entries()) {
        if (line.trim().length === 0) continue
        try { parsed.push(JSON.parse(line)) } catch {
          parsed.push({ event: 'ledger_unreadable_line', line: i + 1 })
        }
      }
      return parsed
    },
  }
}

/**
 * Snapshot every ledger file that has never been archived before.
 *
 * The ledger is append-only; this archive exists so an accidental delete of the
 * live directory can never destroy an experiment's evidence again. Files are
 * deduplicated by content hash, so repeated passes are cheap and idempotent.
 */
async function archiveLedgers(cache, reason) {
  const preceding = archiveQueue.get(cache) ?? Promise.resolve()
  const running = preceding.catch(() => undefined).then(() => archiveLedgersNow(cache, reason))
  archiveQueue.set(cache, running)
  try { return await running } finally { if (archiveQueue.get(cache) === running) archiveQueue.delete(cache) }
}

async function archiveLedgersNow(cache, reason) {
  const sessions = join(cache, 'sessions')
  const archiveRoot = join(cache, 'archive')
  const indexFile = join(archiveRoot, 'index.json')
  let names
  try {
    names = (await readdir(sessions)).filter((name) => name.endsWith('.jsonl'))
  } catch {
    return { archived: 0, skipped: 0, error: 'no sessions directory' }
  }
  if (names.length === 0) return { archived: 0, skipped: 0 }

  let index = { entries: {} }
  try {
    index = JSON.parse(await readFile(indexFile, 'utf8'))
  } catch {
    index = { entries: {} }
  }
  index.entries ??= {}

  const stamp = new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID().slice(0, 8)
  let archived = 0
  let skipped = 0
  for (const name of names) {
    const source = join(sessions, name)
    let bytes
    try {
      bytes = await readFile(source)
    } catch {
      continue
    }
    const hash = createHash('sha256').update(bytes).digest('hex')
    const prior = index.entries[name]
    if (prior !== undefined) {
      // Same content already archived, or only an append happened. Archive the
      // newer content too rather than overwriting the older snapshot.
      if (prior.hashes?.includes(hash)) {
        skipped += 1
        continue
      }
    }
    const targetDir = join(archiveRoot, stamp)
    await mkdir(targetDir, { recursive: true })
    const target = join(targetDir, name)
    await writeFile(target, bytes)
    const record = prior ?? { name, hashes: [], snapshots: [] }
    record.hashes = [...new Set([...(record.hashes ?? []), hash])]
    record.snapshots = [...(record.snapshots ?? []), { at: stamp, path: target, hash, bytes: bytes.length }]
    index.entries[name] = record
    archived += 1
  }
  await mkdir(archiveRoot, { recursive: true })
  const temporary = `${indexFile}.${randomUUID()}.tmp`
  await writeFile(temporary, JSON.stringify({ ...index, reason, updatedAt: new Date().toISOString() }, null, 1), 'utf8')
  await rename(temporary, indexFile)
  return { archived, skipped, reason }
}

/**
 * Collect the evidence ids this session actually holds for one video.
 *
 * Evidence ids are written only by delivery_request and source_resample, as a
 * side effect of attaching an image. Nothing here can create one, so an id that
 * appears in this list is a frame that was really delivered.
 */
function listEvidence(records, videoSha) {
  const seen = new Map()
  for (const record of records) {
    if (record.event !== 'delivery_request' && record.event !== 'source_resample') continue
    if (record.video_sha256 !== videoSha) continue
    for (const frame of record.frames ?? []) {
      const id = frame.evidence_id
      if (id === undefined) continue
      const prior = seen.get(id)
      if (prior !== undefined) {
        prior.receipts += 1
        continue
      }
      seen.set(id, {
        evidence_id: id,
        seconds: frame.seconds,
        pts: frame.pts,
        source_frame: frame.source_frame,
        time_base: frame.time_base,
        png_sha256: frame.png_sha256,
        attachment_sha256: frame.attachment_sha256,
        via: record.event,
        task_id: record.task_id,
        at: record.at,
        reason: record.reason,
        in_catalog: frame.in_catalog ?? true,
        receipts: 1,
      })
    }
  }
  return [...seen.values()].sort((a, b) => a.seconds - b.seconds)
}

function nearestPtsMatches(timeline, targetPts) {
  let left = null
  let right = null
  for (const entry of timeline) {
    if (entry.pts <= targetPts) left = entry
    if (entry.pts >= targetPts && right === null) {
      right = entry
      break
    }
  }
  const dLeft = left ? Math.abs(targetPts - left.pts) : Infinity
  const dRight = right ? Math.abs(right.pts - targetPts) : Infinity
  const minDist = Math.min(dLeft, dRight)
  const equidistantTie = Boolean(left && right && left.pts !== right.pts && dLeft === dRight)
  const fmt = (entry) => ({
    pts: entry.pts,
    seconds: entry.seconds,
    source_frame: entry.index,
    delta_ticks: entry.pts - targetPts,
  })
  const candidates = []
  if (left && dLeft === minDist) candidates.push(fmt(left))
  if (right && dRight === minDist && right.pts !== left?.pts) candidates.push(fmt(right))
  const bilateral = [left, right && right.pts !== left?.pts ? right : null].filter(Boolean).map(fmt)
  return { minDist, equidistantTie, left: left ? fmt(left) : null, right: right ? fmt(right) : null, candidates, bilateral }
}

async function readComputedScope(binding) {
  const allDims = ['D1', 'D2', 'D3', 'D4', 'D5', 'D6']
  const allRels = [...(binding.manifest.enabled_relations ?? [])]
  let root = dirname(binding.manifest.catalog_path)
  if (!existsSync(join(root, 'requests')) && existsSync(join(dirname(dirname(root)), 'requests'))) {
    root = dirname(dirname(root))
  }
  const reqRoot = join(root, 'requests')
  const compDims = new Set()
  const fullFrameDims = new Set()
  const compRels = new Set()
  const roiScopes = []
  let reqCount = 0
  if (existsSync(reqRoot)) {
    const entries = await readdir(reqRoot, { withFileTypes: true }).catch(() => [])
    for (const ent of entries) {
      if (!ent.isDirectory()) continue
      const compFile = join(reqRoot, ent.name, 'complete.json')
      if (!existsSync(compFile)) continue
      try {
        const pkt = JSON.parse(await readFile(compFile, 'utf8'))
        reqCount += 1
        const catCov = pkt?.catalogue?.coverage
        if (catCov) {
          for (const d of catCov.capabilities ?? []) compDims.add(d)
          if (catCov.ranking_scope === 'roi_local' && catCov.roi_native_xywh) {
            roiScopes.push({
              dimensions: catCov.capabilities ?? [],
              roi_native_xywh: catCov.roi_native_xywh,
              actual_computed_region_native_xywh: catCov.actual_computed_region_native_xywh ?? null,
              ranking_scope: catCov.ranking_scope,
            })
            for (const d of catCov.capabilities ?? []) {
              if (['D4', 'D5', 'D6'].includes(d)) fullFrameDims.add(d)
            }
          } else {
            for (const d of catCov.capabilities ?? []) fullFrameDims.add(d)
          }
        }
        for (const r of pkt?.relations?.coverage?.capabilities ?? []) compRels.add(r)
      } catch {
        // Ignore unreadable incomplete receipts
      }
    }
  }
  return {
    analysis_status: binding.manifest.analysis_status ?? 'unknown',
    request_receipt_count: reqCount,
    computed_dimensions: [...compDims].sort(),
    full_frame_computed_dimensions: [...fullFrameDims].sort(),
    roi_scoped_computations: roiScopes,
    uncomputed_dimensions: allDims.filter((d) => !compDims.has(d)),
    computed_relations: [...compRels].sort(),
    uncomputed_relations: allRels.filter((r) => !compRels.has(r)),
  }
}

function cacheRoot(config) {
  if (config?.cacheDir) return resolve(config.cacheDir)
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  return join(home, 'video-observer-offline-060')
}

function resolvePython(config) {
  if (config?.pythonPath) return config.pythonPath
  if (process.env.DSH_PYTHON) return process.env.DSH_PYTHON
  for (const candidate of [
    join(
      process.env.DSH_HOME ?? join(homedir(), '.dsh'),
      'dsh-runtimes',
      'dsh-primary-runtime',
      'dependencies',
      'python',
      'python.exe',
    ),
  ]) {
    if (existsSync(candidate)) return candidate
  }
  return 'python'
}

function run(command, argv, signal, cwd, ffmpegPath = '') {
  return new Promise((resolvePromise, reject) => {
    if (signal?.aborted) return reject(new Error('cancelled'))
    const child = spawn(command, argv, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1',
        ...(ffmpegPath ? { PATH: `${dirname(ffmpegPath)}${delimiter}${process.env.PATH ?? ''}` } : {}) },
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    const onAbort = () => child.kill()
    signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (chunk) => { stdout += chunk })
    child.stderr?.on('data', (chunk) => { stderr += chunk })
    child.stdout?.on('error', () => {})
    child.stderr?.on('error', () => {})
    child.on('error', (error) => {
      signal?.removeEventListener('abort', onAbort)
      reject(error)
    })
    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort)
      if (signal?.aborted) {
        reject(new Error('cancelled'))
        return
      }
      if (code !== 0) {
        reject(new Error(`${command} exited ${code}: ${(stderr || stdout).slice(-1500)}`))
        return
      }
      resolvePromise({ stdout, stderr })
    })
  })
}

const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'))

async function sha256File(path) {
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(path)) hash.update(bytes)
  return hash.digest('hex')
}

async function assertSource(binding) {
  if (await sha256File(binding.manifest.video_path) !== binding.manifest.video_sha256) {
    throw new Error('Source bytes changed. Reopen the video to create a new source binding.')
  }
}

async function metadataVersion(binding) {
  const origin = binding.manifest.video_sha256
  try {
    if (await sha256File(binding.manifest.video_path) === origin) return { status: 'current_source', catalogue_source_sha256: origin }
    return { status: 'stale_source_changed', catalogue_source_sha256: origin, recovery: 'Call video_open again before using this catalogue as current evidence.' }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return { status: 'stale_source_unavailable', catalogue_source_sha256: origin, recovery: 'Restore the original or open another source.' }
  }
}

/** Resolve one video handle for the calling Agent, or explain why it is absent. */
function bindingFor(exec) {
  const binding = activeBindings.get(exec.agent?.session)
  if (binding === undefined) {
    throw new Error(
      'No video is open in this session. Call video_open with the path to a local video first.',
    )
  }
  return binding
}

function selection(binding, start, end) {
  const lo = start === undefined || start === null ? binding.manifest.start : Number(start)
  const hi = end === undefined || end === null ? binding.manifest.end : Number(end)
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo > hi) {
    throw new Error('start and end must be finite source seconds with start <= end')
  }
  const clampedLo = Math.max(binding.manifest.start, lo)
  const clampedHi = Math.min(binding.manifest.end, hi)
  return { lo: clampedLo, hi: clampedHi, clamped: clampedLo !== lo || clampedHi !== hi }
}

const seconds = (value) => Number(Number(value).toFixed(3))

function frameItem(binding, row) {
  const index = binding.catalogByFrame.get(row.frame_id)
  return {
    frame_id: row.frame_id,
    source_frame: row.source_frame,
    pts: row.pts,
    seconds: seconds(row.seconds),
    in_catalog: row.in_catalog,
    dimensions: index === undefined ? [] : index.dimensions,
    roles: index === undefined ? [] : index.roles,
  }
}

/** Compact per-frame view: dimensions and roles only, no raw analysis text. */
function catalogIndex(catalog) {
  const byFrame = new Map()
  for (const row of catalog.frames) {
    const dimensions = new Set()
    const roles = new Set()
    for (const observation of row.observations ?? []) {
      dimensions.add(observation.dimension_id)
      roles.add(observation.role)
    }
    byFrame.set(row.frame_id, {
      dimensions: [...dimensions].sort(),
      roles: [...roles].sort().slice(0, 5),
    })
  }
  return byFrame
}

async function indexVideo(config, videoPath, signal, analysisMode) {
  const absolute = resolve(videoPath)
  const info = await stat(absolute).catch(() => undefined)
  if (info === undefined || !info.isFile()) throw new Error(`not a regular file: ${absolute}`)

  const digest = await sha256File(absolute)
  if (digest === EXCLUDED_SHA256) throw new Error('This withdrawn source is unavailable.')
  if (config.studyBundle) {
    const { directory, bindingSha, recipes } = config.studyBundle
    const binding = await readFile(join(directory, 'binding.json'))
    const bytesHash = value => createHash('sha256').update(value).digest('hex')
    if (bytesHash(binding) !== bindingSha) throw new Error('Research bundle binding changed.')
    const proof = JSON.parse(binding)
    if (proof.version !== 1 || proof.source_sha256 !== digest) throw new Error('Research bundle belongs to another source.')
    if (!recipes?.includes(proof.research_binding_sha256)) throw new Error('Research algorithm revision does not match this profile.')
    const load = async name => {
      const bytes = await readFile(join(directory, name))
      if (proof.files[name] !== bytesHash(bytes)) throw new Error('Research bundle file changed: ' + name)
      return JSON.parse(bytes)
    }
    const [manifest, catalog, wave, evidence] = await Promise.all(
      ['manifest.json','catalog.json','wave.json','routes.json'].map(load))
    if (manifest.video_sha256 !== digest || catalog.source.sha256 !== digest || evidence.source_sha256 !== digest
        || evidence.time_base !== manifest.time_base || manifest.sampled_frame_count !== manifest.source_frame_count
        || manifest.pool.length !== manifest.source_frame_count) {
      throw new Error('Research bundle source clock and evidence disagree.')
    }
    const counts = {}
    for (const row of catalog.frames) for (const item of row.nominations) {
      counts[item.dimension_id] = (counts[item.dimension_id] ?? 0) + 1
    }
    return { manifest: {...manifest, video_path:absolute, catalog_path:join(directory,'catalog.json'),
      wave_path:join(directory,'wave.json'), analysis_path:join(directory,'checkpoints'),
      native_cache_dir:join(cacheRoot(config),'research-native',digest), nomination_counts:counts,
    }, catalog, wave, evidence, reused:true }
  }
  const root = cacheRoot(config)
  // The cache key covers the sampling parameters, not just the bytes: a
  // degraded index must never be silently served as if it were a full scan.
  const fps = Number(config?.sampleFps) > 0 ? Number(config.sampleFps) : 5
  const limit = Number(config?.frameLimit) > 0 ? Number(config.frameLimit) : 0
  const analysis = config.integration !== false && (config.researchNavigation !== false || (config.semanticSearch !== false && Boolean(config.semanticAssets)))
  const off = [...new Set(config.disabledDimensions ?? [])].sort()
  if (off.some((x) => !/^D[1-6]$/.test(x))) throw new Error('disabledDimensions must be drawn from D1 through D6')
  const isIc01Full = config.ic01 === true && config.fullSourceIndex !== false
  const demand = isIc01Full && analysisMode !== 'full' && config.demandDriven !== false
  const computeRelations = config.computeRelations !== false
  const enabledRelations = computeRelations ? [...new Set(config.enabledRelations ?? ['R0', 'R1', 'R3', 'R4', 'E', 'spatial'])].sort() : []
  const identity = isIc01Full ? await runBridge(
    (argv, s) => run(resolvePython(config), argv, s, HERE, config.ffmpegPath),
    config, 'runtime_identity', {decoder: config.ffmpegPath || 'PATH'}, signal,
  ) : null
  const runtimeKey = identity ? createHash('sha256').update(JSON.stringify([identity.runtime_key, fps, analysis, off, enabledRelations,
    config.experimentCondition === 'A' ? 'time' : 'evidence'])).digest('hex') : null
  // Keep full source and runtime identities while avoiding Windows MAX_PATH
  // failures in nested native, request and feature-cache staging directories.
  // The complete identities are also checked against the manifest on load.
  const compactKey = isIc01Full
    ? createHash('sha256').update(JSON.stringify(['source-runtime-v2', digest, runtimeKey, demand])).digest('hex') : null
  const folder = isIc01Full
    ? join(root, CACHE_VERSION, `v2-${demand ? "source" : "ic01"}-${compactKey}`)
    : join(root, CACHE_VERSION, `${digest}-fps${fps}${limit > 0 ? `-cap${limit}` : ''}${analysis ? '-analysis' : ''}${off.length ? '-off' + off.join('') : ''}`)
  const manifestPath = join(folder, 'manifest.json')
  const load = async () => {
    const manifest = await readJson(manifestPath)
    if (manifest.video_sha256 !== digest) throw new Error('Index contains a different source hash.')
    if (identity && manifest.runtime_key !== runtimeKey) throw new Error('Index algorithm or configuration binding changed.')
    const routesFile = join(folder, 'routes.json')
    const evidence = existsSync(routesFile) ? await readJson(routesFile) : undefined
    return { manifest: { ...manifest, video_path: absolute }, catalog: await readJson(manifest.catalog_path),
      wave: await readJson(manifest.wave_path), ...(evidence ? { evidence } : {}) }
  }
  if (existsSync(manifestPath)) return { ...(await load()), reused: true }
  const current = indexing.get(folder)
  if (current) { await current; return { ...(await load()), reused: true } }
  const buildInStage = async () => {
    if (existsSync(manifestPath)) return true
    await mkdir(dirname(folder), { recursive: true })
    const stage = `${folder}-checkpoint`
    await mkdir(stage, { recursive: true })
    try {
      if (demand) {
        await runBridge(
          (argv, s) => run(resolvePython(config), argv, s, HERE, config.ffmpegPath),
          config, 'bind_source', { video: absolute, out: stage, expected_sha: digest,
            runtime_key: runtimeKey, disabled_dimensions: off, enabled_relations: enabledRelations }, signal,
        )
      } else if (isIc01Full) {
        await runBridge(
          (argv, s) => run(resolvePython(config), argv, s, HERE, config.ffmpegPath),
          config,
          'index_full',
          {
            video: absolute,
            out: stage,
            disabled_dimensions: off,
            fps_mode: 'all_real_pts',
            sample_fps: fps,
            keep_analysis: analysis,
            compute_relations: computeRelations,
            enabled_relations: enabledRelations,
            runtime_key: runtimeKey,
          },
          signal,
        )
      } else {
        const argv = ['-B', '-X', 'utf8', INDEXER, '--video', absolute, '--out', stage, '--fps', String(fps)]
        if (limit > 0) argv.push('--limit', String(limit))
        if (analysis) argv.push('--keep-analysis')
        if (off.length) argv.push('--disable-dimensions', ...off)
        await run(resolvePython(config), argv, signal, HERE, config.ffmpegPath)
      }
      const manifest = await readJson(join(stage, 'manifest.json'))
      if (manifest.video_sha256 !== digest || await sha256File(absolute) !== digest) throw new Error('Video changed while importing.')
      for (const field of ['catalog_path', 'wave_path', 'index_path', 'analysis_path']) {
        if (manifest[field]) manifest[field] = join(folder, manifest[field].split(/[\\/]/).at(-1))
      }
      await writeFile(join(stage, 'manifest.json'), JSON.stringify(manifest, null, 1), 'utf8')
      try { await rename(stage, folder) } catch (error) {
        if (!existsSync(manifestPath)) throw error
      }
      return false
    } catch (error) {
      // Keep immutable completed analysis windows and the source signature for a retry.
      throw error
    }
  }
  const build = config.processLocks === false || !processLocksAvailable ? buildInStage() : withProcessLock(root, `offline-index:${folder}`, buildInStage, signal)
  indexing.set(folder, build)
  let reused
  try { reused = await build } finally { if (indexing.get(folder) === build) indexing.delete(folder) }
  return { ...(await load()), reused }
}

/**
 * Before the first keyframe is delivered, ask for the viewing purpose in these
 * exact words. The same sentence leads the refusal, so the agent reads it as the
 * reason delivery is withheld rather than as decoration.
 */
/**
 * A purpose belongs to one observation task: session + video + task. Delivering
 * the first image of a task requires that task's purpose, so a new task asks
 * again even on the same video. Watch history belongs to session + video only,
 * so switching tasks never erases what was already seen.
 */
const PURPOSE_QUESTION = '请回答你观看视频的目的，这会影响后续的工具调用'

async function purposeFor(binding, taskId) {
  if (binding.goal != null
    && binding.taskId === taskId
    && String(binding.goal).trim().length > 0) return binding.goal
  const records = await binding.ledger.read()
  const match = [...records].reverse().find(
    (record) => record.event === 'goal'
      && record.video_sha256 === binding.manifest.video_sha256
      && record.task_id === taskId,
  )
  return match === undefined ? undefined : match.goal
}

async function requirePurpose(binding) {
  const goal = await purposeFor(binding, binding.taskId)
  if (goal !== undefined && String(goal).trim().length > 0) {
    binding.goal = goal
    return
  }
  throw new Error(
    `${PURPOSE_QUESTION}\n`
    + (binding.taskId == null
      ? 'No observation task is open for this video. Call observation_goal with the purpose to '
        + 'open one, then retry.'
      : `Task ${binding.taskId} has no recorded purpose yet. Call observation_goal with the `
        + 'purpose, then retry.')
    + ' The purpose decides which frames later calls should serve. Recording a new one opens a '
    + 'new task; frames already watched stay on record.',
  )
}

/**
 * Stable evidence identifier for one delivered frame.
 *
 * Deterministic in (session, video, exact pts, time base, PNG hash), so the same
 * frame re-cited later resolves to the same id without re-delivering it, while a
 * different session or a different video can never collide with it.
 */
function evidenceId(sessionId, binding, frame) {
  const payload = [
    String(sessionId ?? 'unbound'),
    binding.manifest.video_sha256,
    String(frame.pts),
    binding.manifest.time_base,
    String(frame.png_sha256),
  ].join('|')
  return `ev-${createHash('sha256').update(payload).digest('hex').slice(0, 12)}`
}

/**
 * Persist one PNG as a durable attachment and expose it as an image block.
 * Native pixels are exported on demand from the source video, then cached, so
 * the index never pays for frames nobody reads.
 */
async function attachPng(ctx, buffer, displayName) {
  const attachments = ctx.get('attachments')
  if (attachments === undefined) {
    throw new Error('no attachment service is mounted, so native frames cannot be delivered')
  }
  if (buffer.length < 33 || buffer.readUInt32BE(0) !== 0x89504e47) throw new Error('Expected native PNG data.')
  // Keep PNG pixel data and structural chunks only, so the attachment store has
  // no source metadata to normalize. Preserve both byte hashes in the ledger.
  const parts = [buffer.subarray(0, 8)]
  for (let offset = 8; offset < buffer.length;) {
    const stop = offset + 12 + buffer.readUInt32BE(offset)
    if (stop > buffer.length) throw new Error('Incomplete source PNG chunk.')
    const tag = buffer.toString('ascii', offset + 4, offset + 8)
    if (['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND'].includes(tag)) parts.push(buffer.subarray(offset, stop))
    offset = stop
  }
  const payload = Buffer.concat(parts)
  const expected = 'sha256:' + createHash('sha256').update(payload).digest('hex')
  const ref = await attachments.saveImage({ data: payload, mediaType: 'image/png', name: displayName })
  if (ref.attachmentId !== expected || ref.mediaType !== 'image/png' || ref.width !== buffer.readUInt32BE(16) || ref.height !== buffer.readUInt32BE(20)) {
    throw new Error('DSH changed the PNG encoding or dimensions; original pixel delivery was not certified.')
  }
  return ref
}

function ffprobeFor(config) {
  const path = config?.ffmpegPath
  return path ? join(dirname(path), process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe') : 'ffprobe'
}

/** Every source frame time, so a requested second maps to one exact frame. */
async function sourceTimeline(binding, config, signal) {
  if (binding.timeline !== undefined) return binding.timeline
  if (binding.manifest.analysis_status === 'uncomputed') {
    binding.timeline = binding.manifest.pool.map(row => ({index: row.source_frame, pts: row.pts, seconds: row.seconds}))
    return binding.timeline
  }
  // ffprobe sits beside ffmpeg; derive it from the configured ffmpeg path so the
  // plugin exposes one binary setting rather than two.
  const ffprobe = ffprobeFor(config)
  const { stdout } = await run(ffprobe, [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'frame=pts,pts_time', '-of', 'json',
    binding.manifest.video_path,
  ], signal, HERE)
  const parsed = JSON.parse(stdout)
  const entries = (parsed.frames ?? [])
    .map((frame, index) => ({
      index,
      pts: Number(frame.pts),
      seconds: Number(frame.pts_time),
    }))
  if (entries.length === 0 || entries.some((entry, i) => !Number.isSafeInteger(entry.pts) || !Number.isFinite(entry.seconds)
    || (i > 0 && entry.pts <= entries[i - 1].pts))) throw new Error('Source has missing or non-monotonic original PTS.')
  binding.timeline = entries
  return entries
}

/** Nearest real source frame to a requested second. */
function nearestFrame(timeline, target) {
  let best = timeline[0]
  let bestGap = Math.abs(best.seconds - target)
  for (const entry of timeline) {
    const gap = Math.abs(entry.seconds - target)
    if (gap < bestGap) {
      best = entry
      bestGap = gap
    }
  }
  return best
}

async function decodeFrame(binding, config, sourceFrame, target, signal) {
  const ffmpeg = config?.ffmpegPath || 'ffmpeg'
  // Select by frame index so the pixel comes from exactly the catalogued frame,
  // rather than from a time guess that may land on a neighbour.
  const filter = `select=eq(n\\,${sourceFrame}),format=rgb24`
  await run(ffmpeg, [
    '-v', 'error', '-xerror', '-noautorotate',
    '-i', binding.manifest.video_path,
    '-map', '0:v:0', '-vf', filter,
    '-fps_mode', 'passthrough', '-frames:v', '1', '-y', target,
  ], signal, HERE)
  if (!existsSync(target)) {
    throw new Error(`source frame ${sourceFrame} could not be decoded from the original video`)
  }
}

async function verifiedSeek(binding, config, indices, output, signal) {
  if (config.seekSource === false || binding.manifest.duration_seconds < 30) return false
  const timeline = await sourceTimeline(binding, config, signal)
  const rows = indices.map((i) => timeline[i])
  if (rows.some((r) => !r) || rows[0].seconds - binding.manifest.start < 30) return false
  const pts = rows.map((r) => r.pts)
  const select = pts.map((p) => `eq(pts\\,${p})`).join('+')
  const begins = Math.max(0, rows[0].seconds - binding.manifest.start - 3)
  try {
    const {stderr} = await run(config.ffmpegPath || 'ffmpeg', ['-hide_banner','-loglevel','info','-xerror','-ss',String(begins),'-copyts',
      '-noautorotate','-i',binding.manifest.video_path,'-map','0:v:0','-vf',`select=${select},showinfo,format=rgb24`,
      '-fps_mode','passthrough','-start_number','0','-frames:v',String(pts.length),'-y',output],signal,HERE)
    const received = [...stderr.matchAll(/\bpts:\s*(-?\d+)\s+pts_time:/g)].map((m)=>Number(m[1]))
    const base = /config in time_base: ([\d/]+)/.exec(stderr)?.[1]
    if (base !== binding.manifest.time_base || received.length !== pts.length || received.some((p,i)=>p!==pts[i])) return false
    await binding.ledger.append({event:'source_decode_window',video_sha256:binding.manifest.video_sha256,method:'verified_seek',pts,at:new Date().toISOString()})
    return true
  } catch (error) {
    signal?.throwIfAborted()
    return false
  }
}

/** Export one exact source frame at native resolution and cache the PNG. */
async function nativeFrame(binding, config, row, signal) {
  const folder = binding.manifest.native_cache_dir ?? join(dirname(binding.manifest.catalog_path), 'native')
  const target = join(folder, `frame_${row.source_frame}.png`)
  if (existsSync(target)) return target
  await mkdir(folder, { recursive: true })
  const temporary = join(folder, `${randomUUID()}.png`)
  try {
    if (!await verifiedSeek(binding, config, [row.source_frame], temporary, signal)) {
      await rm(temporary,{force:true})
      await decodeFrame(binding, config, row.source_frame, temporary, signal)
    }
    await assertSource(binding)
    try { await rename(temporary, target) } catch (error) { if (!existsSync(target)) throw error }
  } finally {
    await rm(temporary, { force: true })
  }
  return target
}

async function nativeBatch(binding, config, rows, signal, onlyCold = false) {
  const folder = binding.manifest.native_cache_dir ?? join(dirname(binding.manifest.catalog_path), 'native')
  const targets = rows.map(({ source_frame }) => join(folder, `frame_${source_frame}.png`))
  const missing = [...new Set(rows.filter((_, i) => !existsSync(targets[i])).map((r) => r.source_frame))].sort((a, b) => a - b)
  if (onlyCold && missing.length !== targets.length) return null
  if (!missing.length) return targets
  if (missing.length === 1 || config.batchSourceDecode === false) {
    return Promise.all(rows.map((row) => nativeFrame(binding, config, row, signal)))
  }
  await mkdir(folder, { recursive: true })
  const stage = await mkdtemp(join(folder, 'batch-'))
  try {
    // Select exact decode indices in one forward pass; checks compare against
    // the existing exact single-frame decoder. Filenames use emission order.
    const filter = missing.map((i) => `eq(n\\,${i})`).join('+')
    if (!await verifiedSeek(binding, config, missing, join(stage,'%d.png'), signal)) {
      for (const file of await readdir(stage)) await rm(join(stage,file),{force:true})
      await run(config.ffmpegPath || 'ffmpeg', ['-v', 'error', '-xerror', '-noautorotate', '-i', binding.manifest.video_path,
        '-map', '0:v:0', '-vf', `select=${filter},format=rgb24`, '-fps_mode', 'passthrough', '-start_number', '0',
        '-frames:v', String(missing.length), join(stage, '%d.png')], signal, HERE)
    }
    await assertSource(binding)
    const images = await readdir(stage)
    if (images.length !== missing.length || missing.some((_, i) => !images.includes(`${i}.png`))) throw new Error('Source batch decode emitted a different number of frames.')
    for (const [i, index] of missing.entries()) {
      const target = join(folder, `frame_${index}.png`)
      try { await rename(join(stage, `${i}.png`), target) } catch (error) { if (!existsSync(target)) throw error }
    }
    return targets
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}

const imageBlock = (ref) => ({
  type: 'image',
  attachment: {
    attachmentId: ref.attachmentId,
    mediaType: ref.mediaType,
    bytes: ref.bytes,
    width: ref.width,
    height: ref.height,
    ...(ref.name === undefined ? {} : { name: ref.name }),
  },
})

async function assertImageCapableRoute(ctx, exec) {
  const routed = exec.agent?.session?.requestHeader?.()?.config
  const provider = routed?.provider ?? exec.agent?.options?.provider
  const model = routed?.model ?? exec.agent?.options?.model
  const llm = ctx.get('llm')
  if (provider === undefined || model === undefined || llm === undefined) {
    throw new Error('cannot resolve the current model route, so image delivery is refused')
  }
  const active = await llm.resolveModelInfo(provider, model, exec.signal)
  if (!Array.isArray(active?.inputModalities) || !active.inputModalities.includes('image')) {
    throw new Error(
      `model "${model}" does not declare image input; switch to an image-capable model to receive frames`,
    )
  }
}

const imageArraySchema = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      attachmentId: { type: 'string' },
      mediaType: { type: 'string' },
      bytes: { type: 'integer' },
      width: { type: 'integer' },
      height: { type: 'integer' },
      name: { type: 'string' },
    },
    required: ['attachmentId', 'mediaType', 'bytes', 'width', 'height'],
  },
}

export function apply(ctx, config = {}) {
  if (config.ic01 === true && !config._ic01Registration) return applyIc01(ctx, config)
  const baseRegister = registerGuided(ctx, config.guide !== false, OVERVIEW, config)
  const toolRegistry = new Map()
  const amr = config.ic01 === true && config.experimentCondition !== 'A' && config.amrEnabled !== false
    ? createAmrRuntime(config, { cacheRoot: () => cacheRoot(config), bindingFor, assertSource, toolRegistry })
    : null
  const register = (tool) => {
    const finalTool = amr ? amr.wrapTool(tool) : tool
    toolRegistry.set(finalTool.name, finalTool)
    return baseRegister(finalTool)
  }
  ctx.effect(() => {
    const folder = join(cacheRoot(config), 'runtime-loads')
    const marker = { version: '0.6.0', entry: fileURLToPath(import.meta.url), pid: process.pid, processLocksAvailable,
      executable: process.execPath, electron: process.versions.electron ?? null, at: new Date().toISOString() }
    mkdir(folder, { recursive: true }).then(() => writeFile(join(folder, `${randomUUID()}.json`), JSON.stringify(marker), { flag: 'wx' })).catch(() => undefined)
    return () => {}
  })
  const bridge = (operation, payload, signal) => runBridge(
    (argv, s) => run(resolvePython(config), argv, s, HERE, config.ffmpegPath), config, operation, payload, signal,
  )
  const prepare = (binding, plan, signal) => resolveDemand(binding, { ...plan, verify: assertSource },
    { config, signal, bridge, catalogIndex })
  installExtensions({tools:{register}}, config, {
    bindingFor, selection, assertSource, evidence: listEvidence, prepare, ptsRange,
    imageArraySchema, imageBlock, attach: (bytes, name) => attachPng(ctx, bytes, name),
    assertImageRoute: (exec) => assertImageCapableRoute(ctx, exec),
    ffprobe: ffprobeFor(config), ffmpeg: config.ffmpegPath || 'ffmpeg',
    timeline: (binding, signal) => sourceTimeline(binding, config, signal),
    native: (binding, frame, signal) => nativeFrame(binding, config, frame, signal),
    nativeBatch: (binding, frames, signal) => nativeBatch(binding, config, frames, signal),
    decode: (binding, frame, target, signal) => decodeFrame(binding, config, frame, target, signal),
    async worker(operation, request, signal) {
      const { stdout } = await run(resolvePython(config), ['-B', '-X', 'utf8', EVIDENCE_WORKER, operation, request], signal, HERE, config.ffmpegPath)
      return JSON.parse(stdout)
    },
  })

  if (config.ic01 === true) {
    installIc01Tools(
      (toolName, description, properties, required, handler) =>
        register({
          name: toolName,
          description,
          parameters: { type: 'object', properties, ...(required.length ? { required } : {}) },
          output: {
            schema: { type: 'object', additionalProperties: true },
            render: (_a, v) => [{ type: 'text', text: JSON.stringify(v) }],
          },
          execute: (args, exec) => handler(exec, args),
        }),
      config,
      {
        bindingFor,
        assertSource,
        prepare,
        selection,
        ptsRange,
        evidence: listEvidence,
        readComputedScope,
        amr,
        runPython: (argv, signal) => run(resolvePython(config), argv, signal, HERE, config.ffmpegPath),
      },
    )
  }

  // Archive on every plugin load. Cheap (content-hash deduplicated) and it means
  // an experiment's evidence survives an accidental delete of the live folder.
  ctx.effect(() => {
    let cancelled = false
    const root = cacheRoot(config)
    const archive = () => archiveLedgers(root, 'plugin-load')
    const action = config.processLocks === false || !processLocksAvailable ? archive() : withProcessLock(root, 'archive-index', archive)
    action.catch(() => undefined)
    return () => { cancelled = true; void cancelled }
  })

  register({
    name: 'video_open',
    description:
      'Bind a local video and its exact source clock. Original frame access and time navigation are available immediately. '
      + 'Visual measurements run when requested. Use analysis=full only for explicit full analysis.',
    parameters: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Absolute path to a local video file that ffmpeg can decode.',
        },
        analysis: { type: 'string', enum: ['source', 'full'], description: 'Default source binding, or explicit full analysis.' },
      },
      required: ['path'],
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          video_sha256: { type: 'string' },
          duration_seconds: { type: 'number' },
          source_frames: { type: 'integer' },
          sampled_frames: { type: 'integer' },
          catalog_frames: { type: 'integer' },
          width: { type: 'integer' },
          height: { type: 'integer' },
          time_base: { type: 'string' },
          reused_index: { type: 'boolean' },
          sampling: { type: 'string' },
          nominations_by_dimension: { type: 'string' },
          visual_computation: { type: 'string' },
        },
        required: ['video_sha256', 'duration_seconds', 'width', 'height', 'catalog_frames'],
      },
      render: (_args, value) => [{
        type: 'text',
        text: `Video bound: ${value.duration_seconds}s, ${value.width}x${value.height}, `
          + (value.visual_computation === 'uncomputed'
            ? `${value.source_frames} exact source frames available. Visual measurements are uncomputed. `
            : `${value.source_frames} source frames, ${value.catalog_frames} catalogued keyframes. `)
          + `Clock pool has `
          + `from ${value.sampled_frames} sampled at ${value.sampling}. `
          + (value.nominations_by_dimension ? `Nominations ${value.nominations_by_dimension}. ` : '')
          + `Times are source PTS seconds (time_base ${value.time_base}). `
          + `${value.reused_index ? 'Reused the cached binding.' : 'Created a new binding.'}`
          + (config.guide === false ? '' : `\n${OVERVIEW}`),
      }],
    },
    async execute(args, exec) {
      if (typeof args?.path !== 'string' || args.path.trim().length === 0) {
        throw new Error('path must be a non-empty string')
      }
      const { manifest, catalog, wave, evidence, reused } = await indexVideo(config, args.path, exec.signal, args.analysis)
      const agentId = exec.agent?.id
      const root = cacheRoot(config)
      const legacy = ledger(root, agentId)
      const sessionLedger = config.activeJournal === false ? legacy : journal(root, legacy, config.processLocks !== false)
      // Archive whatever the previous sessions wrote before this one appends.
      const archive = () => archiveLedgers(root, `before-video-open:${manifest.video_sha256.slice(0, 8)}`)
      await (config.processLocks === false || !processLocksAvailable ? archive() : withProcessLock(root, 'archive-index', archive, exec.signal)).catch(() => undefined)
      // Reopening a video restores its most recent task, so continuing the same
      // observation does not ask again. A *new* purpose still opens a new task.
      const history = await sessionLedger.read()
      const lastTask = [...history].reverse().find(
        (record) => record.event === 'goal' && record.video_sha256 === manifest.video_sha256,
      )
      await sessionLedger.append({
        at: new Date().toISOString(),
        event: 'video_open',
        video_sha256: manifest.video_sha256,
        path: manifest.video_path,
        seconds: seconds(manifest.end - manifest.start),
        catalog_frames: manifest.catalog_frame_count,
        sampling: manifest.sampling,
        reused_index: reused,
      })
      activeBindings.set(exec.agent.session, {
        manifest,
        catalog,
        ic01ScopeId: config.ic01 ? ic01ScopeId(exec) : null,
        relationEvidence: evidence,
        wave,
        catalogByFrame: catalogIndex(catalog),
        ledger: sessionLedger,
        goal: lastTask?.goal ?? null,
        taskId: lastTask?.task_id ?? null,
      })
      const counts = Object.entries(manifest.nomination_counts)
        .map(([key, value]) => `${key}:${value}`)
        .join(' ')
      return {
        video_sha256: manifest.video_sha256,
        duration_seconds: seconds(manifest.end - manifest.start),
        source_frames: manifest.source_frame_count,
        sampled_frames: manifest.sampled_frame_count,
        catalog_frames: manifest.catalog_frame_count,
        width: manifest.probe.width,
        height: manifest.probe.height,
        time_base: manifest.time_base,
        reused_index: reused,
        sampling: manifest.sampling.kind === 'all_real_pts' ? 'all real source PTS' : `${manifest.sampling.fps} fps`
          + (manifest.sampling.downgrade === null || manifest.sampling.downgrade === undefined
            ? ', full density'
            : `, DOWNGRADED: ${manifest.sampling.downgrade}`),
        visual_computation: manifest.analysis_status ?? 'computed',
        ...(config.experimentCondition === 'A' || manifest.analysis_status === 'uncomputed' ? {} : {nominations_by_dimension: counts.length === 0 ? 'none' : counts}),
      }
    },
  })

  register({
    name: 'catalog_search',
    description:
      'Query catalogue metadata for the open video: frame identifiers, source times and '
      + 'nomination dimensions. Returns no images. Use it to decide which frames are worth '
      + 'reading; a nomination is a low-level image measurement, not a verified object or event.',
    parameters: {
      type: 'object',
      properties: {
        start: { type: 'number', description: 'Earliest source second. Defaults to the video start.' },
        end: { type: 'number', description: 'Latest source second. Defaults to the video end.' },
        mode: {
          type: 'string',
          enum: ['overview', 'earliest', 'latest'],
          description:
            'overview samples evenly across the range for a first look; earliest and latest page '
            + 'forward and backward from a cursor.',
        },
        dimension: {
          type: 'string',
          enum: ['D1', 'D2', 'D3', 'D4', 'D5', 'D6'],
          description:
            'Keep only frames nominated by this dimension. D1 local region, D2 local state '
            + 'difference, D3 image relation, D4 viewpoint, D5 unknown or conflict, '
            + 'D6 temporal coverage.',
        },
        cursor: { type: 'integer', description: 'Zero-based page offset. Defaults to 0.' },
        page_size: { type: 'integer', description: 'Frames per page, 1 to 30. Defaults to 12.' },
      },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          resolved_range: { type: 'string' },
          clamped: { type: 'boolean' },
          matched: { type: 'integer' },
          next_cursor: { type: 'integer' },
          frames: { type: 'string' },
          note: { type: 'string' },
        },
        required: ['resolved_range', 'clamped', 'matched', 'frames', 'note'],
      },
      render: (_args, value) => [{
        type: 'text',
        text: `${value.matched} frame(s) in ${value.resolved_range}`
          + `${value.clamped ? ' (range clipped to the video)' : ''}.\n${value.frames}\n`
          + `${value.next_cursor === undefined ? '' : `next_cursor=${value.next_cursor}\n`}`
          + value.note,
      }],
    },
    async execute(args, exec) {
      let binding = bindingFor(exec)
      const { lo, hi, clamped } = selection(binding, args?.start, args?.end)
      const timeOnly = config.experimentCondition === 'A'
      const dimension = timeOnly ? undefined : args?.dimension
      const mode = args?.mode ?? 'overview'
      const lazy = binding.manifest.analysis_status === 'uncomputed'
      const bounds = lazy ? ptsRange(binding, lo, hi) : undefined
      if (lazy && dimension) binding = await prepare(binding, { dimensions: [dimension], bounds }, exec.signal)
      const pageSize = Math.max(1, Math.min(30, args?.page_size ?? 12))
      const offset = Math.max(0, args?.cursor ?? 0)

      const inRange = binding.manifest.pool.filter(
        (row) => row.seconds >= lo && row.seconds <= hi && (lazy && !dimension || !config.stage18CatalogueOnly || row.in_catalog),
      )
      const rows = dimension === undefined
        ? inRange
        : inRange.filter((row) => {
          if (!row.in_catalog) return false
          const index = binding.catalogByFrame.get(row.frame_id)
          return index !== undefined && index.dimensions.includes(dimension)
        })

      let picked
      let nextCursor
      if (mode === 'overview' && rows.length > pageSize) {
        picked = Array.from({ length: pageSize }, (_, slot) => (
          rows[Math.round((slot * (rows.length - 1)) / Math.max(1, pageSize - 1))]
        ))
      } else if (mode === 'latest') {
        picked = [...rows].reverse().slice(offset, offset + pageSize)
        nextCursor = offset + pageSize < rows.length ? offset + pageSize : undefined
      } else {
        picked = rows.slice(offset, offset + pageSize)
        nextCursor = offset + pageSize < rows.length ? offset + pageSize : undefined
      }

      const lines = picked.map((row) => {
        const item = frameItem(binding, row)
        const where = `${item.seconds}s pts=${item.pts} source_frame=${item.source_frame}`
        const what = item.in_catalog
          ? `[${item.dimensions.join(',')}] ${item.roles.slice(0, 3).join(' ')}`
          : lazy ? 'visual nomination uncomputed' : 'sampled, not nominated'
        return timeOnly ? `${item.frame_id} | ${where}` : `${item.frame_id} | ${where} | ${what}`
      })
      const version = await metadataVersion(binding)
      return {
        resolved_range: `${seconds(lo)}-${seconds(hi)}s`,
        clamped,
        matched: rows.length,
        ...(nextCursor === undefined ? {} : { next_cursor: nextCursor }),
        frames: lines.length === 0 ? '(no frames in this range)' : lines.join('\n'),
        source_version: version,
        ...(binding.demand ? { computation_cache_hit: binding.demand.cache_hit } : {}),
        ...(lazy ? { visual_computation: binding.demand?.coverage ?? (bounds === null ? 'no_source_pts'
          : dimension && binding.manifest.disabled_dimensions.includes(dimension) ? 'disabled' : 'uncomputed') } : {}),
        note: `${JSON.stringify(version)}${lazy ? ' Visual coverage: '
          + JSON.stringify(binding.demand?.coverage ?? (bounds === null ? 'no_source_pts' : dimension && binding.manifest.disabled_dimensions.includes(dimension)
            ? 'disabled' : 'uncomputed')) + '.' : ''} Metadata only. Nomination dimensions and roles are local image measurements, `
          + 'not object identities, events or causes.',
      }
    },
  })

  register({
    name: 'wave_query',
    description:
      'Query navigation cues derived from adjacent catalogued frames: where the measured counts '
      + 'rise, fall or plateau, where a relation signature changed, and which intervals were never '
      + 'observed. Returns no images and asserts no event. A cue is a reason to look at the '
      + 'original frames, never a finding.',
    parameters: {
      type: 'object',
      properties: {
        start: { type: 'number', description: 'Earliest source second. Defaults to the video start.' },
        end: { type: 'number', description: 'Latest source second. Defaults to the video end.' },
        signal: {
          type: 'string',
          enum: [
            'all', 'rise', 'fall', 'plateau',
            'equal_height_change', 'peak', 'gap', 'transition',
          ],
          description:
            'all returns ranked cues; rise and fall select count changes on either axis; plateau '
            + 'selects an unchanged relation count; equal_height_change selects a signature change '
            + 'at an unchanged count; peak selects a local maximum; gap selects unobserved intervals; '
            + 'transition is accepted for compatibility and currently yields no cues.',
        },
        cursor: { type: 'integer', description: 'Zero-based page offset. Defaults to 0.' },
        page_size: { type: 'integer', description: 'Cues per page, 1 to 30. Defaults to 12.' },
      },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          resolved_range: { type: 'string' },
          signal: { type: 'string' },
          matched: { type: 'integer' },
          next_cursor: { type: 'integer' },
          cues: { type: 'string' },
          unknown_intervals: { type: 'string' },
          note: { type: 'string' },
        },
        required: ['resolved_range', 'signal', 'matched', 'cues', 'unknown_intervals', 'note'],
      },
      render: (_args, value) => [{
        type: 'text',
        text: `${value.matched} cue(s) for signal "${value.signal}" in ${value.resolved_range}.\n`
          + `${value.cues}\nUnobserved intervals: ${value.unknown_intervals}\n`
          + `${value.next_cursor === undefined ? '' : `next_cursor=${value.next_cursor}\n`}`
          + value.note,
      }],
    },
    async execute(args, exec) {
      const binding = await prepare(bindingFor(exec), { dimensions: true, wave: true }, exec.signal)
      const { lo, hi } = selection(binding, args?.start, args?.end)
      const signal = args?.signal ?? 'all'
      const pageSize = Math.max(1, Math.min(30, args?.page_size ?? 12))
      const offset = Math.max(0, args?.cursor ?? 0)

      const matches = (cue) => {
        const flags = cue.flags ?? []
        switch (signal) {
          case 'all': return true
          case 'rise': return flags.includes('I_rise') || flags.includes('S_rise')
          case 'fall': return flags.includes('I_fall') || flags.includes('S_fall')
          case 'plateau': return flags.includes('observed_S_plateau')
          case 'equal_height_change': return flags.includes('relation_signature_change_at_equal_count')
          case 'peak': return flags.some((flag) => flag.endsWith('_local_peak'))
          case 'gap': return flags.includes('unobserved_gap')
          case 'transition': return false
          default: throw new Error(`unrecognised signal: ${signal}`)
        }
      }

      const cues = (binding.wave.cues ?? [])
        .filter((cue) => cue.window[1] >= lo && cue.window[0] <= hi && matches(cue))
        .sort((a, b) => {
          // gap and peak cues first, then larger absolute deltas, then time order
          const weight = (cue) => (cue.flags.includes('unobserved_gap') ? 2 : 0)
            + (cue.flags.some((flag) => flag.endsWith('_local_peak')) ? 1 : 0)
            + (cue.flags.includes('relation_signature_change') ? 1 : 0)
          const byWeight = weight(b) - weight(a)
          if (byWeight !== 0) return byWeight
          const byDelta = Math.abs(b.delta_I) + Math.abs(b.delta_S)
            - (Math.abs(a.delta_I) + Math.abs(a.delta_S))
          return byDelta !== 0 ? byDelta : a.window[0] - b.window[0]
        })

      const page = cues.slice(offset, offset + pageSize)
      const lines = page.map((cue, index) => {
        const deltas = `dI=${cue.delta_I >= 0 ? '+' : ''}${cue.delta_I} `
          + `dS=${cue.delta_S >= 0 ? '+' : ''}${cue.delta_S}`
        const roots = (cue.root_ids ?? []).length
        return `${offset + index + 1}. ${seconds(cue.window[0])}-${seconds(cue.window[1])}s `
          + `${cue.flags.join(' ')} ${deltas} roots=${roots}`
      })
      const unknown = (binding.wave.unknown_intervals ?? [])
        .filter(([a, b]) => b >= lo && a <= hi)
        .map(([a, b]) => `${seconds(a)}-${seconds(b)}s`)

      await binding.ledger.append({
        at: new Date().toISOString(),
        event: 'wave_query',
        range: [lo, hi],
        signal,
        matched: cues.length,
        returned: page.length,
        images_delivered: 0,
      })

      return {
        resolved_range: `${seconds(lo)}-${seconds(hi)}s`,
        signal,
        matched: cues.length,
        ...(offset + pageSize < cues.length ? { next_cursor: offset + pageSize } : {}),
        cues: lines.length === 0 ? '(no cue for this signal in the range)' : lines.join('\n'),
        unknown_intervals: unknown.length === 0 ? 'none in range' : unknown.join(', '),
        note: `${JSON.stringify(await metadataVersion(binding))} Navigation only, zero images, and never an authorisation to read a frame: the `
          + 'purpose recorded in observation_goal decides that, not a cue. Counts are distinct '
          + 'region tokens (I) and distinct relation structures keyed by region and evidence '
          + 'family (S) over observations actually made; they are not object counts, '
          + 'contact, interaction or causality. Read the original frames to observe anything.',
      }
    },
  })

  // A0/A2 get no purpose prompt at all, so the tool itself must be absent.
  if (config?.purposeGate !== false) {
    register({
      name: 'observation_goal',
      description:
        'Record the observation goal for this session, or read the current ledger. A goal states '
        + 'what must be verified about the video; every later frame read and resample is filed '
        + 'against it, so an answer can show which evidence served which question.',
      parameters: {
        type: 'object',
        properties: {
          goal: {
            type: 'string',
            description:
              'The observation goal to record. Omit to read the ledger instead of setting a goal.',
          },
        },
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            goal: { type: 'string' },
            recorded: { type: 'string' },
            note: { type: 'string' },
          },
          required: ['goal', 'recorded', 'note'],
        },
        render: (_args, value) => [{
          type: 'text',
          text: `Goal: ${value.goal || '(none set)'}\n${value.recorded}\n${value.note}`,
        }],
      },
      async execute(args, exec) {
        const binding = bindingFor(exec)
        const goal = typeof args?.goal === 'string' ? args.goal.trim() : ''

        if (goal.length === 0) {
          const records = await binding.ledger.read()
          const tasks = records.filter(
            (record) => record.event === 'goal'
              && record.video_sha256 === binding.manifest.video_sha256,
          )
          const current = await purposeFor(binding, binding.taskId)
          if (current !== undefined) binding.goal = current
          const reads = records.filter(
            (record) => (record.event === 'delivery_request' || record.event === 'source_resample')
              && record.video_sha256 === binding.manifest.video_sha256,
          )
          const images = reads.reduce((total, r) => total + (r.images_delivered ?? 0), 0)
          const lines = reads.slice(-8).map((record) => {
            const what = record.event === 'delivery_request'
              ? `${record.delivered} frame(s)`
              : `resample ${seconds(record.range[0])}-${seconds(record.range[1])}s`
            return `- ${record.at} [${record.task_id ?? 'no-task'}] ${what} — ${record.reason}`
          })
          return {
            goal: binding.goal ?? '',
            recorded: `${tasks.length} observation task(s) on this video; `
              + `current task ${binding.taskId ?? 'none'}. `
              + `${images} image(s) actually delivered for this video.`,
            note: lines.length === 0
              ? 'No evidence has been read for this video yet.'
              : `Most recent evidence reads:\n${lines.join('\n')}`,
          }
        }

        if (goal.length < 8) {
          throw new Error('state a goal specific enough to check against the video')
        }
        // Every recorded purpose opens a new task, so a new question re-arms the
        // delivery gate without touching the watch history of the video.
        const taskId = `task-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
        binding.goal = goal
        binding.taskId = taskId
        await binding.ledger.append({
          at: new Date().toISOString(),
          event: 'goal',
          video_sha256: binding.manifest.video_sha256,
          task_id: taskId,
          goal,
        })
        return {
          goal,
          recorded: `Opened observation task ${taskId}. `
            + 'The next image delivery in this task is now allowed.',
          note: 'A goal constrains what to verify; it does not license any claim the frames do not '
            + 'show. Recording another goal opens a further task; frames already watched stay counted.',
        }
      },
    })
  }

  // A2/A3 expose the unobserved axis; A0/A1 must not, or the factor is not isolated.
  if (config?.unobservedAxis !== false) {
    register({
      name: 'observation_coverage',
      description:
        'Report which source frames were actually delivered to this agent, from the delivery '
        + 'receipts rather than from intent. Distinguishes three states: the background was scanned, '
        + 'the catalogue nominated it, and this agent actually watched it. Query by time range and '
        + 'by zoom level. It never reports a whole-video unviewed ratio and never demands full '
        + 'coverage.',
      parameters: {
        type: 'object',
        properties: {
          start: { type: 'number', description: 'Earliest source second. Defaults to the video start.' },
          end: { type: 'number', description: 'Latest source second. Defaults to the video end.' },
          zoom: {
            type: 'string',
            enum: ['frames', 'windows', 'summary'],
            description:
              'frames lists each delivered source PTS; windows groups deliveries into contiguous '
              + 'passes; summary reports counts only. Defaults to windows.',
          },
          window_seconds: {
            type: 'number',
            description:
              'Grouping width for the windows zoom, in seconds. Defaults to the sampling interval.',
          },
        },
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            range: { type: 'string' },
            goal: { type: 'string' },
            scanned: { type: 'integer' },
            nominated: { type: 'integer' },
            visual_computation: { type: 'string' },
            watched: { type: 'integer' },
            watched_detail: { type: 'string' },
            delivered_pts: { type: 'object', additionalProperties: true },
            computed_scope: { type: 'object', additionalProperties: true },
            roi_coverage: { type: 'array', items: { type: 'object', additionalProperties: true } },
            sampling_gaps: { type: 'array', items: { type: 'object', additionalProperties: true } },
            evidence_supported_summary: { type: 'object', additionalProperties: true },
            note: { type: 'string' },
          },
          required: ['range', 'watched', 'watched_detail', 'note'],
        },
        render: (_args, value) => [{
          type: 'text',
          text: `${value.range}: visual scan ${value.scanned ?? 'uncomputed'}, catalogue nominations `
            + `${value.nominated ?? 'uncomputed'}, this agent watched ${value.watched} `
            + `(unique_pts=${value.delivered_pts?.unique_count ?? value.watched}, `
            + `gaps=${value.sampling_gaps?.length ?? 0}, rois=${value.roi_coverage?.length ?? 0}).\n`
            + `${value.goal === undefined ? '' : `Current purpose: ${value.goal}\n`}`
            + `Computed scope: dims=[${(value.computed_scope?.computed_dimensions ?? []).join(',') || 'none'}], `
            + `uncomputed=[${(value.computed_scope?.uncomputed_dimensions ?? []).join(',') || 'none'}].\n`
            + `${value.watched_detail}\n${value.note}`,
        }],
      },
      async execute(args, exec) {
        const binding = bindingFor(exec)
        const { lo, hi } = selection(binding, args?.start, args?.end)
        const zoom = args?.zoom ?? 'windows'
        const interval = binding.manifest.sampling?.frame_interval_seconds
          ?? (1 / (binding.manifest.sampling?.fps ?? 5))
        const windowSize = Number.isFinite(Number(args?.window_seconds)) && Number(args?.window_seconds) > 0
          ? Number(args.window_seconds)
          : interval

        const records = await binding.ledger.read()
        // Coverage reports the video's watch history, which spans tasks; the
        // purpose shown alongside it is the current task's.
        const currentPurpose = await purposeFor(binding, binding.taskId)
        if (currentPurpose !== undefined) binding.goal = currentPurpose

        // Only real deliveries of *this* video count as watched: a request that
        // produced no image is not an observation, and frames delivered from a
        // different video in this session must never be attributed to this one.
        // Records written before the video hash was logged cannot be attributed,
        // so they are counted separately instead of being silently trusted.
        const currentVideo = binding.manifest.video_sha256
        const watched = []
        const roiCoverage = []
        let unattributable = 0
        const seenPtsFirst = new Map()
        const seenShaPts = new Map()
        let recheckDeliveries = 0
        let identicalPixelDiffPtsCount = 0
        for (const record of records) {
          const attributable = record.video_sha256 !== undefined
          if (attributable && record.video_sha256 !== currentVideo) continue
          const isDelivery = record.event === 'delivery_request' || record.event === 'source_resample'
          if (!attributable && isDelivery) {
            unattributable += 1
            continue
          }
          if (record.event === 'derived_image') {
            roiCoverage.push({
              derived_id: record.derived_id,
              parent_evidence_id: record.parent_evidence_id,
              pts: record.pts,
              seconds: record.seconds,
              native_xywh: record.native_xywh,
              scale: record.scale ?? 1,
            })
            continue
          }
          if (record.event === 'derived_view_pack' && Array.isArray(record.tiles)) {
            for (const tile of record.tiles) {
              roiCoverage.push({
                derived_id: tile.derived_id,
                pack_id: record.pack_id,
                parent_evidence_id: tile.parent_evidence_id,
                pts: tile.pts,
                seconds: tile.seconds,
                native_xywh: tile.native_xywh,
                scale: tile.scale ?? record.scale ?? 1,
              })
            }
            continue
          }
          if (record.event === 'delivery_request' && Array.isArray(record.frames)) {
            const ratio = record.requested > 0 ? (record.images_delivered ?? 0) / record.requested : 0
            for (const frame of record.frames) {
              if (ratio >= 1 && Number(frame.seconds) >= lo && Number(frame.seconds) <= hi) {
                if (seenPtsFirst.has(frame.pts)) recheckDeliveries += 1
                else seenPtsFirst.set(frame.pts, frame.evidence_id)
                if (frame.png_sha256) {
                  const sSet = seenShaPts.get(frame.png_sha256) ?? new Set()
                  if (sSet.size > 0 && !sSet.has(frame.pts)) identicalPixelDiffPtsCount += 1
                  sSet.add(frame.pts)
                  seenShaPts.set(frame.png_sha256, sSet)
                }
                watched.push({
                  seconds: Number(frame.seconds),
                  pts: frame.pts,
                  source_frame: frame.source_frame,
                  via: 'delivery_request',
                  at: record.at,
                  reason: record.reason,
                })
              }
            }
          }
          if (record.event === 'source_resample' && Array.isArray(record.frames)) {
            for (const frame of record.frames) {
              if (Number(frame.seconds) >= lo && Number(frame.seconds) <= hi) {
                if (seenPtsFirst.has(frame.pts)) recheckDeliveries += 1
                else seenPtsFirst.set(frame.pts, frame.evidence_id)
                if (frame.png_sha256) {
                  const sSet = seenShaPts.get(frame.png_sha256) ?? new Set()
                  if (sSet.size > 0 && !sSet.has(frame.pts)) identicalPixelDiffPtsCount += 1
                  sSet.add(frame.pts)
                  seenShaPts.set(frame.png_sha256, sSet)
                }
                watched.push({
                  seconds: Number(frame.seconds),
                  pts: frame.pts,
                  source_frame: frame.source_frame,
                  via: 'source_resample',
                  at: record.at,
                  reason: record.reason,
                })
              }
            }
          }
        }
        watched.sort((a, b) => a.seconds - b.seconds)

        const uniquePtsList = [...new Set(watched.map((w) => w.pts))].sort((a, b) => a - b)
        const uniqueSecSorted = [...new Map(watched.map((w) => [w.pts, w])).values()].sort((a, b) => a.pts - b.pts)
        const samplingGaps = []
        if (uniqueSecSorted.length === 0) {
          if (hi > lo) samplingGaps.push({ start_s: lo, end_s: hi, gap_s: Number((hi - lo).toFixed(3)), kind: 'entire_range_unobserved' })
        } else {
          if (uniqueSecSorted[0].seconds - lo > interval + 1e-6) {
            samplingGaps.push({ start_s: lo, end_s: uniqueSecSorted[0].seconds, end_pts: uniqueSecSorted[0].pts, gap_s: Number((uniqueSecSorted[0].seconds - lo).toFixed(3)), kind: 'leading_gap' })
          }
          for (let i = 1; i < uniqueSecSorted.length; i++) {
            const prev = uniqueSecSorted[i - 1]
            const cur = uniqueSecSorted[i]
            const dt = cur.seconds - prev.seconds
            if (dt > interval + 1e-6) {
              samplingGaps.push({ start_s: prev.seconds, end_s: cur.seconds, start_pts: prev.pts, end_pts: cur.pts, gap_s: Number(dt.toFixed(3)), kind: 'inter_sample_gap' })
            }
          }
          const tail = uniqueSecSorted[uniqueSecSorted.length - 1]
          if (hi - tail.seconds > interval + 1e-6) {
            samplingGaps.push({ start_s: tail.seconds, end_s: hi, start_pts: tail.pts, gap_s: Number((hi - tail.seconds).toFixed(3)), kind: 'trailing_gap' })
          }
        }

        const scanned = binding.manifest.pool
          .filter((row) => row.seconds >= lo && row.seconds <= hi).length
        const nominated = binding.manifest.pool
          .filter((row) => row.in_catalog && row.seconds >= lo && row.seconds <= hi).length
        const computedScope = await readComputedScope(binding)

        let detail
        if (zoom === 'frames') {
          detail = watched.length === 0
            ? 'No frame from this range has been delivered to this agent.'
            : watched.map((frame) => (
              `- ${seconds(frame.seconds)}s pts=${frame.pts} source_frame=${frame.source_frame} `
              + `via ${frame.via}`
            )).join('\n')
        } else if (zoom === 'summary') {
          const viaCount = {}
          for (const frame of watched) viaCount[frame.via] = (viaCount[frame.via] ?? 0) + 1
          detail = watched.length === 0
            ? 'No frame from this range has been delivered to this agent.'
            : `Delivered by ${Object.entries(viaCount).map(([k, v]) => `${k}:${v}`).join(', ')}.`
        } else {
          const groups = []
          for (const frame of watched) {
            const last = groups[groups.length - 1]
            // Grouping follows the sampling interval, never the user's zoom
            // window: two frames one whole second apart were not viewed
            // continuously just because a wide window covers both.
            if (last !== undefined && frame.seconds - last.end <= interval + 1e-9) {
              last.end = frame.seconds
              last.count += 1
              last.via.add(frame.via)
            } else {
              groups.push({ start: frame.seconds, end: frame.seconds, count: 1, via: new Set([frame.via]) })
            }
          }
          detail = groups.length === 0
            ? 'No frame from this range has been delivered to this agent.'
            : groups.map((group) => {
              const gap = group.end - group.start
              const shape = group.count === 1
                ? 'single observation'
                : gap <= interval + 1e-9
                  ? 'contiguous'
                  : `${group.count} discrete observations, unobserved in between`
              return `- ${seconds(group.start)}-${seconds(group.end)}s: ${shape} `
                + `via ${[...group.via].join('+')}`
            }).join('\n')
        }

        await binding.ledger.append({
          at: new Date().toISOString(),
          event: 'observation_coverage',
          range: [lo, hi],
          zoom,
          watched: watched.length,
          unique_pts_count: uniquePtsList.length,
          images_delivered: 0,
        })

        return {
          range: `${seconds(lo)}-${seconds(hi)}s`,
          ...(binding.goal == null ? {} : { goal: binding.goal }),
          ...(binding.manifest.analysis_status === 'uncomputed' ? {visual_computation: 'uncomputed'} : {scanned, nominated}),
          watched: watched.length,
          watched_detail: detail,
          delivered_pts: {
            unique_count: uniquePtsList.length,
            total_deliveries: watched.length,
            recheck_deliveries: recheckDeliveries,
            identical_pixel_different_pts_count: identicalPixelDiffPtsCount,
            pts: zoom === 'frames' ? uniquePtsList : uniquePtsList.slice(0, 32),
            ...(zoom !== 'frames' && uniquePtsList.length > 32 ? { truncated_pts_total: uniquePtsList.length } : {}),
          },
          computed_scope: computedScope,
          roi_coverage: roiCoverage.slice(-24),
          sampling_gaps: samplingGaps.slice(0, 24),
          evidence_supported_summary: {
            unique_pts_delivered_in_range: uniquePtsList.length,
            pool_frames_in_range: scanned,
            sampled_ratio: scanned > 0 ? Number((uniquePtsList.length / scanned).toFixed(4)) : 0,
            observation_basis: 'discrete_source_pts_only',
            sparse_envelope_warning: 'Sparse delivered PTS establish observations ONLY at those exact source frames. Intervals listed under sampling_gaps remain UNOBSERVED; never infer continuous state from min/max time span.',
          },
          note: (binding.manifest.analysis_status === 'uncomputed'
            ? 'Counts cover delivered originals in this range. Scoped visual coverage is reported by each calculation. '
            : 'Counts cover this range only. Background scanning reaches every sampled frame. ')
            + 'No cumulative image limit is enforced and stopping remains solely the agent decision. '
            + 'Unwatched frames are unobserved, not empty.'
            + (unattributable === 0
              ? ''
              : ` ${unattributable} older delivery record(s) lack a video hash and were not `
                + 'attributed to any video; treat them as unknown rather than as coverage.'),
        }
      },
    })
  }

  register({
    name: 'evidence_list',
    description:
      'List the evidence ids this session actually holds for the open video, one per delivered '
      + 'frame. Cite these in important visual claims. Re-citing an id costs nothing and does not '
      + 're-deliver the image; only frames already delivered have an id.',
    parameters: {
      type: 'object',
      properties: {
        start: { type: 'number', description: 'Earliest source second. Defaults to the video start.' },
        end: { type: 'number', description: 'Latest source second. Defaults to the video end.' },
      },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          total: { type: 'integer' },
          listed: { type: 'integer' },
          rows: { type: 'string' },
          note: { type: 'string' },
        },
        required: ['total', 'listed', 'rows', 'note'],
      },
      render: (_args, value) => [{
        type: 'text',
        text: `${value.total} evidence id(s) delivered in this session`
          + `${value.listed === value.total ? '' : `, ${value.listed} in the requested range`}.\n`
          + `${value.rows}\n${value.note}`,
      }],
    },
    async execute(args, exec) {
      const binding = bindingFor(exec)
      const { lo, hi } = selection(binding, args?.start, args?.end)
      const records = await binding.ledger.read()
      const all = listEvidence(records, binding.manifest.video_sha256)
      const inRange = all.filter((row) => row.seconds >= lo && row.seconds <= hi)
      const rows = inRange.length === 0
        ? 'No evidence in this range has been delivered to this agent yet.'
        : inRange.map((row) => (
          `${row.evidence_id} | ${seconds(row.seconds)}s pts=${row.pts} `
          + `source_frame=${row.source_frame} via ${row.via}`
        )).join('\n')
      return {
        total: all.length,
        listed: inRange.length,
        rows,
        note: 'An evidence id proves that this exact frame was delivered to this session. '
          + 'It does not by itself prove that the frame shows what a claim says; that is a '
          + 'separate judgement. Frames never delivered have no id and cannot be cited.',
      }
    },
  })

  register({
    name: 'external_source',
    description:
      'Record that a conclusion came from a computation outside the image tools (shell, ffmpeg, '
      + 'hashing, diffing), and state what it can and cannot support. Pixel measurement can '
      + 'establish hashes, frame indices and brightness; it cannot establish object action, '
      + 'contact, intent or causality. Claims about those still need a delivered image.',
    parameters: {
      type: 'object',
      properties: {
        tool: { type: 'string', description: 'Tool used, for example ops_bash.' },
        purpose: { type: 'string', description: 'What the computation was for.' },
        supports: {
          type: 'string',
          description: 'What it actually establishes, for example "frames 65-67 differ from frame 0".',
        },
      },
      required: ['tool', 'purpose', 'supports'],
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          recorded: { type: 'boolean' },
          note: { type: 'string' },
        },
        required: ['recorded', 'note'],
      },
      render: (_args, value) => [{ type: 'text', text: value.note }],
    },
    async execute(args, exec) {
      const binding = bindingFor(exec)
      const tool = String(args?.tool ?? '').trim()
      const purpose = String(args?.purpose ?? '').trim()
      const supports = String(args?.supports ?? '').trim()
      if (tool.length === 0 || purpose.length === 0 || supports.length === 0) {
        throw new Error('tool, purpose and supports are all required')
      }
      const external_id = 'ext-' + randomUUID()
      await binding.ledger.append({
        at: new Date().toISOString(),
        event: 'external_computation',
        external_id,
        video_sha256: binding.manifest.video_sha256,
        task_id: binding.taskId,
        tool,
        purpose,
        supports,
        command_kind: 'declared_by_agent',
        not_evidence_for: 'object action, contact, intent, causality',
      })
      return {
        recorded: true,
        note: `External statement ${external_id} via ${tool}. Cite with claim_scope=external_statement. Execution and semantics are unverified.`,
      }
    },
  })

  register({
    name: 'delivery_request',
    description:
      'Deliver exact original frames from the open video at native resolution. Identify frames by '
      + 'the frame_id or integer pts that catalog_search returned, and state the observable need '
      + 'the comparison serves. Each call returns the real PNG frames.',
    parameters: {
      type: 'object',
      properties: {
        frame_ids: {
          type: 'array',
          items: { type: 'string' },
          description: 'Frame identifiers from catalog_search. At most 8 per call.',
        },
        pts: {
          type: 'array',
          items: { type: 'integer' },
          description: 'Integer source PTS values from catalog_search. At most 8 per call.',
        },
        snap_mode: {
          type: 'string',
          enum: ['strict', 'nearest_before', 'nearest_after', 'nearest'],
          description: 'Default strict rejects non-source PTS with nearest/bilateral candidates. Explicit nearest_before/nearest_after/nearest snaps to true source frame while preserving requested_pts and delivered_pts.',
        },
        reuse_existing: {
          type: 'boolean',
          description: 'Optional. When true and an exact PTS was already delivered in this session, reuse its evidence_id without re-attaching PNG. Defaults to false (direct targeted requests always deliver for active recheck).',
        },
        reason: {
          type: 'string',
          description:
            'What comparison or view this observation needs, for example "compare cup presence '
            + 'before and after the pan". A tool request alone is not an observable need.',
        },
      },
      required: ['reason'],
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          delivered: { type: 'integer' },
          envelope: { type: 'string' },
          images: imageArraySchema,
        },
        required: ['delivered', 'envelope', 'images'],
      },
      render: (_args, value) => {
        const blocks = [{ type: 'text', text: value.envelope }]
        for (const image of value.images) blocks.push(imageBlock(image))
        return blocks
      },
    },
    async execute(args, exec) {
      const binding = bindingFor(exec)
      const sessionId = exec.agent?.id
      await assertSource(binding)
      const reason = String(args?.reason ?? '').trim()
      if (reason.length < 8) {
        throw new Error('state the observable need for these frames, not just a tool request')
      }
      await assertImageCapableRoute(ctx, exec)
      if (config?.purposeGate !== false) await requirePurpose(binding)
      const ids = Array.isArray(args.frame_ids) ? args.frame_ids : []
      const ptsList = Array.isArray(args.pts) ? args.pts : []
      if (ids.length === 0 && ptsList.length === 0) {
        throw new Error('pass frame_ids or pts values returned by catalog_search')
      }
      if (ids.length + ptsList.length > 8) {
        throw new Error(`at most 8 frames per call, received ${ids.length + ptsList.length}`)
      }

      const byId = new Map(binding.manifest.pool.map((row) => [row.frame_id, row]))
      const byPts = new Map(binding.manifest.pool.map((row) => [row.pts, row]))
      const timeline = await sourceTimeline(binding, config, exec.signal)
      const byTimelinePts = new Map(timeline.map((entry) => [entry.pts, entry]))
      const snapMode = args?.snap_mode ?? 'strict'
      const reuseExisting = args?.reuse_existing === true

      const priorRecords = await binding.ledger.read()
      const priorEv = listEvidence(priorRecords, binding.manifest.video_sha256)
      const priorByPts = new Map(priorEv.map((e) => [e.pts, e]))
      const priorBySha = new Map()
      for (const e of priorEv) {
        if (e.png_sha256 && !priorBySha.has(e.png_sha256)) priorBySha.set(e.png_sha256, e)
      }

      const wanted = []
      const offIndex = []
      const alignmentNotes = []
      const reusedReferences = []
      const seenResolvedPts = new Set()

      for (const id of ids) {
        const row = byId.get(id)
        if (row === undefined) throw new Error(`unknown frame_id: ${id}`)
        if (seenResolvedPts.has(row.pts)) throw new Error('each frame may appear once per call')
        seenResolvedPts.add(row.pts)
        if (reuseExisting && priorByPts.has(row.pts)) {
          reusedReferences.push({ ...priorByPts.get(row.pts), requested_pts: row.pts, reused: true })
          continue
        }
        wanted.push({ ...row, requested_pts: row.pts })
      }

      for (const pts of ptsList) {
        let resolvedPts = pts
        let snapMeta = null
        let entry = byTimelinePts.get(pts)
        const sampled = byPts.get(pts)
        if (sampled === undefined && entry === undefined) {
          const near = nearestPtsMatches(timeline, pts)
          if (snapMode === 'strict') {
            const sideHint = JSON.stringify({
              requested_pts: pts,
              equidistant_tie: near.equidistantTie,
              min_distance_ticks: near.minDist,
              nearest_candidates: near.candidates,
              bilateral_candidates: near.bilateral,
              available_snap_modes: ['nearest_before', 'nearest_after', 'nearest'],
            })
            throw new Error(
              `pts ${pts} is not a source frame of this video. ${near.equidistantTie ? 'Equidistant bilateral tie; ' : ''}nearest source candidate(s): ${sideHint}. `
              + 'Pass an exact candidate PTS or specify explicit snap_mode.',
            )
          }
          const picked = snapMode === 'nearest_before'
            ? (near.left ?? near.right)
            : snapMode === 'nearest_after'
              ? (near.right ?? near.left)
              : near.candidates[0]
          if (!picked) throw new Error(`No source frames exist to align pts ${pts}.`)
          resolvedPts = picked.pts
          snapMeta = {
            requested_pts: pts,
            delivered_pts: picked.pts,
            delivered_seconds: picked.seconds,
            snap_mode: snapMode,
            snap_delta_ticks: picked.delta_ticks,
            equidistant_tie: near.equidistantTie,
            bilateral_candidates: near.bilateral,
          }
          alignmentNotes.push(snapMeta)
          entry = byTimelinePts.get(resolvedPts)
        }
        if (seenResolvedPts.has(resolvedPts)) {
          if (snapMeta) {
            alignmentNotes[alignmentNotes.length - 1].deduplicated_same_resolved_frame = true
            continue
          }
          throw new Error('each pts may appear once per call')
        }
        seenResolvedPts.add(resolvedPts)
        if (reuseExisting && priorByPts.has(resolvedPts)) {
          reusedReferences.push({
            ...priorByPts.get(resolvedPts),
            requested_pts: pts,
            ...(snapMeta ? { alignment: snapMeta } : {}),
            reused: true,
          })
          continue
        }
        const finalSampled = byPts.get(resolvedPts)
        if (finalSampled !== undefined) {
          wanted.push({ ...finalSampled, requested_pts: pts, snap_meta: snapMeta })
        } else {
          offIndex.push({ ...entry, requested_pts: pts, snap_meta: snapMeta })
        }
      }

      const catalogRows = new Map(binding.catalog.frames.map((row) => [row.frame_id, row]))

      const images = []
      const lines = []
      const delivered = []
      let decodedBatch = null
      if (wanted.length > 1 && ptsList.length === 0 && binding.manifest.duration_seconds <= 30
          && config.batchSourceDecode !== false) {
        // A cold, exact-ID delivery can decode once while preserving the requested order.
        // Keep the existing per-frame path for mixed cache state and for decode failures.
        try {
          decodedBatch = await nativeBatch(binding, config, wanted, exec.signal, true)
        } catch {
          exec.signal?.throwIfAborted()
          await assertSource(binding)
        }
      }
      for (const [i, row] of wanted.entries()) {
        const catalogRow = catalogRows.get(row.frame_id)
        const file = decodedBatch?.[i] ?? await nativeFrame(binding, config, row, exec.signal)
        const buffer = await readFile(file)
        const ref = await attachPng(ctx, buffer, `frame_${row.source_frame}.png`)
        const { width, height } = binding.manifest.probe
        if (ref.width !== width || ref.height !== height) {
          throw new Error(
            `frame ${row.frame_id} was normalized to ${ref.width}x${ref.height} instead of the `
            + `source ${width}x${height}; native delivery failed`,
          )
        }
        images.push(ref)
        const frameHash = createHash('sha256').update(buffer).digest('hex')
        const priorSamePts = priorByPts.get(row.pts)
        const priorSamePx = !priorSamePts ? priorBySha.get(frameHash) : null
        const evId = evidenceId(sessionId, binding, { pts: row.pts, png_sha256: frameHash })
        const recItem = {
          evidence_id: evId,
          frame_id: row.frame_id,
          seconds: row.seconds,
          pts: row.pts,
          requested_pts: row.requested_pts ?? row.pts,
          source_frame: row.source_frame,
          in_catalog: catalogRow !== undefined,
          ...(catalogRow === undefined && binding.manifest.analysis_status === 'uncomputed' ? { nomination_status: 'uncomputed' } : {}),
          ...(row.snap_meta ? { snap_alignment: row.snap_meta } : {}),
          ...(priorSamePts ? { redelivered_active_recheck: true, recheck_of: priorSamePts.evidence_id } : {}),
          ...(priorSamePx ? { identical_pixels_different_pts: true, matching_pixel_evidence_id: priorSamePx.evidence_id, matching_pixel_pts: priorSamePx.pts } : {}),
          png_sha256: frameHash,
        }
        delivered.push(recItem)
        if (!priorBySha.has(frameHash)) priorBySha.set(frameHash, recItem)
        const tags = []
        if (catalogRow === undefined) tags.push('off-index: sampled but never nominated')
        if (row.snap_meta) tags.push(`snapped from requested_pts=${row.snap_meta.requested_pts} (delta=${row.snap_meta.snap_delta_ticks >= 0 ? '+' : ''}${row.snap_meta.snap_delta_ticks} ticks${row.snap_meta.equidistant_tie ? ', equidistant_tie' : ''})`)
        if (priorSamePts) tags.push(`active_recheck of ${priorSamePts.evidence_id}`)
        if (priorSamePx) tags.push(`identical pixels to ${priorSamePx.evidence_id} at pts=${priorSamePx.pts}`)
        lines.push(
          `${images.length}. ${seconds(row.seconds)}s pts=${row.pts} `
          + `time_base=${binding.manifest.time_base} source_frame=${row.source_frame} `
          + `${ref.width}x${ref.height} png_sha256=${frameHash.slice(0, 16)} `
          + `evidence_id=${evId}`
          + (tags.length ? ` (${tags.join('; ')})` : ''),
        )
      }

      for (const entry of offIndex) {
        const pseudo = {
          source_frame: entry.index,
          pts: entry.pts,
          seconds: entry.seconds,
        }
        const file = await nativeFrame(binding, config, pseudo, exec.signal)
        const buffer = await readFile(file)
        const ref = await attachPng(ctx, buffer, `frame_${entry.index}.png`)
        const { width, height } = binding.manifest.probe
        if (ref.width !== width || ref.height !== height) {
          throw new Error(
            `pts ${entry.pts} was normalized to ${ref.width}x${ref.height} instead of the `
            + `source ${width}x${height}; native delivery failed`,
          )
        }
        images.push(ref)
        const frameHash = createHash('sha256').update(buffer).digest('hex')
        const priorSamePts = priorByPts.get(entry.pts)
        const priorSamePx = !priorSamePts ? priorBySha.get(frameHash) : null
        const evId = evidenceId(sessionId, binding, { pts: entry.pts, png_sha256: frameHash })
        const recItem = {
          evidence_id: evId,
          seconds: entry.seconds,
          pts: entry.pts,
          requested_pts: entry.requested_pts ?? entry.pts,
          source_frame: entry.index,
          in_catalog: false,
          ...(entry.snap_meta ? { snap_alignment: entry.snap_meta } : {}),
          ...(priorSamePts ? { redelivered_active_recheck: true, recheck_of: priorSamePts.evidence_id } : {}),
          ...(priorSamePx ? { identical_pixels_different_pts: true, matching_pixel_evidence_id: priorSamePx.evidence_id, matching_pixel_pts: priorSamePx.pts } : {}),
          png_sha256: frameHash,
        }
        delivered.push(recItem)
        if (!priorBySha.has(frameHash)) priorBySha.set(frameHash, recItem)
        const tags = ['direct source PTS, outside the coarse index']
        if (entry.snap_meta) tags.push(`snapped from requested_pts=${entry.snap_meta.requested_pts} (delta=${entry.snap_meta.snap_delta_ticks >= 0 ? '+' : ''}${entry.snap_meta.snap_delta_ticks} ticks${entry.snap_meta.equidistant_tie ? ', equidistant_tie' : ''})`)
        if (priorSamePts) tags.push(`active_recheck of ${priorSamePts.evidence_id}`)
        if (priorSamePx) tags.push(`identical pixels to ${priorSamePx.evidence_id} at pts=${priorSamePx.pts}`)
        lines.push(
          `${images.length}. ${seconds(entry.seconds)}s pts=${entry.pts} `
          + `source_frame=${entry.index} ${ref.width}x${ref.height} `
          + `evidence_id=${evId} `
          + `(${tags.join('; ')})`,
        )
      }

      for (const refItem of reusedReferences) {
        lines.push(
          `[REUSED] ${seconds(refItem.seconds)}s pts=${refItem.pts} source_frame=${refItem.source_frame} `
          + `reuse evidence_id=${refItem.evidence_id} (already delivered; omit reuse_existing to force PNG re-delivery)`,
        )
      }

      for (const [i, frame] of delivered.entries()) {
        frame.attachment_sha256 = images[i].attachmentId.slice('sha256:'.length)
        frame.time_base = binding.manifest.time_base
        frame.presentation = 'native_rgb_png'
      }
      await assertSource(binding)
      const envelope = `Delivered ${images.length} original frame(s)`
        + `${reusedReferences.length ? ` (reused ${reusedReferences.length} prior reference(s))` : ''} at native `
        + `${binding.manifest.probe.width}x${binding.manifest.probe.height} `
        + `from source ${binding.manifest.video_sha256.slice(0, 16)}.\n`
        + `${lines.join('\n')}\n`
        + `${alignmentNotes.length ? `Alignments: ${JSON.stringify(alignmentNotes)}\n` : ''}`
        + `Observable need: ${reason}\n`
        + 'These are discrete samples; a gap between two frames is unobserved, not a transition.'
      await binding.ledger.append({
        at: new Date().toISOString(),
        event: 'delivery_request',
        video_sha256: binding.manifest.video_sha256,
        task_id: binding.taskId,
        reason,
        goal: binding.goal,
        snap_mode: snapMode,
        alignment_notes: alignmentNotes,
        reused_references: reusedReferences,
        requested: wanted.length + offIndex.length,
        delivered: images.length,
        frames: delivered,
        images_delivered: images.length,
        state: images.length || reusedReferences.length ? 'delivered' : 'empty',
      })
      return {
        delivered: images.length,
        envelope,
        images: images.map((ref) => ({
          attachmentId: ref.attachmentId,
          mediaType: ref.mediaType,
          bytes: ref.bytes,
          width: ref.width,
          height: ref.height,
          ...(ref.name === undefined ? {} : { name: ref.name }),
        })),
      }
    },
  })

  register({
    name: 'source_resample',
    description:
      'Re-decode the original video over a chosen interval and deliver evenly spaced native frames. '
      + 'Use it where the index is too sparse or has no frame where the observation needs one. '
      + 'Frames come from the source file, never from earlier output.',
    parameters: {
      type: 'object',
      properties: {
        start: { type: 'number', description: 'Interval start in source seconds.' },
        end: { type: 'number', description: 'Interval end in source seconds; must be after start.' },
        count: { type: 'integer', description: config.integration !== false && config.denseResample !== false
          ? 'Number of evenly spaced requests, paginated as needed. Defaults to 4.' : 'Frames to return, 1 to 8. Defaults to 4.' },
        ...(config.integration !== false && config.denseResample !== false ? {
          fps: { type: 'number', description: 'Requested sampling density in frames per second. Mutually exclusive with count.' },
          cursor: { type: 'integer', description: 'Use the returned next_cursor for the same range and sampling inputs.' },
          page_size: { type: 'integer', description: 'Transport page width of 1–8 originals. No cumulative limit.' },
        } : {}),
        allow_duplicates: { type: 'boolean', description: 'When true, re-attach native PNGs even for source PTS already delivered in this session (use if earlier attachments left context or for active recheck). Default false reuses existing ev-* references on exact same-PTS overlaps.' },
        reason: { type: 'string', description: 'What this resample is meant to establish.' },
      },
      required: ['start', 'end', 'reason'],
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          delivered: { type: 'integer' },
          envelope: { type: 'string' },
          images: imageArraySchema,
        },
        required: ['delivered', 'envelope', 'images'],
      },
      render: (_args, value) => {
        const blocks = [{ type: 'text', text: value.envelope }]
        for (const image of value.images) blocks.push(imageBlock(image))
        return blocks
      },
    },
    async execute(args, exec) {
      const binding = bindingFor(exec)
      await assertSource(binding)
      const reason = String(args?.reason ?? '').trim()
      if (reason.length < 8) throw new Error('state what this resample is meant to establish')
      const sessionId = exec.agent?.id
      await assertImageCapableRoute(ctx, exec)
      if (config?.purposeGate !== false) await requirePurpose(binding)

      if (!Number.isFinite(Number(args?.start)) || !Number.isFinite(Number(args?.end))) {
        throw new Error('start and end must be finite numbers of source seconds')
      }
      const { lo, hi } = selection(binding, args.start, args.end)
      if (!(hi > lo)) throw new Error('end must be greater than start inside the video')
      const timeline = await sourceTimeline(binding, config, exec.signal)
      const extended = config.integration !== false && config.denseResample !== false
      const cursor = extended ? args.cursor ?? 0 : 0
      if (!Number.isSafeInteger(cursor) || cursor < 0) throw new Error('cursor must be a nonnegative integer.')
      const pageSize = extended ? Math.max(1, Math.min(8, args.page_size ?? 8)) : 8
      const inRange = timeline.filter((f) => lo <= f.seconds && f.seconds <= hi)
      const requestedRate = extended ? args.fps : undefined
      let chosen, total
      if (requestedRate !== undefined) {
        if (!Number.isFinite(requestedRate) || requestedRate <= 0 || args.count !== undefined) throw new Error('Use a positive fps or count, not both.')
        const interval = 1 / requestedRate
        let tick = lo
        const distinct = []
        for (const frame of inRange) {
          if (frame.seconds + 1e-9 < tick) continue
          distinct.push({ frame, requested: tick })
          tick = lo + (Math.floor((frame.seconds - lo + 1e-9) / interval) + 1) * interval
        }
        total = distinct.length
        chosen = distinct.slice(cursor, cursor + pageSize)
      } else {
        const count = extended ? args.count ?? 4 : Math.max(1, Math.min(8, args.count ?? 4))
        if (!Number.isSafeInteger(count) || count < 1) throw new Error('count must be a positive safe integer.')
        total = inRange.length ? count : 0
        chosen = Array.from({ length: Math.max(0, Math.min(pageSize, total - cursor)) }, (_, i) => {
          const requested = count === 1 ? (lo + hi) / 2 : lo + (hi - lo) * (cursor + i) / (count - 1)
          return { requested, frame: nearestFrame(inRange, requested) }
        })
      }
      const nextCursor = cursor + chosen.length < total && chosen.length ? cursor + chosen.length : null

      const allowDuplicates = args?.allow_duplicates === true || args?.force_redeliver === true || config?.dedupBatchSampling === false
      const priorRecords = await binding.ledger.read()
      const priorEv = listEvidence(priorRecords, binding.manifest.video_sha256)
      const priorByPts = new Map(priorEv.map((e) => [e.pts, e]))
      const priorBySha = new Map()
      for (const e of priorEv) {
        if (e.png_sha256 && !priorBySha.has(e.png_sha256)) priorBySha.set(e.png_sha256, e)
      }

      const images = []
      const lines = []
      const delivered = []
      const reused = []
      const pageSeenPts = new Set()
      const toDecode = []
      for (const item of chosen) {
        if (!allowDuplicates && pageSeenPts.has(item.frame.pts)) {
          reused.push({ pts: item.frame.pts, seconds: item.frame.seconds, requested_seconds: item.requested, reason: 'duplicate_pts_within_page' })
          lines.push(`[SKIP_INTRA_PAGE_DUP] ${seconds(item.frame.seconds)}s pts=${item.frame.pts} (already in this page; requested ${seconds(item.requested)}s)`)
          continue
        }
        pageSeenPts.add(item.frame.pts)
        const existing = priorByPts.get(item.frame.pts)
        if (existing && !allowDuplicates) {
          reused.push({
            evidence_id: existing.evidence_id,
            pts: item.frame.pts,
            seconds: item.frame.seconds,
            source_frame: item.frame.index,
            requested_seconds: item.requested,
            reason: 'already_delivered_same_pts',
          })
          lines.push(
            `[REUSED] ${seconds(item.frame.seconds)}s pts=${item.frame.pts} source_frame=${item.frame.index} `
            + `reuse evidence_id=${existing.evidence_id} (already delivered; pass allow_duplicates=true to force PNG re-delivery) `
            + `(requested ${seconds(item.requested)}s)`,
          )
          continue
        }
        toDecode.push({ ...item, existing })
      }

      const nominated = new Set(binding.manifest.pool.filter((r) => r.in_catalog).map((r) => r.pts))
      const targets = toDecode.length
        ? await nativeBatch(binding, config, toDecode.map(({ frame }) => ({ source_frame: frame.index })), exec.signal)
        : []
      for (const [i, { frame, requested, existing }] of toDecode.entries()) {
        const target = targets[i]
        const buffer = await readFile(target)
        const ref = await attachPng(ctx, buffer, `resample_${frame.seconds.toFixed(3)}.png`)
        images.push(ref)
        const frameHash = createHash('sha256').update(buffer).digest('hex')
        const priorSamePx = !existing ? priorBySha.get(frameHash) : null
        const evId = evidenceId(sessionId, binding, { pts: frame.pts, png_sha256: frameHash })
        const recItem = {
          evidence_id: evId,
          requested_seconds: requested,
          source_frame: frame.index,
          pts: frame.pts,
          seconds: frame.seconds,
          time_base: binding.manifest.time_base,
          in_catalog: nominated.has(frame.pts),
          ...(binding.manifest.analysis_status === 'uncomputed' ? { nomination_status: 'uncomputed' } : {}),
          ...(existing ? { redelivered_explicit: true, redelivery_of: existing.evidence_id } : {}),
          ...(priorSamePx ? { identical_pixels_different_pts: true, matching_pixel_evidence_id: priorSamePx.evidence_id, matching_pixel_pts: priorSamePx.pts } : {}),
          png_sha256: frameHash,
          attachment_sha256: ref.attachmentId.slice('sha256:'.length),
          presentation: 'native_rgb_png',
        }
        delivered.push(recItem)
        if (!priorBySha.has(frameHash)) priorBySha.set(frameHash, recItem)
        const tags = [`requested ${seconds(requested)}s`]
        if (existing) tags.push(`redelivered_explicit allow_duplicates=true of ${existing.evidence_id}`)
        if (priorSamePx) tags.push(`identical pixels to ${priorSamePx.evidence_id} at different pts=${priorSamePx.pts}`)
        lines.push(
          `${images.length}. ${seconds(frame.seconds)}s pts=${frame.pts} `
          + `source_frame=${frame.index} ${ref.width}x${ref.height} `
          + `evidence_id=${evId} `
          + `(${tags.join('; ')})`,
        )
      }

      const envelope = `Resampled ${seconds(lo)}-${seconds(hi)}s of the original video: `
        + `${images.length} newly attached frame(s)`
        + `${reused.length ? `, ${reused.length} reused prior reference(s)` : ''} at ${binding.manifest.probe.width}x`
        + `${binding.manifest.probe.height}.\n${lines.join('\n')}\nPurpose: ${reason}\n`
        + `Result page ${cursor} of ${total}; next_cursor=${nextCursor ?? 'none'}. `
        + 'Each line gives exact delivered source frame, reused references if any, and gaps between returned frames remain unobserved.'
      await assertSource(binding)
      await binding.ledger.append({
        at: new Date().toISOString(),
        event: 'source_resample',
        video_sha256: binding.manifest.video_sha256,
        task_id: binding.taskId,
        reason,
        goal: binding.goal,
        range: [lo, hi],
        resample: { requested_fps: requestedRate ?? null, requested_count: args.count ?? null, cursor, page_size: pageSize, total, next_cursor: nextCursor, allow_duplicates: allowDuplicates },
        reused_references: reused,
        frames: delivered,
        delivered: images.length,
        reused: reused.length,
        images_delivered: images.length,
        state: 'delivered',
      })
      return {
        delivered: images.length,
        envelope,
        images: images.map((ref) => ({
          attachmentId: ref.attachmentId,
          mediaType: ref.mediaType,
          bytes: ref.bytes,
          width: ref.width,
          height: ref.height,
          ...(ref.name === undefined ? {} : { name: ref.name }),
        })),
      }
    },
  })
}
