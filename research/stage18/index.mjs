import {apply as amr} from '../amr/index.mjs'
import {apply as dimensions} from '../dimensions/index.mjs'
import {apply as offline} from '../../video_observer_offline060/index.js'

export const name = 'visureach-offline-development-candidate'
export const inject = ['tools']
const algorithm = 'evidenweft-cc08873b7108f37a46fb9a107ce6d7932553a358'
const recipes = [
  '1c46f9953ed4024dc9f764de63749490fd1ed6b1a5d946b723ca1e3c95bddf20',
  '6b0e82c8d539c46ee927ac98788e6d399146443a42cabb80cd72637ab76b25f1',
]

export function apply(ctx, config = {}) {
  const mode = config.navigationMode ?? 'D'
  if (!['A','B','C','D'].includes(mode) || !config.studyBundle || !config.authorizedSource) {
    throw new Error('Supply an assigned original, a signed candidate bundle and navigation mode A/B/C/D.')
  }
  const wrapped = new Proxy(ctx, {get(target,key) {
    if (key !== 'tools') {
      const value = Reflect.get(target,key,target)
      return typeof value === 'function' ? value.bind(target) : value
    }
    return { register(tool) {
      if (mode !== 'A') return target.tools.register(tool)
      if (tool.name === 'wave_query') return
      if (tool.name === 'catalog_search') {
        const { dimension, ...properties } = tool.parameters.properties
        return target.tools.register({...tool,
          description:'Query original addresses and source times in the common signed catalogue.',
          parameters:{...tool.parameters,properties},
          async execute(args,exec) {
            const { dimension, ...query } = args ?? {}
            const value = await tool.execute(query,exec)
            return {...value,frames:value.frames.split('\n').map(line=>line.split(' | ').slice(0,2).join(' | ')).join('\n'),
              note:'Use exact PTS or source seconds to read any legal original.'}
          },
        })
      }
      if (tool.name === 'video_open') return target.tools.register({...tool,
        output:{...tool.output,render:(_,value)=>[{type:'text',text:JSON.stringify(value)}]},
        async execute(args,exec) {
          const { nominations_by_dimension, ...result } = await tool.execute(args,exec)
          return result
        },
      })
      return target.tools.register(tool)
    }}
  }})
  const measurement = mode === 'C' || mode === 'D'
  const profile = {...config,stage18CatalogueOnly:true,stage18Measurement:measurement,stage18Evolution:mode==='D',
    researchNavigation:measurement && config.researchNavigation !== false,
    algorithmBinding:algorithm,studyBundle:{...config.studyBundle,recipes},
    ...(mode==='A'?{guide:false,evidenceSearch:false,researchNavigation:false,graphNavigation:false,changeNavigation:false,linkedRetrieval:false}:{}),
    arm:config.amrEnabled ? 'A2' : 'A0'}
  amr(wrapped,profile,mode === 'A' ? offline : (w,c) => dimensions(w,c,offline))
}
