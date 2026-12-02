import { apply as base } from '../../video_observer_offline060/index.js'
import { dimensionGuide, overview } from './guide.mjs'

export const name = 'visureach-dimension-evidence-study'
export const inject = ['tools']

export function apply(ctx, config, baseApply=base) {
  const register = tool => {
    if (tool.name !== 'observer_guide') return ctx.tools.register(tool)
    ctx.tools.register({
      ...tool,
      description: tool.description + ' Set dimension to learn how that nomination is measured and what it may miss.',
      parameters: {...tool.parameters, properties:{...tool.parameters.properties,
        dimension:{type:'string', enum:['D1','D2','D3','D4','D5','D6']}}},
      async execute(args = {}, exec) {
        if (args.dimension != null) return dimensionGuide(args.dimension)
        const reply = await tool.execute(args, exec)
        return reply.overview ? {...reply, overview, dimension_lookup:'Pass dimension with D1–D6.'} : reply
      },
    })
  }
  baseApply(new Proxy(ctx, {get(target, key) {
    if (key === 'tools') return {register}
    const value = Reflect.get(target, key, target)
    return typeof value === 'function' ? value.bind(target) : value
  }}), {...config, nominationDetails:true})
}
