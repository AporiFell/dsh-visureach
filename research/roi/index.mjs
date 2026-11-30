import { appendFile, realpath } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { apply as frozenApply } from '../../video_observer_offline060/index.js'

export const name = 'visureach-roi-study'
export const inject = ['tools']
const navigation = new Set(['evidence_search', 'change_search', 'evidence_routes'])

function projectedMetadata(tool, value) {
  if (tool === 'evidence_search') {
    return {...value, items:value.items?.map(row=>({...row,evidence:row.evidence.map(observation=>{
      const {region_xywh_analysis, relationship_measurement, ...metadata} = observation
      return metadata
    })}))}
  }
  if (tool === 'change_search') {
    return {...value, items:value.items?.map(({region,...row})=>row)}
  }
  return value
}

export function apply(ctx, config) {
  const plan = JSON.parse(readFileSync(config.studyPlan, 'utf8'))
  const opened = new WeakSet()
  const log = row => appendFile(config.controlLog,JSON.stringify(row)+'\n','utf8')
  const register = tool => ctx.tools.register({...tool, async execute(args={},exec){
    const started = performance.now()
    const alias = exec.agent.session
    try {
      if(tool.name === 'video_open' && await realpath(args.path) !== await realpath(config.authorizedSource)) {
        throw new Error('Open the assigned local video.')
      }
      let value = await tool.execute(args,exec)
      if(tool.name === 'video_open') {
        if(value.video_sha256 !== plan.source_sha256 || value.catalog_frames !== plan.catalogue_frames)
          throw new Error('Research source or catalogue binding mismatch.')
        opened.add(alias)
      }
      const name = tool.name
      let hints = 0
      if(name==='catalog_search' && opened.has(alias) && config.roiNavigation && config.showResearchHints) {
        const frames = value.frames.split('\n').map(line=>{
          const tick = line.match(/\bpts=(-?\d+)/)?.[1]
          const hint = plan.by_pts[tick]
          if(!hint) return line
          hints++
          return line + ' | optional local measurement vicinity ' + JSON.stringify(hint)
        }).join('\n')
        value = {...value,frames}
      }
      // Only unsolicited catalogue navigation coordinates are suppressed. User-requested
      // ROI filters, actual measurements, evidence-detail queries and delivery stay available.
      if(!config.roiNavigation && navigation.has(name) && !args.xywh_analysis) value = projectedMetadata(name,value)
      await log({tool:name,status:value.status??'completed',images:value.images?.length??0,
        elapsed_ms:Math.round(performance.now()-started),nav_hints:hints,arguments:args})
      return value
    } catch(error) {
      await log({tool:tool.name,status:'error',arguments:args,message:error.message})
      throw error
    }
  }})
  frozenApply(new Proxy(ctx,{
    get(target,key) {
      if(key==='tools') return {register}
      const value = Reflect.get(target,key,target)
      return typeof value==='function' ? value.bind(target) : value
    }
  }),config)
  void log({event:'profile_loaded',nav_hints_enabled:config.roiNavigation,
    source_sha256:plan.source_sha256,catalogue_frames:plan.catalogue_frames})
}
