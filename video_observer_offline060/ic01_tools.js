/**
 * VisuReach IC-01 integrated tools:
 *   requirement_query   optional PrediLoom structured requirement retrieval & dynamic weights
 *   requirement_expand  on-demand scope-bound handle expansion
 *   evidence_views      read-only EvidenWeft multi-view catalog/route projections
 *   context_resample    context-bound A -> B cross-dimension / sparse / range resampling
 *   amr_scope           live scoped AMR time/space/nested refinement & optional DACF advisory
 *
 * All metadata/query/scope tools deliver ZERO images. Original frames are still
 * accessed solely via delivery_request / source_resample.
 */
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
export const IC01_BRIDGE = join(HERE, 'python', 'ic01_bridge.py')

const plainOutput = {
  schema: { type: 'object', additionalProperties: true },
  render: (_, value) => [{ type: 'text', text: JSON.stringify(value) }],
}

export async function runBridge(runPython, config, operation, payload, signal) {
  const dir = await mkdtemp(join(tmpdir(), 'visureach-ic01-'))
  const reqFile = join(dir, `${randomUUID()}.json`)
  try {
    await writeFile(
      reqFile,
      JSON.stringify({
        ...payload,
        ...(config.evidenweftPath ? { evidenweftPath: config.evidenweftPath } : {}),
        ...(config.prediloomPath ? { prediloomPath: config.prediloomPath } : {}),
      }),
      'utf8',
    )
    const { stdout } = await runPython(['-B', '-X', 'utf8', IC01_BRIDGE, operation, reqFile], signal)
    return JSON.parse(stdout)
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

export function installIc01Tools(tool, config, { bindingFor, assertSource, runPython }) {
  const sessionScopeId = (exec) => String(exec?.agent?.id ?? 'unbound').replace(/[^\w.-]/g, '_')

  tool(
    'requirement_query',
    'Optional PrediLoom structured capability requirement lookup. Accepts 1-3 attribute clauses (any/all, yes/no/unknown/not_needed), explicit exclusions, weights_for, and priorities. Returns ALL compatible capabilities with separate theoretical support and live measured weights. Never mandatory before calling tools; zero image delivery.',
    {
      questions: {
        type: 'array',
        description: 'Structured clauses: [{terms: ["D2", "D3"], operator: "any"|"all", answer: "yes"|"no"|"unknown"|"not_needed"}].',
        items: {
          type: 'object',
          properties: {
            terms: { type: 'array', items: { type: 'string' } },
            operator: { type: 'string', enum: ['any', 'all'] },
            answer: { type: 'string', enum: ['yes', 'no', 'unknown', 'not_needed'] },
          },
          required: ['terms', 'answer'],
        },
      },
      excluded: { type: 'array', items: { type: 'string' }, description: 'Attributes explicitly excluded.' },
      weights_for: { type: 'array', items: { type: 'string' }, description: 'Attributes to attach external measured weights for.' },
      priorities: { type: 'object', additionalProperties: { type: 'number' }, description: 'Optional utility weights (keys must be in weights_for).' },
      mode: { type: 'string', enum: ['progressive', 'full'], description: 'progressive (default compact summary + handles) or full.' },
      sort_by_priority: { type: 'boolean', description: 'Optional ranking hint only; never hides compatible options.' },
      suggest_questions: { type: 'boolean', description: 'Suggest 1-2 distinguishing questions without forcing singleton selection.' },
      include_live_weights: { type: 'boolean', description: 'Attach live observed counts from the currently open video (default true).' },
    },
    [],
    async (exec, args = {}) => {
      let manifestPath = null
      let catalogPath = null
      let routesPath = null
      let dataVersion = 'unbound'
      try {
        const b = bindingFor(exec)
        manifestPath = join(dirname(b.manifest.catalog_path), 'manifest.json')
        catalogPath = b.manifest.catalog_path
        const candidateRoutes = join(dirname(b.manifest.catalog_path), 'routes.json')
        routesPath = candidateRoutes
        dataVersion = b.manifest.video_sha256.slice(0, 12)
      } catch {
        // Optional even before opening a video.
      }
      return runBridge(
        runPython,
        config,
        'requirement_query',
        {
          form: {
            questions: args.questions ?? [],
            excluded: args.excluded ?? [],
            weights_for: args.weights_for ?? [],
            priorities: args.priorities ?? {},
          },
          mode: args.mode ?? 'progressive',
          sort_by_priority: Boolean(args.sort_by_priority),
          suggest_questions: Boolean(args.suggest_questions),
          include_live_weights: args.include_live_weights !== false,
          scope_id: sessionScopeId(exec),
          data_version: dataVersion,
          manifest_path: manifestPath,
          catalog_path: catalogPath,
          routes_path: routesPath,
        },
        exec.signal,
      )
    },
  )

  tool(
    'requirement_expand',
    'Expand a scope-bound handle returned by requirement_query into full capability details and optional live evidence references. Rejects stale, cross-session, or excluded handles. Zero image delivery.',
    {
      handle: { type: 'string', description: 'Exact scope-bound handle from requirement_query progressive output.' },
      questions: { type: 'array', items: { type: 'object', additionalProperties: true } },
      excluded: { type: 'array', items: { type: 'string' } },
      weights_for: { type: 'array', items: { type: 'string' } },
      priorities: { type: 'object', additionalProperties: { type: 'number' } },
      include_evidence: { type: 'boolean', description: 'Include external evidence references and counts (default false).' },
    },
    ['handle'],
    async (exec, args = {}) => {
      let manifestPath = null
      let catalogPath = null
      let routesPath = null
      let dataVersion = 'unbound'
      try {
        const b = bindingFor(exec)
        manifestPath = join(dirname(b.manifest.catalog_path), 'manifest.json')
        catalogPath = b.manifest.catalog_path
        routesPath = join(dirname(b.manifest.catalog_path), 'routes.json')
        dataVersion = b.manifest.video_sha256.slice(0, 12)
      } catch {
        // Unbound session version
      }
      return runBridge(
        runPython,
        config,
        'requirement_expand',
        {
          handle: args.handle,
          form: {
            questions: args.questions ?? [],
            excluded: args.excluded ?? [],
            weights_for: args.weights_for ?? [],
            priorities: args.priorities ?? {},
          },
          include_evidence: Boolean(args.include_evidence),
          include_live_weights: true,
          scope_id: sessionScopeId(exec),
          data_version: dataVersion,
          manifest_path: manifestPath,
          catalog_path: catalogPath,
          routes_path: routesPath,
        },
        exec.signal,
      )
    },
  )

  tool(
    'evidence_views',
    'Read-only multi-view projections over the open video catalog and relation routes (time, dimension, temporal_ranges, spatial, common_root, endpoints, evolution_orders, combined, or all). Zero image cost.',
    {
      view: {
        type: 'string',
        enum: ['all', 'time', 'dimension', 'temporal_ranges', 'spatial', 'common_root', 'endpoints', 'combined', 'evolution_orders'],
      },
      dimension: { type: 'string', enum: ['D1', 'D2', 'D3', 'D4', 'D5', 'D6'] },
      start_pts: { type: 'integer' },
      end_pts: { type: 'integer' },
      root: { type: 'string' },
    },
    [],
    async (exec, args = {}) => {
      const b = bindingFor(exec)
      await assertSource(b)
      return runBridge(
        runPython,
        config,
        'views',
        {
          catalog_path: b.manifest.catalog_path,
          manifest_path: join(dirname(b.manifest.catalog_path), 'manifest.json'),
          routes_path: join(dirname(b.manifest.catalog_path), 'routes.json'),
          view: args.view ?? 'all',
          dimension: args.dimension ?? null,
          start_pts: args.start_pts ?? null,
          end_pts: args.end_pts ?? null,
          root: args.root ?? null,
        },
        exec.signal,
      )
    },
  )

  tool(
    'context_resample',
    'Re-measure or cross-dimension resample target_dimension on an earlier context A (context_pts, bounds_pts, or source_dimension). Preserves original evidence, unknown (None) states, and fallback reference. Zero automatic image attachments.',
    {
      source_dimension: { type: 'string', enum: ['D1', 'D2', 'D3', 'D4', 'D5', 'D6'] },
      target_dimension: { type: 'string', enum: ['D1', 'D2', 'D3', 'D4', 'D5', 'D6'] },
      context_pts: { type: 'array', items: { type: 'integer' }, description: 'Explicit source PTS subset from step A.' },
      bounds_pts: { type: 'array', items: { type: 'integer' }, description: 'Inclusive [lo_pts, hi_pts] source interval.' },
      max_gap_s: { type: 'number', description: 'Optional neighborhood time-gap threshold in seconds.' },
      previous_result: { type: 'object', additionalProperties: true, description: 'Optional step A summary preserved for fallback.' },
    },
    ['target_dimension'],
    async (exec, args = {}) => {
      const b = bindingFor(exec)
      await assertSource(b)
      const res = await runBridge(
        runPython,
        config,
        'resample',
        {
          video: b.manifest.video_path,
          context_pts: args.context_pts ?? null,
          bounds_pts: args.bounds_pts ?? null,
          source_dimension: args.source_dimension ?? null,
          target_dimension: args.target_dimension,
          max_gap_s: args.max_gap_s ?? null,
          previous_result: args.previous_result ?? null,
        },
        exec.signal,
      )
      await b.ledger.append({
        at: new Date().toISOString(),
        event: 'context_resample',
        video_sha256: b.manifest.video_sha256,
        source_dimension: args.source_dimension ?? null,
        target_dimension: args.target_dimension,
        selected_pts_count: res.selected_pts?.length ?? 0,
      })
      return res
    },
  )

  tool(
    'amr_scope',
    'Run live AMR time/space/nested scope refinement over bounds_pts [lo, hi] and optional native ROI [x,y,w,h], with optional experimental DACF gap advisory. Returns exact source PTS candidates and calculation scope with zero automatic images.',
    {
      bounds_pts: { type: 'array', items: { type: 'integer' }, description: 'Two integer source PTS [lo_pts, hi_pts].' },
      roi: { type: 'array', items: { type: 'integer' }, description: 'Optional native [x, y, width, height].' },
      level: { type: 'string', enum: ['time', 'space', 'nested'] },
      scope_id: { type: 'string' },
      include_dacf_advisory: { type: 'boolean', description: 'Include experimental DACF cumulative-MAD gap proposal.' },
    },
    ['bounds_pts'],
    async (exec, args = {}) => {
      const b = bindingFor(exec)
      await assertSource(b)
      const res = await runBridge(
        runPython,
        config,
        'amr_scope',
        {
          video: b.manifest.video_path,
          bounds_pts: args.bounds_pts,
          roi: args.roi ?? null,
          level: args.level ?? 'time',
          scope_id: args.scope_id ?? 'amr-scope',
          include_dacf_advisory: Boolean(args.include_dacf_advisory),
          manifest_path: join(dirname(b.manifest.catalog_path), 'manifest.json'),
        },
        exec.signal,
      )
      await b.ledger.append({
        at: new Date().toISOString(),
        event: 'amr_scope',
        video_sha256: b.manifest.video_sha256,
        bounds_pts: args.bounds_pts,
        level: args.level ?? 'time',
        automatic_attachments: 0,
      })
      return res
    },
  )

  return plainOutput
}
