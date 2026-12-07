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
import { demandSource } from './demand.js'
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

function validateNativeRoi(binding, roi, minEdge) {
  const { width, height } = binding.manifest.probe
  if (!Array.isArray(roi) || roi.length !== 4 || !roi.every(Number.isSafeInteger)
      || roi[0] < 0 || roi[1] < 0 || roi[2] < minEdge || roi[3] < minEdge
      || roi[0] + roi[2] > width || roi[1] + roi[3] > height) {
    throw new Error(`roi must be integer [x,y,width,height] inside ${width}x${height} with width,height >= ${minEdge}.`)
  }
}

const sessions = new WeakMap()
function session(exec) {
  const key = exec.agent.session
  if (!sessions.has(key)) sessions.set(key, {id: randomUUID(), handles: new Map()})
  return sessions.get(key)
}
export const ic01ScopeId = (exec) => session(exec).id

export function installIc01Tools(tool, config, { bindingFor, assertSource, prepare, selection, ptsRange, evidence, readComputedScope, amr = null, runPython }) {
  async function source(exec, prepared) {
    let b
    try {
      b = prepared ?? bindingFor(exec)
    } catch {
      return {data_version: 'unbound'}
    }
    await assertSource(b)
    const base = bindingFor(exec)
    const root = dirname(base.manifest.catalog_path)
    return {
      video: b.manifest.video_path,
      ...demandSource(base),
      manifest_path: b.demand?.manifest_path ?? join(root, 'manifest.json'),
      catalog_path: b.manifest.catalog_path,
      routes_path: b.demand?.routes_path ?? join(root, 'routes.json'),
      data_version: `${b.manifest.video_sha256}-${b.manifest.runtime_key ?? 'classic'}`,
      runtime_key: b.manifest.runtime_key,
      disabled_dimensions: b.manifest.disabled_dimensions ?? [],
      enabled_relations: base.manifest.enabled_relations ?? b.relationEvidence?.enabled ?? [],
    }
  }
  function form(args) {
    return {questions: args.questions ?? [], excluded: args.excluded ?? [],
      weights_for: args.weights_for ?? [], priorities: args.priorities ?? {}}
  }

  const TOOL_CAPABILITY = {
    wave_query: 'multidimensional_evidence.wave',
    evidence_views: 'multidimensional_evidence.views',
    evidence_routes: 'spatial_relation_evidence.evidence_graph_links',
    relation_figure2: 'spatial_relation_evidence.figure_graph',
    context_resample: 'multidimensional_evidence.d1',
    reference_sample: 'multidimensional_evidence.reference_sample',
    amr_query: 'scope_refinement.amr_tree_query',
    amr_scope: 'scope_refinement.amr_tree_query',
    amr_refine: 'scope_refinement.amr_time_space_refine',
    visual_compare: 'spatial_relation_evidence.pair_measurement',
    compare_object_views: 'spatial_relation_evidence.local_roi_comparison',
    evidence_graph: 'spatial_relation_evidence.object_relation_graph',
    state_chain: 'spatial_relation_evidence.state_chain',
    evidence_detail: 'scope_refinement.stored_result_detail',
    evidence_crop: 'original_access.localized_crop',
    evidence_view_pack: 'original_access.localized_crop',
  }

  const PL_OPTION_CAPABILITIES = {
    catalog_search: ['multidimensional_evidence.catalog', 'multidimensional_evidence.wave'],
    evidence_views: ['multidimensional_evidence.views'],
    evidence_routes_local: ['spatial_relation_evidence.evidence_graph_links', 'spatial_relation_evidence.figure_graph'],
    evidence_routes_evolution: ['spatial_relation_evidence.discrete_relation_evolution', 'spatial_relation_evidence.evidence_graph_links'],
    context_resample: ['multidimensional_evidence.d1'],
    reference_sample: ['multidimensional_evidence.reference_sample'],
    amr_scope: ['scope_refinement.amr_tree_query', 'scope_refinement.amr_time_space_refine'],
    delivery_request: ['original_access.direct_pts_delivery'],
    source_resample: ['original_access.interval_resample'],
    visual_compare: ['spatial_relation_evidence.pair_measurement', 'spatial_relation_evidence.local_roi_comparison'],
    observation_ledger: ['observation_ledger'],
  }

  tool(
    'requirement_query',
    'Match your current information need (without needing internal tool/algorithm names) to ALL compatible visual observation abilities & capability IDs. Query {} first for 29 attributes (including 7 need attributes: local_change_detection, spatial_context_support, temporal_evolution_tracking, hierarchical_refinement, separated_reference_candidates, ordered_retrieval_views, pixel_level_verification). Theoretical support, original-context weights (measure_weights=true), and inventory counts use separate fields. Optional; zero image delivery.',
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
      measure_weights: {type: 'boolean', description: 'Explicitly measure requested attribute predicates on one concrete weight_carrier. Otherwise use existing measurements or report unknown.'},
      include_inventory_frequency: {type: 'boolean', description: 'Separate catalog and relation counts by unit.'},
      weight_carrier: {type: 'string', enum: ['D1', 'D2', 'D3', 'D4', 'D5', 'D6']},
      weight_bounds_pts: {type: 'array', items: {type: 'integer'}},
      weight_roi: {type: 'array', items: {type: 'integer'}, description: 'Optional native-pixel [x,y,width,height] evaluation domain.'},
    },
    [],
    async (exec, args = {}) => {
      const state = session(exec)
      let binding = await source(exec)
      if (binding.clock_path && args.include_live_weights !== false && args.weights_for?.length && (args.measure_weights || args.weight_carrier)) {
        if (!args.weight_carrier) throw new Error('Select a concrete weight_carrier to measure weights.')
        const b = bindingFor(exec)
        if (b.manifest.disabled_dimensions.includes(args.weight_carrier)) throw new Error('The requested weight carrier is disabled.')
        const scoped = await prepare(b, {dimensions: [args.weight_carrier], bounds: args.weight_bounds_pts,
          lookupOnly: !args.measure_weights}, exec.signal)
        binding = { ...(await source(exec, scoped)), weight_catalogue_ready: Boolean(scoped.demand) }
      }
      const request = {...binding, form: form(args), mode: args.mode ?? 'progressive',
        scope_id: state.id, sort_by_priority: Boolean(args.sort_by_priority),
        suggest_questions: Boolean(args.suggest_questions), include_live_weights: args.include_live_weights !== false,
        include_inventory_frequency: args.include_inventory_frequency === true,
        measure_weights: args.measure_weights === true,
        weight_carrier: args.weight_carrier, weight_bounds_pts: args.weight_bounds_pts, weight_roi: args.weight_roi}
      const reply = await runBridge(runPython, config, 'requirement_query', request, exec.signal)
      const isDynamic = Boolean(config._deferredTools?.size)
      for (const option of reply.compatible ?? []) {
        const issued = randomUUID()
        state.handles.set(issued, {request, internal: option.details})
        option.details = issued
        const capIds = PL_OPTION_CAPABILITIES[option.id] ?? []
        const tools = option.methods ?? []
        const onDemandTools = isDynamic
          ? tools.filter((t) => config._deferredTools.has(t) && !config._isToolActive?.(exec, t))
          : []
        option.capability_ids = capIds
        option.tools = tools
        const targetCap = TOOL_CAPABILITY[onDemandTools[0]] || capIds[0]
        option.activation = onDemandTools.length
          ? {
              status: 'on_demand',
              deferred_tools: onDemandTools,
              activate_via: targetCap
                ? { tool: 'observer_guide', arguments: { capability: targetCap } }
                : { tool: 'observer_guide', arguments: { tool: onDemandTools[0] } },
            }
          : { status: 'active_in_session' }
      }
      reply.capability_discovery_bridge = {
        mode: isDynamic ? 'dynamic' : 'static',
        purpose: 'PrediLoom selects compatible capabilities from your stated information needs rather than requiring prior knowledge of internal algorithm names.',
        mandatory: false,
        next_step: isDynamic
          ? 'To unlock any on_demand capability in this session, call observer_guide with its capability_ids entry (or tool name); active_in_session tools can be called directly.'
          : 'All compatible tools above are already registered in this session and can be called directly.',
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
        ...entry.request, video: binding.video, handle: entry.internal, include_evidence: Boolean(args.include_evidence),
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
      const view = args.view ?? 'all'
      const bounds = [args.start_pts ?? b.manifest.pool[0].pts, args.end_pts ?? b.manifest.pool.at(-1).pts]
      const order = args.strategy && args.strategy !== 'default'
      const relations = ['all', 'combined'].includes(view) || args.strategy === 'cr05'
        ? ['R0','R1','R3','R4','E','spatial'] : view === 'spatial' ? ['spatial']
          : view === 'endpoints' ? ['R0','R1','R3','R4']
            : view === 'evolution_orders' || args.strategy === 'cr05_evolution_orders' ? ['E'] : []
      const dimensions = order && args.strategy !== 'cr05_evolution_orders' ? true
        : ['endpoints','evolution_orders'].includes(view) ? false : args.dimension ? [args.dimension] : true
      const scoped = await prepare(b, {dimensions, relations, bounds: order ? undefined : bounds}, exec.signal)
      const binding = await source(exec, scoped)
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
        ...(scoped.demand ? {computation: scoped.demand.coverage, computation_cache_hit: scoped.demand.cache_hit} : {}),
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
      const scoped = await prepare(b, {dimensions: ['D6'], bounds: args.bounds_pts}, exec.signal)
      const binding = await source(exec, scoped)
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
      let binding = await source(exec)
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
      const dimensions = [args.source_dimension, (args.mode === 'A' ? args.target_dimension : undefined)].filter(Boolean)
      if (dimensions.length) {
        const scoped = await prepare(b, {dimensions, bounds: args.bounds_pts ?? previous?.bounds_pts}, exec.signal)
        binding = await source(exec, scoped)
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
      const bounds = args.bounds_pts
      if (!Array.isArray(bounds) || bounds.length !== 2 || !bounds.every(Number.isSafeInteger)
          || bounds[0] >= bounds[1] || !bounds.every(pts => b.manifest.pool.some(row => row.pts === pts))) {
        throw new Error('AMR bounds_pts must match two ordered exact source PTS in this video.')
      }
      if (args.roi != null) validateNativeRoi(b, args.roi, 2)
      if (args.level != null && !['time', 'space', 'nested'].includes(args.level)) {
        throw new Error('Choose AMR level time, space or nested.')
      }
      await assertSource(b)
      const scoped = args.include_dacf_advisory ? await prepare(b, {dimensions: true}, exec.signal) : b
      const binding = await source(exec, scoped)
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

  tool(
    'observation_query',
    'Goal-oriented zero-image entry over the bound video without requiring internal dimension or algorithm names. Evaluates only the requested window/ROI on demand (never full D1-D6 by default), returning computed_scope, uncomputed_scope, candidates, already delivered evidence in range, and further_investigation routes. Supports any free-text goal/intent.',
    {
      goal: { type: 'string', description: 'Free-text observation question or target.' },
      intent: { type: 'string', description: 'Optional open intent hint (not limited to a fixed set; examples: change_screen, boundary_localization, motion_separation, relation_evolution, static_readout, or any phrase).' },
      start: { type: 'number', description: 'Optional window start in seconds.' },
      end: { type: 'number', description: 'Optional window end in seconds.' },
      bounds_pts: { type: 'array', items: { type: 'integer' }, description: 'Optional explicit [lo_pts, hi_pts] source range.' },
      roi: { type: 'array', items: { type: 'integer' }, description: 'Optional native [x, y, width, height] region filter.' },
      ranking_scope: { type: 'string', enum: ['roi_local', 'global_filtered'], description: 'Optional spatial ranking mode when roi is set: default "roi_local" computes guarded ROI with global registration and global area denominator (without out-of-ROI top-k crowding); pass "global_filtered" for full-frame global ranking filtered to ROI.' },
      relation_spatial_mode: { type: 'string', enum: ['global', 'guarded_roi'], description: 'Optional calculation domain for R0/R1/R3 when roi is set (default "global"; R4/E always preserve full-frame global context). Guarded ROI alters local feature quotas and never silently replaces global R0/R3.' },
      dimensions: { type: 'array', items: { type: 'string', enum: ['D1', 'D2', 'D3', 'D4', 'D5', 'D6'] }, description: 'Optional explicit dimensions; omit to let demand routing run minimal required capabilities.' },
      relations: { type: 'array', items: { type: 'string', enum: ['R0', 'R1', 'R3', 'R4', 'E', 'spatial'] }, description: 'Optional explicit relation families. Pass ONLY when querying pairwise object motion, point-pair distance separation, reference-plane compensation, or evolution; omit for simple state, color, text, or boundary change queries.' },
      known_pts: { type: 'array', items: { type: 'integer' }, description: 'Optional source PTS already inspected.' },
      lookup_only: { type: 'boolean', description: 'If true, read existing cached computations only without launching new computation.' },
      page_size: { type: 'integer', description: 'Max candidate rows to preview (1..24, default 8).' },
      order: { type: 'string', enum: ['earliest', 'latest'], description: 'Candidate order by exact source time.' },
    },
    [],
    async (exec, args = {}) => {
      const b = bindingFor(exec)
      const allDims = ['D1', 'D2', 'D3', 'D4', 'D5', 'D6']
      const allRels = ['R0', 'R1', 'R3', 'R4', 'E', 'spatial']
      const disabled = new Set(b.manifest.disabled_dimensions ?? [])
      const enabledRels = new Set(b.manifest.enabled_relations ?? [])
      function requested(key, allowed, inferred) {
        if (!Object.hasOwn(args, key)) return inferred
        const values = args[key]
        if (!Array.isArray(values) || values.some(v => !allowed.includes(v))) {
          throw new Error(`${key} must be an array of supported values.`)
        }
        return [...new Set(values)]
      }

      let bounds
      if (Object.hasOwn(args, 'bounds_pts')) {
        if (!Array.isArray(args.bounds_pts) || args.bounds_pts.length !== 2 || !args.bounds_pts.every(Number.isSafeInteger)) {
          throw new Error('bounds_pts must be two safe integer source PTS.')
        }
        if (args.start != null || args.end != null) throw new Error('Choose source seconds or bounds_pts.')
        bounds = [...args.bounds_pts].sort((a, b) => a - b)
      } else {
        const { lo, hi } = selection(b, args.start, args.end)
        bounds = ptsRange(b, lo, hi)
      }
      const outputFrames = bounds ? b.manifest.pool.filter(row => row.pts >= bounds[0] && row.pts <= bounds[1]) : []
      const rangeSeconds = outputFrames.length ? [outputFrames[0].seconds, outputFrames.at(-1).seconds] : null

      if (args.roi !== undefined) {
        validateNativeRoi(b, args.roi, 1)
      }
      for (const [key, choices] of Object.entries({
        order: ['earliest', 'latest'],
        ranking_scope: ['roi_local', 'global_filtered'],
        relation_spatial_mode: ['global', 'guarded_roi'],
      })) {
        if (args[key] !== undefined && !choices.includes(args[key])) {
          throw new Error(`Choose ${key} from ${choices.join(', ')}.`)
        }
      }
      const known = args.known_pts ?? []
      if (!Array.isArray(known) || !known.every(Number.isSafeInteger)) {
        throw new Error('known_pts must be an array of safe integer source PTS.')
      }
      if (args.page_size !== undefined && !Number.isSafeInteger(args.page_size)) {
        throw new Error('page_size must be a safe integer.')
      }
      if (args.lookup_only !== undefined && typeof args.lookup_only !== 'boolean') {
        throw new Error('lookup_only must be boolean.')
      }
      const rawText = `${args.intent ?? ''} ${args.goal ?? ''}`.toLowerCase()
      const changeIntent = /(change|transition|switch|variation|变化|切换|转变)/.test(rawText)
      const motionIntent = /(camera|pan|shake|motion|shift|parallax|运镜|平移|晃动|位移)/.test(rawText)
      const staticIntent = /(static|readout|ocr|text|anchor|board|静态|读数|字幕)/.test(rawText)
      const relationIntent = /(relation|interaction|spatial|evolution|contact|关系|交互|演化|接触)/.test(rawText)
      const chosenDims = requested('dimensions', allDims, motionIntent ? ['D2', 'D4'] : staticIntent && !changeIntent ? ['D6'] : ['D2'])
      const chosenRels = requested('relations', allRels, relationIntent ? ['spatial'] : [])
      const reqDims = chosenDims.filter(d => !disabled.has(d))
      const reqRels = chosenRels.filter(r => enabledRels.has(r))
      await assertSource(b)

      const rankingScope = args.roi ? (args.ranking_scope === 'global_filtered' ? 'global_filtered' : 'roi_local') : 'global_filtered'
      const relationSpatialMode = args.relation_spatial_mode === 'guarded_roi' ? 'guarded_roi' : 'global'

      const scoped = (reqDims.length || reqRels.length) && outputFrames.length
        ? await prepare(b, {
          dimensions: reqDims.length ? reqDims : false,
          relations: reqRels,
          bounds,
          roi: args.roi,
          rankingScope,
          relationSpatialMode,
          lookupOnly: args.lookup_only === true,
        }, exec.signal)
        : b

      const knownSet = new Set(known)
      const pageSize = Math.max(1, Math.min(24, Number(args.page_size) || 8))
      const [loPts, hiPts] = bounds ?? [0, -1]
      const catCov = scoped.demand?.coverage?.catalogue
      const relCov = scoped.demand?.coverage?.relations
      const boundComputed = b.manifest.analysis_status !== 'uncomputed'
      const catalogReady = outputFrames.length && reqDims.length && (catCov?.status === 'computed' || boundComputed)
      const relationReady = outputFrames.length && reqRels.length && (relCov?.status === 'computed' || (boundComputed && b.relationEvidence))
      const catalogFrames = catalogReady ? scoped.catalog?.frames ?? [] : []
      const nativeW = b.manifest.probe?.width ?? 1
      const nativeH = b.manifest.probe?.height ?? 1
      const analysisSize = scoped.catalog?.analysis_size ?? [scoped.catalog?.coordinate_contract?.analysis_width ?? 320,
        scoped.catalog?.coordinate_contract?.analysis_height ?? Math.max(8, Math.round((nativeH * 320) / nativeW))]
      const scaleX = analysisSize[0] / nativeW
      const scaleY = analysisSize[1] / nativeH
      const roiAnalysis = args.roi
        ? [args.roi[0] * scaleX, args.roi[1] * scaleY, args.roi[2] * scaleX, args.roi[3] * scaleY]
        : null
      const boxesOverlap = (a, bBox) => a[0] < bBox[0] + bBox[2] && bBox[0] < a[0] + a[2] && a[1] < bBox[1] + bBox[3] && bBox[1] < a[1] + a[3]

      const boundFrames = new Map(b.manifest.pool.map(row => [row.frame_id, row.pts]))
      const windowMatches = []
      let knownExcludedCount = 0
      let outsideRoiCount = 0
      for (const row of catalogFrames) {
        if (row.pts < loPts || row.pts > hiPts) continue
        let obs = (row.observations ?? []).filter(o => reqDims.includes(o.dimension_id))
        if (!obs.length) continue
        if (roiAnalysis) {
          obs = obs.filter(o => o.region_xywh_analysis == null || boxesOverlap(roiAnalysis, o.region_xywh_analysis))
          if (!obs.length) {
            outsideRoiCount += 1
            continue
          }
        }
        if (knownSet.has(row.pts)) {
          knownExcludedCount += 1
          continue
        }
        const local = obs.map(o => o.region_xywh_analysis).filter(Boolean).slice(0, 3)
        const native = local.map(([x, y, w, h]) => {
          const left = Math.max(0, Math.floor(x / scaleX))
          const top = Math.max(0, Math.floor(y / scaleY))
          const right = Math.min(nativeW, Math.ceil((x + w) / scaleX))
          const bottom = Math.min(nativeH, Math.ceil((y + h) / scaleY))
          return [left, top, right - left, bottom - top]
        })
        const anchors = [...new Set([row.pts, ...obs.flatMap(o => (o.source_comparison_frames ?? [])
          .map(id => boundFrames.get(id)).filter(Number.isSafeInteger))])].sort((a, b) => a - b)
        windowMatches.push({
          frame_id: row.frame_id,
          pts: row.pts,
          seconds: row.t,
          source_frame: row.source_frame,
          dimensions: [...new Set(obs.map(o => o.dimension_id))],
          regions_analysis_xywh: local,
          regions_native_xywh: native,
          source_address: {
            source_sha256: b.manifest.video_sha256,
            pts: row.pts,
            time_base: b.manifest.time_base,
            comparison_pts: anchors.filter(pts => pts !== row.pts),
            evidence_roots: [...new Set(obs.flatMap(o => o.evidence_root_ids ?? []))],
            ...(anchors.length > 1 ? { amr_bounds_pts: [anchors[0], anchors.at(-1)] } : {}),
          },
        })
      }
      if (args.order === 'latest') windowMatches.reverse()

      const relSummary = {}
      if (relationReady && scoped.relationEvidence?.per_pts) {
        const seenIds = new Set()
        const roiHits = []
        const byChanTotal = {}
        const byChanRoi = {}
        const pointInRoi = (pt) => Array.isArray(pt) && pt.length >= 2 && pt[0] >= roiAnalysis[0] && pt[0] <= roiAnalysis[0] + roiAnalysis[2] && pt[1] >= roiAnalysis[1] && pt[1] <= roiAnalysis[1] + roiAnalysis[3]
        for (const rows of Object.values(scoped.relationEvidence.per_pts)) {
          for (const r of rows) {
            if (!reqRels.includes(r.channel) || seenIds.has(r.id)) continue
            if (bounds && (r.pts[0] > hiPts || r.pts[1] < loPts)) continue
            seenIds.add(r.id)
            byChanTotal[r.channel] = (byChanTotal[r.channel] ?? 0) + 1
            let inRoi = !roiAnalysis
            if (roiAnalysis) {
              if (r.channel === 'R0') {
                inRoi = (r.measurement?.before ?? []).some(pointInRoi)
              } else {
                const pos = r.measurement?.geometry?.positions?.[0] ?? []
                inRoi = pos.some(pointInRoi)
              }
            }
            if (inRoi) {
              byChanRoi[r.channel] = (byChanRoi[r.channel] ?? 0) + 1
              if (roiHits.length < pageSize) {
                roiHits.push({ id: r.id, channel: r.channel, pts: r.pts, root: r.root })
              }
            }
          }
        }
        relSummary.total_in_window_by_channel = byChanTotal
        relSummary.roi_matching_by_channel = byChanRoi
        relSummary.sample_routes = roiHits
        if (reqRels.includes('E')) {
          relSummary.evolution_records = (scoped.relationEvidence.evolution ?? []).filter((e) => !bounds || (e.pts[0] <= hiPts && e.pts.at(-1) >= loPts)).length
        }
      }

      const records = await b.ledger.read()
      const deliveredEv = evidence(records, b.manifest.video_sha256).filter(e => outputFrames.length && e.pts >= loPts && e.pts <= hiPts)
      const deliveredByPts = new Map(deliveredEv.map(e => [e.pts, e]))
      const items = windowMatches.slice(0, pageSize).map(item => {
        const actual = deliveredByPts.get(item.pts)
        return { ...item, original: actual ? {
          status: 'delivered', evidence_id: actual.evidence_id, png_sha256: actual.png_sha256,
          attachment_sha256: actual.attachment_sha256,
        } : { status: 'not_delivered' } }
      })
      const persistedScope = await readComputedScope(b)
      const allNative = [0, 0, nativeW, nativeH]
      const allAnalysis = [0, 0, ...analysisSize]
      const state = (enabled, ready) => !enabled ? 'disabled'
        : !outputFrames.length ? 'no_source_pts' : ready ? 'computed' : 'uncomputed'
      function measurement(status, cov, local, temporal = false) {
        if (status !== 'computed') return { status }
        if (temporal) return { status, spatial_domain: 'none' }
        return { status, spatial_domain: local ? 'local' : 'global',
          actual_region_native_xywh: local ? cov?.actual_computed_region_native_xywh ?? null : allNative,
          actual_region_analysis_xywh: local ? cov?.actual_computed_region_analysis_xywh ?? null : allAnalysis }
      }
      // The frozen receipt can report an estimated guard when it rebuilt a request
      // from existing nomination windows, or only the last guard of several windows.
      const catCounts = catCov?.computation ?? {}
      const guardKnown = !catCounts.dimension_windows_reused && catCounts.dimension_windows_computed === reqDims.length
      const dims = Object.fromEntries(chosenDims.map(d => {
        const local = catCov?.ranking_scope === 'roi_local' && ['D1', 'D2', 'D3'].includes(d)
        return [d, measurement(state(!disabled.has(d), catalogReady), local && !guardKnown ? null : catCov, local, d === 'D6')]
      }))
      const rels = Object.fromEntries(chosenRels.map(r => [r, measurement(state(enabledRels.has(r), relationReady), relCov,
        relCov?.relation_spatial_scope === 'guarded_roi_optional')]))
      const spatialDomains = [...Object.values(dims), ...Object.values(rels)].filter(x => x.actual_region_native_xywh)
      const sharedRegion = field => spatialDomains.length
        && spatialDomains.every(d => JSON.stringify(d[field]) === JSON.stringify(spatialDomains[0][field]))
        ? spatialDomains[0][field] : null
      const actualRegionNative = sharedRegion('actual_region_native_xywh')
      const actualRegionAnalysis = sharedRegion('actual_region_analysis_xywh')
      const supportNeighborhoodPx = catCov?.ranking_scope === 'roi_local' && !guardKnown
        ? null : catCov?.support_neighborhood_px ?? relCov?.support_neighborhood_px ?? 0
      const globalSharedContext = [...new Set([...(catCov?.global_shared_context ?? []), ...(relCov?.global_shared_context ?? [])])]
      const catalogueStatus = !chosenDims.length ? 'not_requested' : !reqDims.length ? 'disabled'
        : !outputFrames.length ? 'no_source_pts' : !catalogReady ? 'uncomputed'
          : windowMatches.length ? 'candidates' : 'zero_candidates'
      const isDynamic = Boolean(config._deferredTools?.size)
      const routeState = (toolName, fallbackCap) => {
        if (!isDynamic || !config._deferredTools?.has(toolName) || config._isToolActive?.(exec, toolName)) {
          return { tool: toolName, status: 'active_in_session' }
        }
        return {
          tool: toolName,
          status: 'on_demand',
          activate_via: { tool: 'observer_guide', arguments: { capability: TOOL_CAPABILITY[toolName] ?? fallbackCap } },
        }
      }

      return {
        status: 'completed',
        query_understanding: {
          goal: args.goal ?? null,
          intent: args.intent ?? 'open',
          not_restricted_to_enum: true,
          mapped_dimensions: reqDims,
          mapped_relations: reqRels,
          dimension_selection: Object.hasOwn(args, 'dimensions') ? 'explicit' : 'inferred',
          relation_selection: Object.hasOwn(args, 'relations') ? 'explicit' : 'inferred',
          requested_dimensions: chosenDims,
          requested_relations: chosenRels,
        },
        computed_scope: {
          bounds_pts: bounds,
          range_seconds: rangeSeconds,
          ...(args.bounds_pts === undefined ? { requested_seconds: [args.start ?? null, args.end ?? null] } : {}),
          output_pts_status: outputFrames.length ? 'source_pts_present' : 'no_source_pts',
          output_pts_count: outputFrames.length,
          measurements: { dimensions: dims, relations: rels },
          output_roi_native_xywh: args.roi ?? null,
          roi_native_xywh: args.roi ?? null,
          actual_computed_region_native_xywh: actualRegionNative,
          actual_computed_region_analysis_xywh: actualRegionAnalysis,
          support_neighborhood_px: supportNeighborhoodPx,
          global_shared_context: globalSharedContext,
          ranking_scope: catCov?.ranking_scope ?? rankingScope,
          parity_with_global_filtered: catCov?.parity_with_global_filtered ?? (rankingScope === 'global_filtered'),
          ...(relCov?.relation_spatial_scope ? { relation_spatial_scope: relCov.relation_spatial_scope } : {}),
          lookup_only: args.lookup_only === true,
          demand_cache_hit: scoped.demand?.cache_hit ?? null,
          ...(scoped.demand?.coverage ? { demand_coverage: scoped.demand.coverage } : {}),
          ...persistedScope,
        },
        uncomputed_scope: {
          uncomputed_dimensions: persistedScope.uncomputed_dimensions,
          uncomputed_relations: persistedScope.uncomputed_relations,
          outside_roi_note: args.roi && (catCov?.ranking_scope === 'roi_local')
            ? 'Scoped spatial measurements use a guarded ROI and may require global support. Consult per-measurement regions for known extents.'
            : spatialDomains.some(d => d.spatial_domain === 'global')
              ? 'Evaluated full-frame spatial measurements; the output ROI only selects candidates.'
              : 'This request has no completed pixel-domain measurements.',
          outside_window_note: bounds ? `Query bounded to PTS [${bounds[0]}, ${bounds[1]}]; earlier/later intervals untouched unless previously computed.` : 'Empty time bounds.',
        },
        candidates: {
          status: catalogueStatus,
          order: args.order ?? 'earliest',
          total_matching: windowMatches.length,
          known_pts_excluded_count: knownExcludedCount,
          outside_roi_filtered_count: outsideRoiCount,
          items,
        },
        ...(reqRels.length > 0 ? { relation_candidates: relSummary } : {}),
        delivered_in_window: {
          count: deliveredEv.length,
          items: deliveredEv.slice(0, 16).map(({evidence_id, pts, seconds, source_frame}) => ({ evidence_id, pts, seconds, source_frame })),
        },
        further_investigation: [
          routeState('delivery_request', 'original_access.direct_pts_delivery'),
          routeState('source_resample', 'original_access.interval_resample'),
          routeState('evidence_view_pack', 'original_access.localized_crop'),
          routeState('evidence_crop', 'original_access.localized_crop'),
          routeState('visual_compare', 'spatial_relation_evidence.pair_measurement'),
          routeState('compare_object_views', 'spatial_relation_evidence.local_roi_comparison'),
          routeState('relation_figure2', 'spatial_relation_evidence.figure_graph'),
          routeState('amr_scope', 'scope_refinement.amr_tree_query'),
        ],
        boundary_note: 'Zero images delivered. Empty or uncomputed results in requested capabilities/bounds NEVER mean non-existence; inspect any legal original PTS directly via delivery_request or source_resample, or use any advanced tool above.',
      }
    },
  )

  return plainOutput
}
