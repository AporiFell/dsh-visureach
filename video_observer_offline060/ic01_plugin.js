/**
 * VisuReach Integrated Candidate 01 (IC-01) unified Cordis plugin entrypoint.
 *
 * Combines:
 *   - Formal offline plugin + extensions + figure1/2 + observation ledger
 *   - EvidenWeft unified runtime (full-source real clocks, R0/R3/R4/E, views, context_resample, amr_scope)
 *   - PrediLoom PL-04 optional structured requirement retrieval (requirement_query, requirement_expand)
 *   - Progressive tool disclosure with dynamic ScopedLayers + legal static fallback
 *   - Zero cumulative watch limit (frameLimit: 0) and zero metadata auto-attachments
 */
import { apply as offlineApply } from './index.js'
import { CATALOG } from './capability_catalog.js'
import { guideReply } from './guide.js'

export const name = 'visureach-ic01'
export const inject = ['tools']

export const IC01_CORE_AUTONOMOUS_TOOLS = new Set([
  'video_open',
  'observation_goal',
  'observation_coverage',
  'catalog_search',
  'delivery_request',
  'source_resample',
  'evidence_list',
  'observer_guide',
  'observation_query',
  'requirement_query',
  'requirement_expand',
])

function resolveScopedTools(exec) {
  const agentCtx = exec?.agent?.ctx
  if (!agentCtx) return null
  try {
    return typeof agentCtx.tools?.register === 'function' ? agentCtx.tools : null
  } catch {
    return null
  }
}

function collectBranchTools(capabilityId) {
  const cap = CATALOG.capabilities[capabilityId]
  if (!cap) return []
  const names = new Set(cap.tools ?? [])
  for (const childId of cap.children ?? []) {
    for (const t of CATALOG.capabilities[childId]?.tools ?? []) names.add(t)
  }
  return [...names]
}

const timeCondition = new Set([
  'video_open', 'observation_goal', 'catalog_search', 'delivery_request', 'source_resample',
  'evidence_list', 'evidence_reference',
])

function conditionContext(ctx, allowed) {
  return new Proxy(ctx, {
    get(target, key) {
      if (key === 'tools') return {register: def => allowed(def.name) ? target.tools.register(def) : () => {}}
      const value = Reflect.get(target, key, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

export function apply(ctx, config = {}) {
  const condition = config.experimentCondition ?? 'C'
  if (!['A', 'B', 'C'].includes(condition)) throw new Error('Use experimentCondition A, B, or C.')
  const dynamic = condition !== 'A' && config.disclosureMode === 'dynamic'
  const fallbackToStatic = config.fallbackToStatic !== false
  const canCheckSessionScope = config.supportsDynamicRegistration !== false

  const ic01Config = {
    frameLimit: 0,
    ic01: true,
    fullSourceIndex: config.fullSourceIndex !== false,
    stage18Measurement: config.stage18Measurement !== false,
    stage18Evolution: config.stage18Evolution !== false,
    compactToolDescriptions: config.compactToolDescriptions !== false,
    // The integrated candidate uses the validated ISI-02 paths by default.
    // Explicit overrides remain available for compatible diagnostics.
    isi02FeatureStorage: 'zlib',
    isi02LazyTriggerRasters: true,
    ...config,
    experimentCondition: condition,
    _ic01Registration: true,
    ...(condition === 'A' ? {computeRelations: false} : {}),
  }
  if (condition === 'A') ctx = conditionContext(ctx, name => timeCondition.has(name))
  if (condition === 'B') ctx = conditionContext(ctx, name => !['requirement_query','requirement_expand'].includes(name))
  if (!dynamic || !canCheckSessionScope) {
    return offlineApply(ctx, {
      ...ic01Config,
      _disclosureMode: dynamic && fallbackToStatic ? 'static_fallback' : 'static',
    })
  }

  const staticTools = new Map()
  const deferredTools = new Map()
  const sessionExposed = new WeakMap()

  const getSessionExposed = (exec) => {
    const key = exec?.agent?.session ?? exec?.agent
    if (!key || typeof key !== 'object') return new Map()
    if (!sessionExposed.has(key)) sessionExposed.set(key, new Map())
    return sessionExposed.get(key)
  }

  ic01Config._deferredTools = deferredTools
  ic01Config._isToolActive = (exec, toolName) => staticTools.has(toolName) || getSessionExposed(exec).has(toolName)
  ic01Config._disclosureMode = 'dynamic'

  const sessionToolMap = (exec) => {
    const combined = new Map(staticTools)
    for (const [toolName, def] of getSessionExposed(exec)) combined.set(toolName, def)
    return combined
  }

  const wrappedCtx = new Proxy(ctx, {
    get(target, key) {
      if (key !== 'tools') {
        const value = Reflect.get(target, key, target)
        return typeof value === 'function' ? value.bind(target) : value
      }
      return {
        register(tool) {
          if (condition === 'B' && ['requirement_query', 'requirement_expand'].includes(tool.name)) return () => {}
          if (IC01_CORE_AUTONOMOUS_TOOLS.has(tool.name)) {
            if (tool.name !== 'observer_guide') {
              staticTools.set(tool.name, tool)
              return target.tools.register(tool)
            }
            const guideTool = {
              ...tool,
              async execute(args = {}, exec) {
                const exposed = getSessionExposed(exec)
                const scopedTools = resolveScopedTools(exec)
                const supportsScopedRegister = typeof scopedTools?.register === 'function'
                const disclosureStatus = supportsScopedRegister
                  ? 'dynamic_session_registration'
                  : 'dynamic_registration_unavailable_in_host'
                const newlyExposed = []
                const requestedNames = new Set()
                if (args.capability != null) {
                  for (const t of collectBranchTools(args.capability)) requestedNames.add(t)
                  if (args.capability === 'scope_refinement' || args.capability === 'scope_refinement.amr_time_space_refine') {
                    requestedNames.add('amr_scope')
                  }
                  if (args.capability === 'multidimensional_evidence') {
                    requestedNames.add('evidence_views')
                    requestedNames.add('context_resample')
                  }
                }
                if (Array.isArray(args.capabilities)) {
                  for (const capId of args.capabilities) {
                    for (const t of collectBranchTools(capId)) requestedNames.add(t)
                  }
                }
                if (args.tool != null) requestedNames.add(args.tool)
                if (args.manifest === true) {
                  for (const t of deferredTools.keys()) requestedNames.add(t)
                }

                if (supportsScopedRegister) {
                  for (const toolName of requestedNames) {
                    const deferred = deferredTools.get(toolName)
                    if (!deferred || exposed.has(toolName)) continue
                    scopedTools.register(deferred)
                    exposed.set(toolName, deferred)
                    newlyExposed.push(toolName)
                  }
                }

                const visibleMap = sessionToolMap(exec)
                const reply = guideReply(args, visibleMap, ic01Config)
                return {
                  ...reply,
                  disclosure_mode: 'dynamic',
                  disclosure_status: disclosureStatus,
                  ...(newlyExposed.length ? { newly_exposed_tools: newlyExposed } : {}),
                }
              },
            }
            staticTools.set(guideTool.name, guideTool)
            return target.tools.register(guideTool)
          }
          deferredTools.set(tool.name, tool)
          return () => {
            deferredTools.delete(tool.name)
          }
        },
      }
    },
  })

  return offlineApply(wrappedCtx, ic01Config)
}
