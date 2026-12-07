import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { processLocksAvailable, withProcessLock } from './process_lock.js'

const ALL_DIMENSIONS = ['D1', 'D2', 'D3', 'D4', 'D5', 'D6']
const readJson = async path => JSON.parse(await readFile(path, 'utf8'))

export function demandSource(binding) {
  if (binding.manifest.analysis_status !== 'uncomputed') return {}
  const root = dirname(binding.manifest.catalog_path)
  return { clock_path: join(root, 'clock.json'), demand_cache_dir: join(root, 'computation-units') }
}

export function ptsRange(binding, lo, hi) {
  // Resolve inclusive seconds against the actual clock, including a request between frames.
  const pool = binding.manifest.pool
  const [n, d] = binding.manifest.time_base.split('/').map(Number)
  const lower = pool.find(r => r.seconds >= lo)
  const upper = pool.findLast(r => r.seconds <= hi)
  const first = lower?.seconds === lo ? lower.pts : Math.ceil(lo * d / n - 1e-8)
  const last = upper?.seconds === hi ? upper.pts : Math.floor(hi * d / n + 1e-8)
  if (first <= last) return [first, last]
  return null
}

export function compactCoverage(receipt) {
  return Object.fromEntries(Object.entries(receipt).map(([key, data]) => {
    const { requested_pts, output_pts, support_pts, comparison_roots, ...fields } = data.coverage
    return [key, { ...fields, requested_pts, evaluated_source_count: output_pts.length,
      support_address_count: support_pts.length,
      support_bounds_pts: support_pts.length ? [support_pts[0], support_pts.at(-1)] : null,
      ...(comparison_roots ? { comparison_root_count: comparison_roots.length } : {}),
      computation: data.stage_counts ?? {},
    }]
  }))
}

export async function resolveDemand(binding, plan, { config, signal, bridge, catalogIndex }) {
  const source = demandSource(binding)
  if (!source.clock_path) return binding
  const manifest = binding.manifest
  const disabled = manifest.disabled_dimensions
  const dimensions = ALL_DIMENSIONS.filter(d => (plan.dimensions === true || (Array.isArray(plan.dimensions) && plan.dimensions.includes(d))) && !disabled.includes(d))
  const enabled = manifest.enabled_relations
  const relations = [...new Set(plan.relations ?? [])].filter(r => enabled.includes(r)).sort()
  if ((!dimensions.length && !relations.length && !plan.wave) || plan.bounds === null) return binding

  await plan.verify?.(binding)
  const capabilityOnly = config.demandScope === 'capability'
  const bounds = capabilityOnly ? undefined : plan.bounds
  const rankingScope = plan.roi && plan.rankingScope !== 'global_filtered' ? 'roi_local' : 'global_filtered'
  const relationSpatialMode = plan.relationSpatialMode === 'guarded_roi' ? 'guarded_roi' : 'global'
  const includeRoiInSpec = Boolean(plan.roi && !capabilityOnly && (rankingScope === 'roi_local' || (relations.length && relationSpatialMode === 'guarded_roi')))
  const spec = {
    dimensions,
    relations,
    bounds_pts: bounds,
    wave: Boolean(plan.wave),
    analysis_rasters: Boolean(plan.rasters),
    ...(plan.lazyAnalysis ? { lazy_analysis: true } : {}),
    ...(config.isi02FeatureStorage ? { feature_storage: config.isi02FeatureStorage } : {}),
    ...(includeRoiInSpec ? {
      roi: plan.roi,
      ranking_scope: rankingScope,
      ...(relations.length && relationSpatialMode !== 'global' ? { relation_spatial_mode: relationSpatialMode } : {}),
    } : {}),
  }
  // The B control reuses repeated capability requests, with separate working
  // sets per capability so cross-capability roots are measured independently.
  if (capabilityOnly) source.demand_cache_dir = join(source.demand_cache_dir, 'capability', [
    dimensions.join('-') || 'no-dimensions', relations.join('-') || 'no-relations',
  ].join('_'))
  const digest = createHash('sha256').update(JSON.stringify([spec, capabilityOnly])).digest('hex')
  const root = dirname(manifest.catalog_path)
  const folder = join(root, 'requests', digest)
  const complete = join(folder, 'complete.json')
  const lookup = async () => readJson(complete).catch(err => {
    if (err.code === 'ENOENT') return null
    throw err
  })
  const build = async () => {
    const prior = await lookup()
    if (prior) return { receipt: prior, hit: true }
    await mkdir(dirname(folder), { recursive: true })
    const pending = join(dirname(folder), `pending-${randomUUID()}`)
    try {
      await bridge('demand_compute', {
        ...source, ...spec, video: manifest.video_path, manifest_path: join(root, 'manifest.json'), out: pending,
      }, signal)
      try {
        await rename(pending, folder)
      } catch (err) {
        const raced = await lookup()
        if (!raced) throw err
        return { receipt: raced, hit: true }
      }
      return { receipt: await lookup(), hit: false }
    } finally {
      await rm(pending, { recursive: true, force: true })
    }
  }
  // All requests on this source can publish independent units under one writer lock.
  // Completed decisions are immutable and can be read without a worker.
  const saved = await lookup()
  if (plan.lookupOnly && !saved) return binding
  const { receipt, hit } = saved ? { receipt: saved, hit: true }
    : (config.processLocks !== false && processLocksAvailable
      ? await withProcessLock(dirname(root), `demand:${root}`, build, signal) : await build())
  const catalog = receipt.catalogue ? await readJson(join(folder, 'catalog.json')) : binding.catalog
  const nominated = new Set(catalog.frames.map(r => r.frame_id))
  const hasCatalog = Boolean(receipt.catalogue)
  const relationEvidence = receipt.relations ? await readJson(join(folder, 'routes.json')) : binding.relationEvidence
  return {
    ...binding,
    demand: { cache_hit: hit, receipt, coverage: compactCoverage(receipt),
      ...(spec.lazy_analysis ? { analysisRasters: source.demand_cache_dir } : {}),
      manifest_path: join(folder, 'manifest.json'),
      ...(receipt.relations ? { routes_path: join(folder, 'routes.json') } : {}) },
    manifest: hasCatalog ? {
      ...manifest, catalog_path: join(folder, 'catalog.json'),
      native_cache_dir: manifest.native_cache_dir ?? join(root, 'native'),
      analysis_path: spec.analysis_rasters ? join(folder, 'analysis') : null,
      pool: manifest.pool.map(row => ({ ...row, in_catalog: nominated.has(row.frame_id) })),
    } : manifest,
    catalog,
    catalogByFrame: hasCatalog ? catalogIndex(catalog) : binding.catalogByFrame,
    wave: spec.wave ? await readJson(join(folder, 'wave.json')) : binding.wave,
    relationEvidence,
  }
}
