import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
export const CATALOG = JSON.parse(readFileSync(join(HERE, 'capability_catalog.json'), 'utf8'))
export const OVERVIEW = CATALOG.overview
export const TOPICS = CATALOG.topics
export const DIMENSIONS = CATALOG.dimensions

function toolEntry(name) {
  return CATALOG.tools[name]
}

function isLiveRuntime(registeredTools, config) {
  return Boolean(config?.streamDb) || registeredTools.has('live_status') || registeredTools.has('live_read')
}

function hasDimensionSupport(registeredTools, config, dimensionId) {
  if ((config?.disabledDimensions ?? []).includes(dimensionId)) {
    return { ok: false, reason: `Dimension ${dimensionId} is disabled via disabledDimensions.` }
  }
  const catTool = registeredTools.get('catalog_search')
  const hasDimParam = Boolean(catTool?.parameters?.properties?.dimension)
  const evTool = registeredTools.get('evidence_search')
  if (!hasDimParam && !evTool) {
    return { ok: false, reason: `Dimension filtering is absent in the current profile (e.g. Mode A or initial-directory study).` }
  }
  return { ok: true }
}

export function computeCapabilityAvailability(cap, registeredTools, config = {}) {
  const rule = cap.availability_rule ?? {}
  const liveMode = isLiveRuntime(registeredTools, config)

  if (rule.mode === 'live' && !liveMode) {
    return { status: 'unavailable', registered_tools: [], missing_tools: cap.tools, reason: 'Requires live stream runtime (config.streamDb + node:sqlite).' }
  }
  if (rule.mode !== 'live' && liveMode && cap.id !== 'overview.directory_help' && cap.id !== 'overview' && cap.id !== 'original_access') {
    const anyRegistered = cap.tools.some((name) => registeredTools.has(name))
    if (!anyRegistered && cap.tools.length > 0) {
      return { status: 'unavailable', registered_tools: [], missing_tools: cap.tools, reason: 'Offline video tools are not mounted in live stream mode.' }
    }
  }

  if (rule.dimension) {
    const dimCheck = hasDimensionSupport(registeredTools, config, rule.dimension)
    if (!dimCheck.ok) {
      return { status: 'unavailable', registered_tools: [], missing_tools: cap.tools, reason: dimCheck.reason }
    }
  }

  if (rule.required_channels?.length) {
    const routesTool = registeredTools.get('evidence_routes')
    const channels = routesTool?.parameters?.properties?.channel?.enum ?? []
    const missingChannels = rule.required_channels.filter((ch) => !channels.includes(ch))
    if (!routesTool) {
      return { status: 'unavailable', registered_tools: [], missing_tools: cap.tools, reason: 'evidence_routes is not registered in this session.' }
    }
    if (missingChannels.length > 0) {
      return { status: 'unavailable', registered_tools: [], missing_tools: cap.tools, reason: `Requires channel(s) [${missingChannels.join(', ')}] on evidence_routes (e.g. Stage 18 Mode C/D).` }
    }
  }

  const isDeferred = (name) => Boolean(config?._deferredTools?.has(name))

  if (cap.children?.length && cap.tools.length === 0) {
    const childStates = cap.children.map((id) => computeCapabilityAvailability(CATALOG.capabilities[id], registeredTools, config))
    const activeCount = childStates.filter((s) => s.status === 'available' || s.status === 'partial' || s.status === 'conditional').length
    const onDemandCount = childStates.filter((s) => s.status === 'on_demand').length
    const allTools = [...new Set(cap.children.flatMap((id) => CATALOG.capabilities[id].tools))]
    const presentTools = allTools.filter((name) => registeredTools.has(name))
    const deferredList = allTools.filter((name) => !registeredTools.has(name) && isDeferred(name))
    const status = (activeCount === 0 && onDemandCount === 0)
      ? 'unavailable'
      : activeCount === cap.children.length
        ? 'available'
        : (activeCount === 0 && onDemandCount > 0)
          ? 'on_demand'
          : 'partial'
    return {
      status,
      available_children: activeCount,
      on_demand_children: onDemandCount,
      total_children: cap.children.length,
      registered_tools: presentTools,
      ...(deferredList.length ? { deferred_tools: deferredList, activatable_via: `observer_guide({capability:"${cap.id}"})` } : {}),
      missing_tools: allTools.filter((name) => !registeredTools.has(name) && !isDeferred(name)),
    }
  }

  const present = cap.tools.filter((name) => registeredTools.has(name))
  const deferredList = cap.tools.filter((name) => !registeredTools.has(name) && isDeferred(name))
  const missing = cap.tools.filter((name) => !registeredTools.has(name) && !isDeferred(name))

  if (rule.required_tools_any?.length) {
    const anyPresent = rule.required_tools_any.filter((name) => registeredTools.has(name))
    const anyDeferred = rule.required_tools_any.filter((name) => !registeredTools.has(name) && isDeferred(name))
    if (anyPresent.length === 0 && anyDeferred.length === 0) {
      return {
        status: 'unavailable',
        registered_tools: present,
        missing_tools: cap.tools.filter((name) => !registeredTools.has(name)),
        reason: `None of [${rule.required_tools_any.join(', ')}] is registered in the current runtime.`,
      }
    }
    if (anyPresent.length === 0 && anyDeferred.length > 0) {
      return {
        status: 'on_demand',
        registered_tools: present,
        deferred_tools: deferredList,
        activatable_via: `observer_guide({capability:"${cap.id}"})`,
        missing_tools: missing,
      }
    }
    if (rule.required_config?.length) {
      const missingConfig = rule.required_config.filter((key) => !config?.[key])
      if (missingConfig.length > 0) {
        return {
          status: 'conditional',
          registered_tools: present,
          missing_tools: missing,
          reason: `Tool registered, but optional config [${missingConfig.join(', ')}] is not set.`,
        }
      }
    }
    return { status: 'available', registered_tools: present, missing_tools: missing }
  }

  if (cap.tools.length === 0) {
    return { status: 'available', registered_tools: [], missing_tools: [] }
  }
  if (present.length === 0 && deferredList.length > 0) {
    return {
      status: 'on_demand',
      registered_tools: [],
      deferred_tools: deferredList,
      activatable_via: `observer_guide({capability:"${cap.id}"})`,
      missing_tools: missing,
    }
  }
  if (present.length === 0) {
    return {
      status: 'unavailable',
      registered_tools: [],
      missing_tools: missing,
      reason: `Tool(s) [${missing.join(', ')}] not registered in the current runtime.`,
    }
  }
  if (rule.required_config?.length) {
    const missingConfig = rule.required_config.filter((key) => !config?.[key])
    if (missingConfig.length > 0) {
      return {
        status: 'conditional',
        registered_tools: present,
        missing_tools: missing,
        reason: `Tool registered, but optional config [${missingConfig.join(', ')}] is not set (returns dependency_missing until configured).`,
      }
    }
  }
  if (missing.length > 0) {
    return {
      status: 'partial',
      registered_tools: present,
      missing_tools: missing,
      reason: `Registered [${present.join(', ')}]; unavailable [${missing.join(', ')}].`,
    }
  }
  return { status: 'available', registered_tools: present, missing_tools: [] }
}

