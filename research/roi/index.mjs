import { appendFile, realpath } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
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
  const detailIndex = new Map()
  if (config.studyCatalogue) {
    const bytes = readFileSync(config.studyCatalogue)
    if(createHash('sha256').update(bytes).digest('hex') !== plan.catalogue_sha256)
      throw new Error('Spatial evidence catalogue signature did not match its study plan.')
    const catalogue = JSON.parse(bytes.toString('utf8'))
    if(catalogue.source.sha256 !== plan.source_sha256 || catalogue.frames.length !== plan.catalogue_frames)
      throw new Error('Spatial evidence catalogue does not match this study source.')
    for(const frame of catalogue.frames) detailIndex.set(frame.pts,frame)
  }
  const opened = new WeakSet()
  const log = row => appendFile(config.controlLog,JSON.stringify(row)+'\n','utf8')
  const register = tool => {
    const offerExactSupport = tool.name==='evidence_search' && Boolean(config.studyCatalogue)
    const parameters = offerExactSupport ? {...tool.parameters,properties:{...tool.parameters.properties,
      measurement_pts:{type:'integer',description:'Optional exact catalogue source PTS. Returns measured spatial supports with source references in pages.'}
    }} : tool.parameters
    ctx.tools.register({...tool,parameters,async execute(args={},exec){
    const started = performance.now()
    const alias = exec.agent.session
    try {
      if(tool.name === 'video_open' && await realpath(args.path) !== await realpath(config.authorizedSource)) {
        throw new Error('Open the assigned local video.')
      }
      let value
      if(offerExactSupport && args.measurement_pts != null) {
        if(!opened.has(alias)) throw new Error('Open the assigned source before querying exact support.')
        if(!Number.isSafeInteger(args.measurement_pts)) throw new Error('Use a real integer source PTS.')
        const frame = detailIndex.get(args.measurement_pts)
        if(!frame) throw new Error('PTS has no study catalogue entry. Use catalog_search for exact addresses.')
        const all = frame.nominations.filter(n=>n.measurement && (!args.dimension || args.dimension===n.dimension_id))
        const from = Math.max(0,args.cursor??0), size = Math.max(1,Math.min(30,args.page_size??10))
        value = {status:'completed',source_sha256:plan.source_sha256,pts:frame.pts,frame_id:frame.frame_id,time_base:frame.time_base,
          items:all.slice(from,from+size).map(n=>({dimension:n.dimension_id,role:n.role,
            evidence_root_ids:n.evidence_root_ids,source_comparison_frames:n.comparison_frame_ids,measurement:n.measurement})),
          total:all.length,next_cursor:from+size<all.length?from+size:null,
          scope:'Measured analysis pixel supports. Shared comparison roots mark dependent evidence.'}
      } else {
        value = await tool.execute(args,exec)
      }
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
      if(!config.roiNavigation && navigation.has(name) && !args.xywh_analysis && args.measurement_pts==null)
        value = projectedMetadata(name,value)
      await log({tool:name,status:value.status??'completed',images:value.images?.length??0,
        elapsed_ms:Math.round(performance.now()-started),nav_hints:hints,arguments:args})
      return value
    } catch(error) {
      await log({tool:tool.name,status:'error',arguments:args,message:error.message})
      throw error
    }
    }})
  }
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
