import { apply as stage18Apply } from '../stage18/index.mjs'
import { apply as offlineApply } from '../../video_observer_offline060/index.js'
import { CATALOG, expandCapability } from '../../video_observer_offline060/capability_catalog.js'
import { guideReply } from '../../video_observer_offline060/guide.js'

export const name = 'visureach-capability-directory'
export const inject = ['tools']

export const CORE_AUTONOMOUS_TOOLS = new Set([
  'video_open',
  'observation_goal',
  'observation_coverage',
  'catalog_search',
  'delivery_request',
  'source_resample',
  'evidence_list',
  'observer_guide',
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
    for (const tool of CATALOG.capabilities[childId]?.tools ?? []) names.add(tool)
  }
  return [...names]
}

export function apply(ctx, config = {}) {
  const dynamic = config.disclosureMode === 'dynamic'
  const fallbackToStatic = config.fallbackToStatic !== false
  const canCheckSessionScope = config.supportsDynamicRegistration !== false
  const baseProfile = config.studyBundle && config.authorizedSource ? stage18Apply : offlineApply

  if (!dynamic || !canCheckSessionScope || config.navigationMode === 'A') {
    return baseProfile(ctx, {
      compactToolDescriptions: true,
      ...config,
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
          if (CORE_AUTONOMOUS_TOOLS.has(tool.name)) {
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
                const newlyExposed = []
                let disclosureStatus = supportsScopedRegister
                  ? 'dynamic_session_registration'
                  : 'dynamic_registration_unavailable_in_host'

                const requestedNames = new Set()
                if (args.capability != null) {
                  for (const t of collectBranchTools(args.capability)) requestedNames.add(t)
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
                const reply = guideReply(args, visibleMap, config)

                // Annotate any still-deferred tools accurately so callers know they
                // are not yet callable until disclosed via observer_guide.
                if (args.capability != null && reply.availability) {
                  const stillDeferred = (reply.tools ?? []).filter((n) => deferredTools.has(n) && !visibleMap.has(n))
                  if (stillDeferred.length > 0) {
                    reply.deferred_tools = stillDeferred
                    reply.disclosure_status = disclosureStatus
                  }
                }
                if (args.manifest === true) {
                  reply.deferred_tools = [...deferredTools.keys()].filter((n) => !visibleMap.has(n))
                }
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
          return () => { deferredTools.delete(tool.name) }
        },
      }
    },
  })

  baseProfile(wrappedCtx, {
    compactToolDescriptions: true,
    ...config,
  })
}