function liveToolSpec(name, registeredTools, config, { includeParameters = true } = {}) {
  const meta = toolEntry(name)
  const live = registeredTools.get(name)
  if (!live) {
    const onDemand = Boolean(config?._deferredTools?.has(name))
    return {
      name,
      available: false,
      ...(onDemand ? { on_demand: true, activatable_via: `observer_guide({tool:"${name}"})` } : {}),
      kind: meta?.kind ?? 'formal',
      delivers_images: meta?.delivers_images ?? false,
      registration_condition: meta?.registration_condition ?? 'unknown',
    }
  }
  return {
    name: live.name,
    available: true,
    kind: meta?.kind ?? 'formal',
    delivers_images: meta?.delivers_images ?? false,
    description: live.description,
    ...(includeParameters ? { parameters: live.parameters } : {}),
    ...(meta ? {
      when: meta.when,
      example: meta.example,
      recovery: meta.recovery,
      boundary: meta.boundary,
      requires_prior: meta.requires_prior,
      known_limits: meta.known_limits,
    } : {}),
  }
}

export function buildRootOverview(registeredTools, config = {}, guideSummary = OVERVIEW) {
  const topLevel = CATALOG.root_ids.map((id) => {
    const cap = CATALOG.capabilities[id]
    const availability = computeCapabilityAvailability(cap, registeredTools, config)
    return {
      id: cap.id,
      name: cap.name,
      summary: cap.summary,
      delivers_images: cap.delivers_images,
      direct_access: cap.direct_access,
      child_count: cap.children.length,
      available_tools: availability.registered_tools.length,
      status: availability.status,
    }
  })
  return {
    overview: guideSummary,
    mode: 'progressive_tree',
    disclosure_mode: config?._disclosureMode ?? (config?._deferredTools ? 'dynamic' : 'static'),
    top_level: topLevel,
    available: [...registeredTools.keys()],
    ...(config?._deferredTools?.size ? { on_demand_tool_count: config._deferredTools.size } : {}),
    ...(registeredTools.has('requirement_query') ? {
      requirement_discovery_note: 'Optional: call requirement_query({}) or pass information-need clauses (e.g. local_change_detection, spatial_context_support, temporal_evolution_tracking, hierarchical_refinement) to find ALL compatible observation capabilities without knowing internal tool names.',
    } : {}),
    topics: Object.keys(TOPICS),
    lookup: {
      expand_branch_or_leaf: 'observer_guide({capability:"<id>"})',
      tool_details: 'observer_guide({tool:"<name>"})',
      dimension_rules: 'observer_guide({dimension:"D1".."D6"})',
      full_manifest: 'observer_guide({manifest:true})',
    },
  }
}

