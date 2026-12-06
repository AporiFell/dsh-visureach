import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'

import { treeJournal } from './amr_journal.js'
import { ic01ScopeId } from './ic01_tools.js'

const str = { type: 'string' }
const num = { type: 'number' }
const integer = { type: 'integer' }
const DEFINITION = 'visureach-amr-computation-v3'

const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const lossless = (value) => JSON.parse(JSON.stringify(value))
const within = (roi, parent) =>
  roi[0] >= parent[0] && roi[1] >= parent[1] && roi[0] + roi[2] <= parent[0] + parent[2] && roi[1] + roi[3] <= parent[1] + parent[3]

const page = (rows, a = {}) => {
  const from = Math.max(0, a.cursor ?? 0)
  const size = Math.min(24, Math.max(1, a.page_size ?? 8))
  return { items: rows.slice(from, from + size), total: rows.length, next_cursor: from + size < rows.length ? from + size : null }
}

const maxGap = (rows) => Math.max(0, ...rows.slice(1).map((r, i) => Number((r.seconds - rows[i].seconds).toFixed(6))))

export const AMR_GUIDE =
  'The tree indexes computed evidence and actual sample addresses. Stop hints describe the policy and scope only. '
  + 'Querying or refining a node does not deliver an image. Use delivery_request or source_resample at any legal time; refinement is optional.'

