import {
  CATALOG,
  OVERVIEW,
  TOPICS,
  buildRootOverview,
  expandCapability,
  exportManifest,
  lookupDimension,
  lookupTool,
} from './capability_catalog.js'

export { OVERVIEW }

export const GUIDE = Object.fromEntries(
  Object.entries(CATALOG.tools).map(([name, meta]) => [
    name,
    [meta.when, meta.example, meta.recovery, meta.next_suggested_tool, meta.boundary],
  ]),
)

function toToolMap(namesOrMap) {
  if (namesOrMap instanceof Map) return namesOrMap
  const map = new Map()
  for (const name of namesOrMap ?? Object.keys(GUIDE)) {
    map.set(name, { name, description: CATALOG.tools[name]?.when ?? '', parameters: { type: 'object', properties: {} } })
  }
  return map
}

export function guideReply(args = {}, namesOrMap = Object.keys(GUIDE), config = {}, guideSummary = OVERVIEW) {
  const toolMap = toToolMap(namesOrMap)
  if (args.manifest === true) {
    return exportManifest(toolMap, config, {
      availability: args.availability ?? 'all',
      includeSchemas: args.include_schemas === true,
    })
  }
  if (args.capability != null) {
    return expandCapability(args.capability, toolMap, config, {
      includeSchemas: args.include_schemas !== false,
    })
  }
  if (args.dimension != null) {
    return lookupDimension(args.dimension, toolMap, config)
  }
  if (args.tool != null) {
    return lookupTool(args.tool, toolMap, config, {
      includeSchemas: args.include_schemas !== false,
    })
  }
  if (args.topic != null) {
    return TOPICS[args.topic]
      ? { topic: args.topic, guide: TOPICS[args.topic], workflow: 'optional' }
      : { status: 'unknown_topic', topics: Object.keys(TOPICS) }
  }
  return buildRootOverview(toolMap, config, guideSummary)
}

export function registerGuided(ctx, enabled, guideSummary = OVERVIEW, config = {}) {
  const toolMap = config._toolRegistry instanceof Map ? config._toolRegistry : new Map()
  const compact = config.compactToolDescriptions !== false
  const register = (tool) => {
    const g = GUIDE[tool.name]
    const wrapped = !enabled || !g
      ? tool
      : {
          ...tool,
          description: compact
            ? (tool.description.includes('observer_guide') ? tool.description : `${tool.description} Guide: observer_guide(${tool.name}).`)
            : `${tool.description} ${g[0]} Recovery and example: observer_guide(${tool.name}).`,
          async execute(args, exec) {
            try { return await tool.execute(args, exec) } catch (error) {
              throw new Error(`${error.message} Recovery: ${g[2]} For an example, call observer_guide with tool=${tool.name}.`, { cause: error })
            }
          },
        }
    toolMap.set(wrapped.name, wrapped)
    return ctx.tools.register(wrapped)
  }
  if (enabled) register({
    name: 'observer_guide',
    description: 'Discover capabilities progressively: call {} for the 6-branch tree overview, {capability} to expand a branch or leaf with live tool schemas, {tool} for one tool example, {topic} for optional advice, or {manifest:true} for the full catalog. Zero image delivery.',
    parameters: {
      type: 'object',
      properties: {
        capability: { type: 'string', description: 'Capability ID (branch or leaf) to expand on demand.' },
        tool: { type: 'string', description: 'Exact tool name for schema, example, and recovery.' },
        topic: { type: 'string', description: 'Optional workflow topic name.' },
        manifest: { type: 'boolean', description: 'Set true to return the complete capability manifest.' },
        availability: { type: 'string', enum: ['all', 'available', 'unavailable'], description: 'Filter manifest entries by live availability.' },
        include_schemas: { type: 'boolean', description: 'Include parameter schemas when expanding a capability or tool (default true).' },
      },
    },
    output: { schema: { type: 'object', additionalProperties: true }, render: (_, v) => [{ type: 'text', text: JSON.stringify(v) }] },
    async execute(args, exec) {
      if (typeof config._onGuideQuery === 'function') {
        await config._onGuideQuery(args, exec, toolMap)
      }
      return guideReply(args, toolMap, config, guideSummary)
    },
  })
  return register
}