export function expandCapability(capabilityId, registeredTools, config = {}, options = {}) {
  const cap = CATALOG.capabilities[capabilityId]
  if (!cap) {
    return {
      status: 'unknown_capability',
      capability: capabilityId,
      available_top_level: CATALOG.root_ids.map((id) => ({
        id,
        name: CATALOG.capabilities[id].name,
      })),
    }
  }
  const availability = computeCapabilityAvailability(cap, registeredTools, config)
  const includeSchemas = options.includeSchemas !== false
  const isLeaf = cap.children.length === 0
  const children = cap.children.map((childId) => {
    const child = CATALOG.capabilities[childId]
    const childAvail = computeCapabilityAvailability(child, registeredTools, config)
    return {
      id: child.id,
      name: child.name,
      summary: child.summary,
      tools: child.tools,
      direct_access: child.direct_access,
      delivers_images: child.delivers_images,
      kind: child.kind,
      status: childAvail.status,
      ...(childAvail.reason ? { reason: childAvail.reason } : {}),
    }
  })
  const related = (cap.related ?? []).map((rel) => {
    const target = CATALOG.capabilities[rel.id]
    const targetAvail = target ? computeCapabilityAvailability(target, registeredTools, config) : { status: 'unknown' }
    return { ...rel, name: target?.name ?? rel.id, status: targetAvail.status }
  })
  const toolSpecs = (isLeaf || cap.tools.length > 0)
    ? cap.tools.map((name) => liveToolSpec(name, registeredTools, config, { includeParameters: includeSchemas }))
    : []

  return {
    id: cap.id,
    parent_id: cap.parent_id,
    level: cap.level,
    name: cap.name,
    summary: cap.summary,
    basis: cap.basis,
    provides: cap.provides,
    preconditions: cap.preconditions,
    limits: cap.limits,
    direct_access: cap.direct_access,
    delivers_images: cap.delivers_images,
    kind: cap.kind,
    availability,
    ...(isLeaf ? {} : { children }),
    related,
    tools: cap.tools,
    ...(toolSpecs.length ? { tool_specs: toolSpecs } : {}),
    navigation_note: 'Tree and related links are non-mandatory discovery aids; choose any available route or read originals directly.',
  }
}