export function createAmrRuntime(config, { cacheRoot, bindingFor, assertSource, toolRegistry }) {
  const policy = config.automaticPolicy ?? 'S0'
  if (!['S0', 'S1'].includes(policy)) throw new Error('Use automaticPolicy S0 or S1.')
  const journal = config.amrJournal === false
    ? treeJournal('', { disableSqlite: true })
    : treeJournal(join(cacheRoot(), 'amr-computation-v3.sqlite'))
  const bindings = new WeakMap()

  const scopeKey = (exec) => String(config.amrScope ?? exec?.agent?.id ?? ic01ScopeId(exec))

  const brief = (st, n) => {
    const statuses = Object.fromEntries(
      Object.entries(n.stops ?? {}).map(([k, r]) => [k, { state: r[policy], scope: r[policy + '_scope'] }]),
    )
    return {
      id: n.id,
      start: n.start,
      end: n.end,
      bounds_pts: n.bounds_pts,
      kind: n.kind,
      nomination_count: n.nominees.length,
      known_original_address_count: n.known_pts.length,
      policy_hint: { policy, statuses },
      can_request_time_refinement: st.clock.some((r) => r.pts > n.bounds_pts[0] && r.pts < n.bounds_pts[1]),
      parent_id: n.parent_id,
      children: n.children,
      physical_continuity: 'unknown',
    }
  }

  const buildBaseTree = (b) => {
    const pool = b.manifest.pool ?? []
    const clock = pool.map((r) => ({ pts: r.pts, seconds: r.seconds, frame: r.source_frame, frame_id: r.frame_id, in_catalog: r.in_catalog }))
    const clockMap = new Map(clock.map((r) => [r.pts, r]))
    const runtime = b.manifest.runtime_key ?? 'ic01-live'
    const planHash = hash([DEFINITION, runtime, b.manifest.video_sha256, b.manifest.time_base, clock.length])
    const nominatedPts = [...new Set((b.catalog?.frames ?? []).filter((f) => (f.nominations ?? []).length > 0).map((f) => f.pts))]
    const knownCatalogPts = clock.filter((r) => r.in_catalog).map((r) => r.pts)
    const defaultStops = (scopeLabel) =>
      Object.fromEntries(['gray', 'hsv', 'edge', 'clip'].map((ch) => [ch, { S0: 'not_evaluated', S1: 'not_evaluated', S0_scope: scopeLabel, S1_scope: scopeLabel }]))

    const rootNode = {
      id: 'source',
      kind: 'source',
      parent_id: null,
      children: [],
      start: clock[0].seconds,
      end: clock.at(-1).seconds,
      bounds_pts: [clock[0].pts, clock.at(-1).pts],
      nominees: nominatedPts,
      known_pts: knownCatalogPts,
      spatial_native: null,
      source_address_roots: [clock[0], clock.at(-1)].map((r) => ({ pts: r.pts, frame_id: r.frame_id, type: 'source_address' })),
      scoped_calculations: [],
      calculation_refs: [],
      stops: defaultStops('source'),
      resolution_max_s: maxGap(clock),
      local_measurements: {
        spatial_domain_pts_count: Object.keys(b.relationEvidence?.domains_by_pts ?? {}).length,
        relation_record_pts_count: Object.keys(b.relationEvidence?.per_pts ?? {}).length,
      },
      anchor_and_signal: {
        catalog_frames: (b.catalog?.frames ?? []).length,
        sampled_frames: clock.length,
      },
    }
    const map = new Map([['source', rootNode]])

    const ev0 = b.relationEvidence?.evolution?.[0]
    if (ev0?.pts?.length >= 2) {
      const lo = Math.min(...ev0.pts)
      const hi = Math.max(...ev0.pts)
      if (clockMap.has(lo) && clockMap.has(hi) && lo < hi) {
        const subClock = clock.filter((r) => r.pts >= lo && r.pts <= hi)
        const invNode = {
          id: 'investigation',
          kind: 'scoped_comparison',
          parent_id: 'source',
          children: [],
          start: clockMap.get(lo).seconds,
          end: clockMap.get(hi).seconds,
          bounds_pts: [lo, hi],
          nominees: nominatedPts.filter((p) => p >= lo && p <= hi),
          known_pts: ev0.pts.filter((p) => clockMap.has(p)),
          spatial_native: null,
          source_address_roots: [lo, hi].map((p) => ({ pts: p, frame_id: clockMap.get(p).frame_id, type: 'source_address' })),
          scoped_calculations: [],
          calculation_refs: [],
          stops: defaultStops('scoped_comparison'),
          resolution_max_s: maxGap(subClock),
          local_measurements: { evolution_sequence_id: ev0.id, channel: ev0.channel, states: ev0.states },
        }
        map.set(invNode.id, invNode)
        rootNode.children.push(invNode.id)
      }
    }
    return {
      sha256: b.manifest.video_sha256,
      timeBase: b.manifest.time_base,
      width: b.manifest.probe.width,
      height: b.manifest.probe.height,
      runtime,
      planHash,
      clock,
      clockMap,
      map,
      inFlight: new Map(),
      defaultStops,
    }
  }

  const sessionState = async (exec) => {
    const b = bindingFor(exec)
    await assertSource(b)
    const sessionKey = exec?.agent?.session ?? b
    let st = bindings.get(sessionKey)
    if (!st || st.sha256 !== b.manifest.video_sha256 || st.runtime !== (b.manifest.runtime_key ?? 'ic01-live')) {
      st = buildBaseTree(b)
      journal.restore(scopeKey(exec), st.sha256, st.planHash, st.map)
      bindings.set(sessionKey, st)
    }
    return { b, st }
  }

  const lookup = (map, nodeId) => {
    const n = map.get(nodeId)
    if (!n) throw new Error('UNKNOWN_NODE. First use a time-range query, then pass one of its exact node IDs.')
    return n
  }

  const inherited = async (toolName, args, exec) => {
    const tool = toolRegistry.get(toolName)
    if (!tool) throw new Error(`Required underlying measurement tool "${toolName}" is not registered in this host condition.`)
    return tool.execute(args, exec)
  }

  const ensureScopeNode = async (exec, { bounds_pts, roi = null, scope_id = null }) => {
    const { st } = await sessionState(exec)
    const [lo, hi] = bounds_pts
    if (!st.clockMap.has(lo) || !st.clockMap.has(hi) || lo >= hi) {
      const firstPts = st.clock[0]?.pts
      const lastPts = st.clock[st.clock.length - 1]?.pts
      throw new Error(
        `AMR bounds_pts [${lo}, ${hi}] must match two ordered exact source PTS in this video ` +
        `(valid source range: [${firstPts}, ${lastPts}], ${st.clock.length} frames).`,
      )
    }
    if (roi && (roi.length !== 4 || !roi.every(Number.isSafeInteger) || roi[2] < 2 || roi[3] < 2 || !within(roi, [0, 0, st.width, st.height]))) {
      throw new Error('ROI_OUTSIDE_SOURCE. Supply [x, y, width, height] with width,height >= 2 inside source pixels.')
    }
    const existing = [...st.map.values()].find(
      (n) => n.bounds_pts[0] === lo && n.bounds_pts[1] === hi && JSON.stringify(n.spatial_native ?? null) === JSON.stringify(roi ?? null),
    )
    if (existing) return { st, node: existing, created: false }

    let parent = st.map.get('source')
    for (const cand of st.map.values()) {
      if (cand.bounds_pts[0] <= lo && hi <= cand.bounds_pts[1]) {
        if (!cand.spatial_native || (roi && within(roi, cand.spatial_native))) {
          if (cand.bounds_pts[1] - cand.bounds_pts[0] <= parent.bounds_pts[1] - parent.bounds_pts[0]) parent = cand
        }
      }
    }
    const baseId = (scope_id && scope_id !== 'amr-scope') ? scope_id : `scope-${hash([lo, hi, roi]).slice(0, 8)}`
    const nodeId = st.map.has(baseId) ? `${baseId}-${randomUUID().slice(0, 6)}` : baseId
    const subClock = st.clock.filter((r) => r.pts >= lo && r.pts <= hi)
    const node = {
      id: nodeId,
      kind: roi ? 'scoped_spatial' : 'scoped_temporal',
      parent_id: parent.id,
      children: [],
      start: st.clockMap.get(lo).seconds,
      end: st.clockMap.get(hi).seconds,
      bounds_pts: [lo, hi],
      nominees: parent.nominees.filter((p) => p >= lo && p <= hi),
      known_pts: st.clock.filter((r) => r.in_catalog && r.pts >= lo && r.pts <= hi).map((r) => r.pts),
      spatial_native: roi ?? null,
      source_address_roots: [lo, hi].map((p) => ({ pts: p, frame_id: st.clockMap.get(p).frame_id, type: 'source_address' })),
      scoped_calculations: [],
      calculation_refs: [],
      stops: st.defaultStops('scoped'),
      resolution_max_s: maxGap(subClock),
    }
    journal.add(scopeKey(exec), st.sha256, st.planHash, { type: 'register_scope', parent: parent.id, node })
    st.map.set(node.id, node)
    parent.children.push(node.id)
    return { st, node, created: true }
  }

  const refineNode = async (exec, a = {}) => {
    const { st } = await sessionState(exec)
    const node = lookup(st.map, a.node_id)
    const [lo, hi] = node.bounds_pts
    const space = a.mode === 'space'
    if (!['time', 'space'].includes(a.mode) || !a.reason?.trim()) {
      throw new Error('Choose time or space and explain the observation purpose.')
    }
    if (a.crop_pts != null) throw new Error('OBSERVATION_IS_SEPARATE. Use delivery_request and then evidence_crop.')
    const legal = (p) => Number.isSafeInteger(p) && st.clockMap.has(p) && p >= lo && p <= hi
    let pts = [...new Set(a.pts ?? [])].sort((x, y) => x - y)
    let probe
    let regions = []
    if (space) {
      const roi = a.native_xywh
      if (pts.length < 2 || !pts.every(legal)) {
        throw new Error('INVALID_PTS. Supply two or more exact source PTS inside the node.')
      }
      if (!roi || roi.length !== 4 || !roi.every(Number.isSafeInteger) || roi[2] < 2 || roi[3] < 2 || !within(roi, node.spatial_native ?? [0, 0, st.width, st.height])) {
        throw new Error('ROI_OUTSIDE_PARENT. Supply an integer rectangle of at least 2x2 within the parent ROI.')
      }
      const [x, y, w, h] = roi
      const dx = Math.floor(w / 2)
      const dy = Math.floor(h / 2)
      regions = [
        [x, y, dx, dy],
        [x + dx, y, w - dx, dy],
        [x, y + dy, dx, h - dy],
        [x + dx, y + dy, w - dx, h - dy],
      ]
    } else {
      const interior = st.clock.filter((r) => r.pts > lo && r.pts < hi)
      if (!interior.length) throw new Error('NO_INTERNAL_PTS. Inspect an original or widen the requested time interval.')
      if (pts.length > 1 || (pts[0] != null && (!legal(pts[0]) || pts[0] === lo || pts[0] === hi))) {
        throw new Error(
          `INVALID_PTS. Supply one exact interior PTS strictly inside node bounds (${lo} < pts < ${hi}) or omit pts to bisect at the midpoint; use amr_query or source_resample for multi-timestamp checks.`,
        )
      }
      probe = pts[0] ?? interior.reduce((best, row) => (Math.abs(row.seconds - (node.start + node.end) / 2) < Math.abs(best.seconds - (node.start + node.end) / 2) ? row : best)).pts
      pts = [lo, probe, hi]
    }
    const roi = space ? a.native_xywh : (node.spatial_native ?? null)
    const key = hash([DEFINITION, st.runtime, st.sha256, st.timeBase, st.planHash, node.id, node.bounds_pts, node.spatial_native ?? null, a.mode, pts, roi])
    const sourceRoots = pts.map((p) => ({ pts: p, frame_id: st.clockMap.get(p).frame_id, type: 'source_address' }))

    const reply = (children, scopeCalculations, geometry, temporal, version, faults, cacheHit) =>
      lossless({
        summary: {
          node: node.id,
          mode: a.mode,
          pts,
          source_address_roots: sourceRoots,
          scoped_calculations: scopeCalculations,
          children: children.map((c) => brief(st, c)),
          version,
          faults,
          internal_pixel_access_used: scopeCalculations.length > 0,
          observation_images_delivered: 0,
          host_status: faults.length ? 'partial' : 'computed',
          cache_hit: cacheHit,
          journal_mode: journal.persistent ? 'sqlite_wal' : 'memory_fallback',
          ...(journal.fallback ? { journal_fallback_reason: journal.fallback } : {}),
          geometry,
          temporal,
        },
        images: [],
        envelope: 'Computation and source addresses. To see an image, request the original; then request an optional observation crop.',
      })

    const saved = node.children.map((id) => st.map.get(id)).filter((n) => n?.refinement_key === key)
    if (saved.length) {
      const prev = saved[0].refinement_record
      return reply(saved, prev.calculations, prev.geometry, prev.temporal, prev.version, [], true)
    }
    if (st.inFlight.has(key)) return st.inFlight.get(key)

    const execute = async () => {
      const faults = []
      const calculations = []
      const attempt = async (name, callArgs, domain) => {
        try {
          const r = await inherited(name, callArgs, exec)
          if (r.status && r.status !== 'completed' && r.status !== 'supported') {
            faults.push({ tool: name, status: r.status, domain })
          }
          if (r.result_ref) calculations.push({ tool: name, result_ref: r.result_ref, domain })
          return r
        } catch (error) {
          faults.push({ tool: name, reason: error.message, domain })
          return null
        }
      }
      const localComparison = ([reference, ...samples]) =>
        attempt(
          'compare_object_views',
          { mode: 'direct', prototypes: [{ pts: reference, native_xywh: roi }], samples: samples.map((p) => ({ pts: p, native_xywh: roi })) },
          { pts: [reference, ...samples], native_xywh: roi },
        )

      let geometry
      let temporal
      if (space) {
        const r = await localComparison(pts)
        geometry = { proof: r?.result_ref ?? null, state: r?.status === 'completed' ? 'inspect_actual_heldout_scope' : 'unknown' }
      } else if (roi) {
        const measurements = []
        for (const pair of [[lo, hi], [lo, probe], [probe, hi]]) {
          const r = await localComparison(pair)
          measurements.push({ pts: pair, ref: r?.result_ref ?? null, state: r?.status ?? 'unknown' })
        }
        temporal = { measurements, native_xywh: roi, path_increment_state: 'No distance across ROI fits is assumed comparable.' }
      } else {
        const measurements = []
        for (const [p, q] of [[lo, hi], [lo, probe], [probe, hi]]) {
          const r = await attempt('visual_compare', { pts_a: p, pts_b: q }, { pts: [p, q], native_xywh: null })
          const v = r?.channels ?? r?.summary ?? {}
          measurements.push({
            pts: [p, q],
            ref: r?.result_ref ?? null,
            edge: v.edge_xor_fraction_unregistered ?? null,
            hsv_total_variation: v.hsv_total_variation ?? null,
          })
        }
        temporal = {
          measurements,
          scope: 'Whole-frame coordinates; no time interpolation or spatial inference.',
          new_minus_old: Object.fromEntries(
            ['edge', 'hsv_total_variation'].map((k) => [
              k,
              measurements.every((r) => r[k] != null) ? measurements[1][k] + measurements[2][k] - measurements[0][k] : null,
            ]),
          ),
        }
      }

      const referenceIds = calculations.map((c) => c.result_ref)
      const scopes = space ? regions.map((childRoi) => ({ bounds: [lo, hi], roi: childRoi })) : [[lo, probe], [probe, hi]].map((bounds) => ({ bounds, roi: node.spatial_native }))
      const batch = randomUUID().slice(0, 8)
      const children = scopes.map((child, i) => {
        const [start, end] = child.bounds
        const direct = space ? [] : calculations.filter(({ domain }) => domain.pts[0] === start && domain.pts[1] === end)
        const known = pts.filter((p) => p >= start && p <= end)
        const resolution = Math.max(0, ...known.slice(1).map((p, idx) => st.clockMap.get(p).seconds - st.clockMap.get(known[idx]).seconds))
        return {
          id: `${node.id}/${space ? 'R' : 'T'}${i + 1}-${batch}`,
          parent_id: node.id,
          children: [],
          kind: space ? 'session_spatial' : 'session_temporal',
          start: st.clockMap.get(start).seconds,
          end: st.clockMap.get(end).seconds,
          bounds_pts: child.bounds,
          nominees: node.nominees.filter((p) => p >= start && p <= end),
          known_pts: known,
          spatial_native: child.roi,
          source_address_roots: sourceRoots.filter((r) => known.includes(r.pts)),
          scoped_calculations: direct,
          calculation_refs: direct.map((r) => r.result_ref),
          parent_measurements_are_context: true,
          unknown_interiors: known.slice(1).map((p, idx) => [known[idx], p]).filter(([p, q]) => st.clockMap.get(q).frame - st.clockMap.get(p).frame > 1),
          stops: st.defaultStops('session_child'),
          resolution_max_s: resolution,
          refinement_key: faults.length ? null : key,
          refinement_record: { calculations, geometry, temporal, faults, version: null },
        }
      })

      const version = faults.length
        ? null
        : journal.add(scopeKey(exec), st.sha256, st.planHash, {
            parent: node.id,
            children,
            refs: referenceIds,
            scoped_calculations: calculations,
          })
      for (const n of children) {
        n.refinement_record.version = version
        st.map.set(n.id, n)
        node.children.push(n.id)
      }
      node.calculation_refs = [...new Set([...(node.calculation_refs ?? []), ...referenceIds])]
      node.scoped_calculations = [...(node.scoped_calculations ?? []), ...calculations]
      return reply(children, calculations, geometry, temporal, version, faults, false)
    }

    const computation = execute()
    st.inFlight.set(key, computation)
    try {
      return await computation
    } finally {
      st.inFlight.delete(key)
    }
  }

  return {
    AMR_GUIDE,
    sessionState,
    ensureScopeNode,
    refineNode,
    wrapTool(tool) {
      if (tool.name !== 'evidence_routes') return tool
      return {
        ...tool,
        parameters: {
          ...tool.parameters,
          properties: {
            ...tool.parameters.properties,
            amr_node_id: {
              ...str,
              description: 'Optional AMR tree node ID to focus routes within that node time bounds and return node context.',
            },
          },
        },
        description: `${tool.description} Use optional amr_node_id to focus on a known tree node.`,
        async execute(args = {}, exec) {
          if (!args?.amr_node_id) return tool.execute(args, exec)
          const { st } = await sessionState(exec)
          const n = lookup(st.map, args.amr_node_id)
          const { amr_node_id: _ignored, start, end, ...rest } = args
          const lo = Math.max(start ?? n.start, n.start)
          const hi = Math.min(end ?? n.end, n.end)
          if (lo > hi) throw new Error('Requested range does not intersect the node.')
          const linked = await tool.execute({ ...rest, start: lo, end: hi }, exec)
          return lossless({ ...linked, amr_node: brief(st, n), known_calculation_refs: n.calculation_refs ?? [] })
        },
      }
    },
    installTools(register) {
      register(
        'amr_query',
        `Explore a source time range or exact AMR node ID. Optional detail proof, wave, links, or guide. ${AMR_GUIDE}`,
        {
          start: num,
          end: num,
          cursor: integer,
          page_size: integer,
          node_id: str,
          detail: { type: 'string', enum: ['node', 'proof', 'wave', 'links', 'guide'] },
        },
        [],
        async (exec, a = {}) => {
          if (a.detail === 'guide') {
            return {
              purpose: AMR_GUIDE,
              examples: [
                'amr_query({start:0,end:2})',
                'amr_query({node_id:"source",detail:"wave"})',
                'amr_refine({node_id:"source",mode:"time",reason:"check an uncertain interval"})',
              ],
              recovery: 'Use a found ID and actual integer PTS; image-space ROI is [x,y,width,height] in the original.',
            }
          }
          const { st } = await sessionState(exec)
          if (!a.node_id) {
            if ((a.start ?? 0) > (a.end ?? Infinity)) throw new Error('Give start <= end in source seconds.')
            return lossless(page([...st.map.values()].filter((n) => n.start <= (a.end ?? Infinity) && n.end >= (a.start ?? -Infinity)).map((n) => brief(st, n)), a))
          }
          const n = lookup(st.map, a.node_id)
          const value = {
            ...brief(st, n),
            nominees: page(n.nominees, a),
            original_addresses: page(n.known_pts, a),
            time_base: st.timeBase,
            unknown_interiors: page(n.unknown_interiors ?? [], a),
            native_roi: n.spatial_native,
            resolution_max_s: n.resolution_max_s,
            source_address_roots: n.source_address_roots ?? [],
            scoped_calculations: n.scoped_calculations ?? [],
            parent_measurements_are_context: n.parent_measurements_are_context ?? false,
            stops: n.stops,
            refs: n.calculation_refs ?? [],
            journal_mode: journal.persistent ? 'sqlite_wal' : 'memory_fallback',
          }
          if (a.detail === 'wave') value.wave = await inherited('wave_query', { start: n.start, end: n.end, page_size: a.page_size ?? 4 }, exec)
          if (a.detail === 'links') value.links = await inherited('evidence_routes', { start: n.start, end: n.end, page_size: a.page_size ?? 8 }, exec)
          if (a.detail === 'proof') {
            value.proof = {
              anchor_and_signal: n.anchor_and_signal ?? null,
              local_measurements: n.local_measurements ?? null,
              parent_calculation_refs: n.parent_id ? (st.map.get(n.parent_id)?.calculation_refs ?? []) : [],
            }
          }
          return lossless(value)
        },
      )

      register(
        'amr_refine',
        'Organize an actual temporal or native-pixel comparison under a known AMR node. Runs sub-range pixel measurements, creates persisted child nodes, and returns source addresses and computation refs with zero images.',
        {
          node_id: str,
          mode: { type: 'string', enum: ['time', 'space'] },
          pts: { type: 'array', items: integer },
          native_xywh: { type: 'array', items: integer },
          reason: str,
        },
        ['node_id', 'mode', 'reason'],
        async (exec, a = {}) => refineNode(exec, a),
      )
    },
  }
}
