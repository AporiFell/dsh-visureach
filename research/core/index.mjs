import { appendFile, realpath } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { apply as baseline } from '../../video_observer_offline060/index.js'

export const name = 'visureach-initial-directory-study'
export const inject = ['tools']

export function apply(ctx, config) {
  const plan=JSON.parse(readFileSync(config.studyPlan,'utf8'))
  const opened=new WeakSet()
  const log=row=>appendFile(config.controlLog, JSON.stringify(row)+'\n','utf8')
  const register=tool=>{
    const catalog=tool.name==='catalog_search'
    const {dimension,...addressParameters} = tool.parameters?.properties ?? {}
    const doc=catalog?{
      description:'Query addresses and times in the initial image directory. This returns metadata only. Choose full native frames independently by frame_id or exact PTS, or freely resample any source interval.',
      parameters:{...tool.parameters,properties:addressParameters}
    }:{}
    ctx.tools.register({...tool,...doc,async execute(args={},exec){
      const session=exec.agent.session
      const began=performance.now()
      try {
        let v
        if(catalog) {
          if(!opened.has(session)) throw new Error('Open the assigned source first.')
          const {start=plan.start,end=plan.end,mode='earliest',cursor=0,page_size=12}=args
          if(start>end) throw new Error('Give start <= end in seconds.')
          const picked=plan.frames.filter(r=>r.seconds>=start&&r.seconds<=end)
          if(mode==='latest') picked.reverse()
          const size=Math.max(1,Math.min(page_size,30)),from=Math.max(0,cursor)
          v={resolved_range:start+'–'+end+' s',clamped:false,matched:picked.length,
             frames:picked.slice(from,from+size).map(r=>`${r.frame_id} | ${r.seconds}s pts=${r.pts}`).join('\n'),
             ...(from+size<picked.length?{next_cursor:from+size}:{}),
             note:'Initial directory. Request exact originals or freely resample any valid source time.'}
        }else{
          if(tool.name==='video_open'&&await realpath(args.path)!==await realpath(config.authorizedSource))
            throw new Error('Open the assigned video only.')
          v=await tool.execute(args,exec)
          if(tool.name==='video_open'){
            if(v.video_sha256!==plan.source_sha256) throw new Error('Assigned source digest mismatch.')
            v={...v,catalog_frames:plan.frames.length}
            opened.add(session)
          }
        }
        await log({tool:tool.name,status:v.status??'completed',images:v.images?.length??0,arguments:args,
          ...(catalog?{returned_directory:v.frames}:{}),elapsed_ms:Math.round(performance.now()-began)})
        return v
      } catch(e){
        await log({tool:tool.name,status:'error',arguments:args,message:e.message})
        throw e
      }
    }})
  }
  baseline(new Proxy(ctx,{get(target,key){
    if(key==='tools')return {register}
    const value=Reflect.get(target,key,target)
    return typeof value==='function'?value.bind(target):value
  }}),config)
  void log({event:'directory_loaded',source_sha256:plan.source_sha256,initial_count:plan.frames.length})
}