export function lookupTool(toolName, registeredTools, config = {}, options = {}) {
  const meta = toolEntry(toolName)
  const live = registeredTools.get(toolName)
  if (!meta && !live) {
    return { status: 'unknown_tool', tool: toolName, available: [...registeredTools.keys()] }
  }
  const includeSchemas = options.includeSchemas !== false
  const availability = live
    ? { status: 'available' }
    : { status: 'unavailable', reason: meta?.registration_condition ?? 'Not registered in current session.' }

  return {
    tool: toolName,
    availability,
    when: meta?.when ?? live?.description ?? '',
    example: meta?.example ?? {},
    recovery: meta?.recovery ?? 'Check required parameters in the tool schema.',
    related: meta?.next_suggested_tool ?? null,
    boundary: meta?.boundary ?? meta?.known_limits ?? '',
    capability_ids: meta?.capability_ids ?? [],
    related_capabilities: meta?.related_capabilities ?? [],
    delivers_images: meta?.delivers_images ?? false,
    kind: meta?.kind ?? 'formal',
    ...(live ? { description: live.description, ...(includeSchemas ? { parameters: live.parameters } : {}) } : {}),
    example_parameters: '$-prefixed values stand for actual source paths, PTS or IDs from earlier tool results. The tool schema specifies the required arguments.',
  }
}

export function lookupDimension(dimension, registeredTools, config = {}) {
  const data = DIMENSIONS[dimension]
  if (!data) return { status: 'unknown_dimension', available: Object.keys(DIMENSIONS) }
  const cap = CATALOG.capabilities[data.capability_id]
  const availability = cap ? computeCapabilityAvailability(cap, registeredTools, config) : { status: 'available' }
  return {
    dimension,
    capability_id: data.capability_id,
    availability,
    channels: data.channels,
    judgment: data.judgment,
    queryable: data.queryable,
    limits: data.limits,
    boundary: data.boundary,
    examples: {
      search: { dimension, mode: 'earliest', page_size: 4 },
      details: { dimension, nomination_pts: '<integer PTS from catalog_search>' },
      replay: { result_ref: '<result_ref from evidence_search>', path: ['nomination_details', '0'] },
    },
    distinction: 'Examples are optional. Catalogue roots identify reused calculations; multiple reasons on one root retain their distinct meaning.',
  }
}

export function exportManifest(registeredTools, config = {}, { availability = 'all', includeSchemas = false } = {}) {
  const entries = {}
  for (const [id, cap] of Object.entries(CATALOG.capabilities)) {
    const avail = computeCapabilityAvailability(cap, registeredTools, config)
    if (availability === 'available' && avail.status === 'unavailable') continue
    if (availability === 'unavailable' && avail.status !== 'unavailable') continue
    entries[id] = {
      ...cap,
      availability: avail,
      ...(includeSchemas && cap.tools.length
        ? { tool_specs: cap.tools.map((name) => liveToolSpec(name, registeredTools, config, { includeParameters: true })) }
        : {}),
    }
  }
  return {
    schema_version: CATALOG.schema_version,
    overview: CATALOG.overview,
    root_ids: CATALOG.root_ids,
    filter: availability,
    capability_count: Object.keys(entries).length,
    capabilities: entries,
    registered_tools: [...registeredTools.keys()],
  }
}
