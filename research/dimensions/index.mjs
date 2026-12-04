import { apply as base } from '../../video_observer_offline060/index.js'
import { overview } from './guide.mjs'

export const name = 'visureach-dimension-evidence-study'
export const inject = ['tools']

export function apply(ctx, config = {}, baseApply=base) {
  const toolRegistry = config._toolRegistry instanceof Map ? config._toolRegistry : new Map()
  const register = tool => {
    if (tool.name !== 'observer_guide') {
      toolRegistry.set(tool.name, tool)
      return ctx.tools.register(tool)
    }
    const wrapped = {
      ...tool,
      description: tool.description + ' Set dimension to learn how that nomination is measured and what it may miss.',
      parameters: {...tool.parameters, properties:{...tool.parameters.properties,
        dimension:{type:'string', enum:['D1','D2','D3','D4','D5','D6']}}},
      async execute(args = {}, exec) {
        const reply = await tool.execute(args, exec)
        if (args.dimension != null) return reply
        return reply.overview && args.capability == null && args.tool == null && args.topic == null && !args.manifest
          ? {...reply, overview, dimension_lookup:'Pass dimension with D1–D6.'}
          : reply
      },
    }
    toolRegistry.set(wrapped.name, wrapped)
    return ctx.tools.register(wrapped)
  }
  baseApply(new Proxy(ctx, {get(target, key) {
    if (key === 'tools') return {register}
    const value = Reflect.get(target, key, target)
    return typeof value === 'function' ? value.bind(target) : value
  }}), {...config, nominationDetails:true, _toolRegistry:toolRegistry})
}
