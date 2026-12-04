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

import { loadResult, saveResult } from './proof.js'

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

const sessions = new WeakMap()
function session(exec) {
  const key = exec.agent.session
  if (!sessions.has(key)) sessions.set(key, {id: randomUUID(), handles: new Map()})
  return sessions.get(key)
}
export const ic01ScopeId = (exec) => session(exec).id

export function installIc01Tools(tool, config, { bindingFor, assertSource, amr = null, runPython }) {
  async function source(exec) {
    let b
    try {
      b = bindingFor(exec)
    } catch {
      return {data_version: 'unbound'}
    }
    await assertSource(b)
    const root = dirname(b.manifest.catalog_path)
    return {
      video: b.manifest.video_path,
      manifest_path: join(root, 'manifest.json'),
      catalog_path: b.manifest.catalog_path,
      routes_path: join(root, 'routes.json'),
      data_version: `${b.manifest.video_sha256}-${b.manifest.runtime_key ?? 'classic'}`,
      runtime_key: b.manifest.runtime_key,
      disabled_dimensions: b.manifest.disabled_dimensions ?? [],
      enabled_relations: b.relationEvidence?.enabled ?? [],
    }
  }
  function form(args) {
    return {questions: args.questions ?? [], excluded: args.excluded ?? [],
      weights_for: args.weights_for ?? [], priorities: args.priorities ?? {}}
  }

  tool(
    'requirement_query',
    'Optional lookup of all compatible visual observation abilities. Query without conditions to read attribute definitions. Theoretical support, original-context weights, and inventory counts use separate fields. Zero image delivery.',
    {
      questions: { type: 'array', description: 'Clauses of at most three terms with any/all and yes/no/unknown/not_needed.',
        items: {type: 'object', properties: {
          terms: {type: 'array', items: {type: 'string'}},
          operator: {type: 'string', enum: ['any', 'all']},
          answer: {type: 'string', enum: ['yes', 'no', 'unknown', 'not_needed']},
        }, required: ['terms', 'answer']} },
      excluded: {type: 'array', items: {type: 'string'}},
      weights_for: {type: 'array', items: {type: 'string'}},
      priorities: {type: 'object', additionalProperties: {type: 'number'}},
      mode: {type: 'string', enum: ['progressive', 'full']},
      sort_by_priority: {type: 'boolean'},
      suggest_questions: {type: 'boolean'},
      include_live_weights: {type: 'boolean'},
      include_inventory_frequency: {type: 'boolean', description: 'Separate catalog and relation counts by unit.'},
      weight_carrier: {type: 'string', enum: ['D1', 'D2', 'D3', 'D4', 'D5', 'D6']},
      weight_bounds_pts: {type: 'array', items: {type: 'integer'}},
      weight_roi: {type: 'array', items: {type: 'integer'}, description: 'Optional native-pixel [x,y,width,height] evaluation domain.'},
    },
    [],
    async (exec, args = {}) => {
      const state = session(exec)
      const binding = await source(exec)
      const request = {...binding, form: form(args), mode: args.mode ?? 'progressive',
        scope_id: state.id, sort_by_priority: Boolean(args.sort_by_priority),
        suggest_questions: Boolean(args.suggest_questions), include_live_weights: args.include_live_weights !== false,
        include_inventory_frequency: args.include_inventory_frequency === true,
        weight_carrier: args.weight_carrier, weight_bounds_pts: args.weight_bounds_pts, weight_roi: args.weight_roi}
      const reply = await runBridge(runPython, config, 'requirement_query', request, exec.signal)
      for (const option of reply.compatible ?? []) {
        const issued = randomUUID()
        state.handles.set(issued, {request, internal: option.details})
        option.details = issued
      }
      return reply
    },
  )
  tool(
    'requirement_expand',
    'Expand a previously returned handle using the original form, source, and runtime binding. Evidence audit stays pageable via evidence_detail. Zero image delivery.',
    {
      handle: {type: 'string'},
      include_evidence: {type: 'boolean'},
    },
    ['handle'],
    async (exec, args = {}) => {
      const entry = session(exec).handles.get(args.handle)
      const binding = await source(exec)
      if (!entry || entry.request.data_version !== binding.data_version) {
        throw new Error('Expected a valid handle from the original session, source, and version.')
      }
      if (['questions','excluded','weights_for','priorities'].some(k =>
        Object.hasOwn(args,k) && JSON.stringify(args[k]) !== JSON.stringify(entry.request.form[k]))) {
        throw new Error('The original form is bound to this handle. Submit new criteria through requirement_query.')
      }
      const reply = await runBridge(runPython, config, 'requirement_expand', {
        ...entry.request, ...binding, handle: entry.internal, include_evidence: Boolean(args.include_evidence),
      }, exec.signal)
      if (reply.evidence && Object.keys(reply.evidence).length) {
        const b = bindingFor(exec)
        const result_ref = await saveResult(b, 'ic01_attribute_audit', {attributes: reply.evidence,
          data_version: binding.data_version, session_scope: ic01ScopeId(exec)})
        reply.evidence = {result_ref, attributes: Object.keys(reply.evidence)}
      }
      return reply
    },
  )

  tool(
    'evidence_views',
    'Read-only multi-view projections over the open video catalog and relation routes (time, dimension, temporal_ranges, spatial, common_root, endpoints, evolution_orders, combined, or all), with optional CR-05 retrieval ordering strategies. Zero image cost.',
    {
      view: {
        type: 'string',
        enum: ['all', 'time', 'dimension', 'temporal_ranges', 'spatial', 'common_root', 'endpoints', 'combined', 'evolution_orders'],
      },
      dimension: { type: 'string', enum: ['D1', 'D2', 'D3', 'D4', 'D5', 'D6'] },
      start_pts: { type: 'integer' },
      end_pts: { type: 'integer' },
      root: { type: 'string' },
      strategy: {
        type: 'string',
        enum: [
          'default',
          'cr05',
          'cr05_time',
          'cr05_dimension',
          'cr05_temporal_domain',
          'cr05_spatial',
          'cr05_common_root',
          'cr05_endpoints',
          'cr05_combined',
          'cr05_evolution_orders',
        ],
        description: 'Optional CR-05 ordering strategy (temporal domain, shared root, endpoints, etc.) without altering default views.',
      },
    },
    [],
    async (exec, args = {}) => {
      const b = bindingFor(exec)
      await assertSource(b)
      const binding = await source(exec)
      const full = await runBridge(runPython, config, 'views', {
        ...binding, view: args.view ?? 'all', dimension: args.dimension,
        start_pts: args.start_pts, end_pts: args.end_pts, root: args.root, strategy: args.strategy,
      }, exec.signal)
      const result_ref = await saveResult(b, 'ic01_view', {
        ...full, session_scope: ic01ScopeId(exec), data_version: binding.data_version,
      })
      const summary = v => {
        if (Array.isArray(v)) return {count: v.length, first: v.slice(0, 4)}
        if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).slice(0, 8).map(([k, n]) =>
          [k, Array.isArray(n) ? {count:n.length, first:n.slice(0, 2)}
            : (n && typeof n === 'object' ? {keys: Object.keys(n).length} : n)]))
        return v
      }
      const {views, data, cr05_orders, cr05_evolution_orders, ordered_pts, ...metadata} = full
      return {
        ...metadata,
        result_ref,
        ...(ordered_pts ? { ordered_pts_count: ordered_pts.length, ordered_pts: ordered_pts.slice(0, 32) } : {}),
        ...(cr05_orders ? { cr05_orders: summary(cr05_orders) } : {}),
        ...(cr05_evolution_orders ? { cr05_evolution_orders: summary(cr05_evolution_orders) } : {}),
        ...(views ? {
          views: Object.fromEntries(Object.entries(views).map(([name, v]) => [name, summary(v)])),
        } : { data: summary(data) }),
      }

    },
  )

  tool(
    'reference_sample',
    'Optional CR-07 helper selecting peak change-center PTS and separated non-positive before/after reference PTS on native inventory. Delivers zero images and does not replace source_resample or delivery_request.',
    {
      dimension: { type: 'string', enum: ['D1', 'D2', 'D3', 'D4', 'D5', 'D6'], description: 'Target measured predicate dimension (default D2).' },
      max_centers: { type: 'integer', description: 'Maximum separated peak change centers (1..8, default 2).' },
      known_pts: { type: 'array', items: { type: 'integer' }, description: 'Optional source PTS already inspected/excluded from new centers.' },
      bounds_pts: { type: 'array', items: { type: 'integer' }, description: 'Optional [lo_pts, hi_pts] restriction.' },
    },
    [],
    async (exec, args = {}) => {
      const b = bindingFor(exec)
      await assertSource(b)
      const binding = await source(exec)
      const full = await runBridge(runPython, config, 'reference_sample', {
        ...binding,
        dimension: args.dimension ?? 'D2',
        max_centers: args.max_centers ?? 2,
        known_pts: args.known_pts ?? [],
        bounds_pts: args.bounds_pts,
      }, exec.signal)
      const result_ref = await saveResult(b, 'ic01_reference_sample', {
        ...full, session_scope: ic01ScopeId(exec), data_version: binding.data_version,
      })
      await b.ledger.append({
        at: new Date().toISOString(),
        event: 'reference_sample',
        video_sha256: b.manifest.video_sha256,
        dimension: full.dimension,
        change_centers: full.change_centers,
        sequence_count: full.sequence.length,
        automatic_attachments: 0,
        result_ref,
      })
      return { ...full, result_ref }
    },
  )

  tool(
    'context_resample',
    'Select A nomination intersection, B full-context predicate, C sparse true-clock recomputation, or D scoped native investigation. Use previous_result_ref to actually continue its qualifying set. Inspect full results with evidence_detail. No images.',
    {
      mode: {type: 'string', enum: ['A','B','C','D']},
      source_dimension: {type: 'string', enum: ['D1','D2','D3','D4','D5','D6']},
      target_dimension: {type: 'string', enum: ['D1','D2','D3','D4','D5','D6']},
      context_pts: {type: 'array', items: {type: 'integer'}},
      bounds_pts: {type: 'array', items: {type: 'integer'}},
      roi: {type: 'array', items: {type: 'integer'}},
      max_gap_s: {type: 'number', description: 'Only mode C. Maximum real gap in seconds.'},
      previous_result_ref: {type: 'string', description: 'Prior context_resample result_ref in this session and source.'},
    },
    ['target_dimension'],
    async (exec, args = {}) => {
      const b = bindingFor(exec)
      const binding = await source(exec)
      if (args.previous_result != null) throw new Error('Use previous_result_ref; an inline snapshot cannot bind a new calculation.')
      let previous
      if (args.previous_result_ref) {
        const stored = await loadResult(b, args.previous_result_ref)
        if (stored.channel !== 'ic01_resample' || stored.data.data_version !== binding.data_version
            || stored.data.session_scope !== session(exec).id) {
          throw new Error('Use a previous result_ref from this session, source, and runtime version.')
        }
        previous = {source_sha256: stored.data.source_sha256, time_base: stored.data.time_base,
          positive_pts: stored.data.positive_pts, bounds_pts: stored.data.bounds_pts, roi: stored.data.roi}
      }
      const res = await runBridge(runPython, config, 'resample', {
        ...binding, mode: args.mode ?? 'C', context_pts: args.context_pts, bounds_pts: args.bounds_pts,
        source_dimension: args.source_dimension, target_dimension: args.target_dimension, max_gap_s: args.max_gap_s,
        roi: args.roi, previous_result: previous,
      }, exec.signal)
      const result_ref = await saveResult(b, 'ic01_resample', {...res, data_version: binding.data_version,
          previous_result_ref: args.previous_result_ref ?? null, session_scope: session(exec).id})
      await b.ledger.append({at: new Date().toISOString(), event: 'context_resample',
        video_sha256: b.manifest.video_sha256, mode: res.mode,
        target_dimension: args.target_dimension, result_ref, selected_pts_count: res.selected_pts.length})
      const {points, schedules, ...summary} = res
      for (const k of ['carrier_pts','selected_pts','positive_pts','unknown_pts','failed_pts','retained_pts','new_pts']) {
        summary[k + '_count'] = summary[k].length
        summary[k] = summary[k].slice(0,32)
      }
      return {...summary, result_ref, previous_result_ref: args.previous_result_ref ?? null}
    },
  )

  tool(
    'amr_scope',
    'Scope or attach an AMR tree node over time/space bounds with optional experimental DACF gap advice, and optionally trigger child refinement.',
    {
      bounds_pts: { type: 'array', items: { type: 'integer' }, description: 'Two integer source PTS [lo_pts, hi_pts].' },
      roi: { type: 'array', items: { type: 'integer' }, description: 'Optional native [x, y, width, height].' },
      level: { type: 'string', enum: ['time', 'space', 'nested'] },
      scope_id: { type: 'string' },
      include_dacf_advisory: { type: 'boolean', description: 'Include experimental DACF cumulative-MAD gap proposal.' },
      execute_measurement: { type: 'boolean', description: 'Execute real child AMR refinement measurement inside the scoped node (0 images).' },
      reason: { type: 'string', description: 'Observation purpose when execute_measurement is true.' },
    },
    ['bounds_pts'],
    async (exec, args = {}) => {
      const b = bindingFor(exec)
      const binding = await source(exec)
      const res = await runBridge(
        runPython,
        config,
        'amr_scope',
        {
          ...binding,
          bounds_pts: args.bounds_pts,
          roi: args.roi ?? null,
          level: args.level ?? 'time',
          scope_id: args.scope_id ?? 'amr-scope',
          include_dacf_advisory: Boolean(args.include_dacf_advisory),
          manifest_path: join(dirname(b.manifest.catalog_path), 'manifest.json'),
        },
        exec.signal,
      )
      let amrNodeId = null
      let refinement = null
      if (amr) {
        const attached = await amr.ensureScopeNode(exec, {
          bounds_pts: args.bounds_pts,
          roi: args.roi ?? null,
          scope_id: args.scope_id ?? null,
        })
        amrNodeId = attached.node.id
        if (args.execute_measurement) {
          const levelMode = args.level === 'space' ? 'space' : 'time'
          refinement = await amr.refineNode(exec, {
            node_id: amrNodeId,
            mode: levelMode,
            ...(levelMode === 'space' ? { native_xywh: args.roi, pts: args.bounds_pts } : {}),
            reason: args.reason || 'Scoped AMR child measurement from amr_scope.',
          })
          if (args.level === 'nested' && args.roi && refinement.summary?.children?.[0]?.id) {
            const nestedChild = await amr.refineNode(exec, {
              node_id: refinement.summary.children[0].id,
              mode: 'space',
              native_xywh: args.roi,
              pts: args.bounds_pts,
              reason: args.reason || 'Nested spatial refinement inside scoped AMR time child.',
            })
            refinement = { temporal: refinement.summary, nested_spatial: nestedChild.summary }
          }
        }
      }
      await b.ledger.append({
        at: new Date().toISOString(),
        event: 'amr_scope',
        video_sha256: b.manifest.video_sha256,
        bounds_pts: args.bounds_pts,
        level: args.level ?? 'time',
        amr_node_id: amrNodeId,
        automatic_attachments: 0,
      })
      const result_ref = await saveResult(b, 'ic01_scope', {
        ...res,
        amr_node_id: amrNodeId,
        ...(refinement ? { refinement } : {}),
        session_scope: ic01ScopeId(exec),
        data_version: binding.data_version,
      })
      const {candidate_frames, candidate_pts, ...scope} = res.amr
      return {
        result_ref,
        amr: {
          ...scope,
          candidate_pts: candidate_pts.slice(0, 32),
          candidate_count: candidate_pts.length,
          ...(amrNodeId ? { amr_node_id: amrNodeId } : {}),
          measurement_status: refinement ? 'measured_with_child_nodes' : 'scope_registered_use_amr_refine',
        },
        ...(refinement ? { refinement } : {}),
        ...(res.dacf_advisory ? {
          dacf_advisory: {
            status: res.dacf_advisory.status,
            scope_bounds_pts: res.dacf_advisory.scope_bounds_pts,
            native_roi: res.dacf_advisory.native_roi,
            advisory_only: true,
          },
        } : {}),
      }
    },
  )

  if (amr) amr.installTools(tool)

  return plainOutput
}
