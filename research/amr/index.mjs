import { appendFile, realpath } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { randomUUID, createHash } from 'node:crypto'
import {join} from 'node:path'
import {treeJournal} from './journal.mjs'
import { apply as visureach } from '../../video_observer_offline060/index.js'

export const name='visureach-amr-research'
export const inject=['tools']
const str={type:'string'}, num={type:'number'}, integer={type:'integer'}
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const within=(roi,parent)=>roi[0]>=parent[0]&&roi[1]>=parent[1]
  &&roi[0]+roi[2]<=parent[0]+parent[2]&&roi[1]+roi[3]<=parent[1]+parent[3]
const plain={schema:{type:'object',additionalProperties:true},render:(_,value)=>[{type:'text',text:JSON.stringify(value)}]}
const imagesSchema={type:'array',items:{type:'object',additionalProperties:true}}
const lossless=value=>JSON.parse(JSON.stringify(value))
const page=(rows,a)=>{
  const from=Math.max(0,a.cursor??0), size=Math.min(24,Math.max(1,a.page_size??8))
  return {items:rows.slice(from,from+size),total:rows.length,next_cursor:from+size<rows.length?from+size:null}
}
const AMR_GUIDE='The tree indexes computed evidence and actual sample addresses. Stop hints describe the policy and scope only. Querying or refining a node does not deliver an image. Use delivery_request or source_resample at any legal time; refinement is optional.'

export function apply(ctx,config={},baseApply=visureach) {
  const arm=config.arm??'A2', hierarchical=arm==='A2'
  const policy=config.automaticPolicy??'S0'
  if(!['A0','A1','A2'].includes(arm)||!['S0','S1'].includes(policy)) throw new Error('Use A0/A1/A2 and S0 or S1.')
  if(arm!=='A0'&&(!config.planPath||!config.authorizedSource)) throw new Error('Study modes A1/A2 need a source and prepared plan. See research/amr/README.md.')
  const plan=config.planPath?JSON.parse(readFileSync(config.planPath,'utf8')):null
  const journal=hierarchical&&config.cacheDir?treeJournal(join(config.cacheDir,'amr-computation-v3.sqlite')):null
  const definition='visureach-amr-computation-v3'
  const runtime=config.algorithmBinding??'visureach-v0.6.0-2f17ed1264834245d5c634ecf30baaf47f4996d4'
  const planHash=plan?hash([definition,runtime,createHash('sha256').update(readFileSync(config.planPath)).digest('hex')]):null
  const scopeKey=exec=>String(exec.agent.id)
  const baseMap=()=>new Map((plan?.nodes??[]).map(n=>[n.id,structuredClone(n)]))
  const verifySource=()=>{if(plan&&createHash('sha256').update(readFileSync(config.authorizedSource)).digest('hex')!==plan.sha256)throw new Error('STALE_SOURCE. Restore original bytes or prepare a new plan.')}
  const clock=new Map((plan?.clock??[]).map(r=>[r.pts,r]))
  const tools=new Map(), bindings=new WeakMap(), inFlight=new WeakMap()
  const log=async row=>{if(config.controlLog) await appendFile(config.controlLog,JSON.stringify({at:new Date().toISOString(),...row})+'\n','utf8')}
  const session=(exec)=>{
    verifySource()
    const binding=bindings.get(exec.agent.session)
    if(!binding) throw new Error('Open the assigned source with video_open before asking about its evidence.')
    return binding
  }
  const lookup=(map,key)=>{
    const n=map.get(key)
    if(!n) throw new Error('UNKNOWN_NODE. First use a time-range query, then pass one of its exact node IDs.')
    return n
  }
  const inherited=async(name,args,exec,reason)=>{
    const started=Date.now()
    try {
      const result=await tools.get(name).execute(args,exec)
      await log({event:'tool_compute',tool:name,reason,args,elapsed_ms:Date.now()-started,status:result.status??'computed',
        output_image_count:result.images?.length??0,result_ref:result.result_ref??null})
      return result
    } catch(e) {
      await log({event:'tool_compute',tool:name,reason,args,elapsed_ms:Date.now()-started,status:'failed',error:e.message})
      throw e
    }
  }
  function brief(n) {
    const {id,start,end,bounds_pts,kind,nominees,known_pts,children,parent_id,stops}=n
    const statuses=Object.fromEntries(Object.entries(stops??{}).map(([key,r])=>[key,{state:r[policy],scope:r[policy+'_scope']}]))
    return {id,start,end,bounds_pts,kind,nomination_count:nominees.length,known_original_address_count:known_pts.length,
      policy_hint:{policy,statuses},can_request_time_refinement:hierarchical&&plan.clock.some(r=>r.pts>bounds_pts[0]&&r.pts<bounds_pts[1]),
      ...(hierarchical?{parent_id,children}:{}),physical_continuity:'unknown'}
  }
  const chosenArg={type:'object',properties:{start:num,end:num,cursor:integer,page_size:integer,node_id:str,
    detail:{type:'string',enum:['node','proof','wave','links','guide']}}}

  const toolRegistry = config._toolRegistry instanceof Map ? config._toolRegistry : new Map()
  const registerBaseline=tool=>{
    tools.set(tool.name,tool)
    const extended=hierarchical&&tool.name==='evidence_routes'
    const wrapped = {...tool,...(extended?{parameters:{...tool.parameters,
      properties:{...tool.parameters.properties,amr_node_id:str}},description:tool.description+' Use optional amr_node_id to focus on a known tree node.'}:{}),
      async execute(args,exec){
        if(tool.name==='video_open') {
          if(config.authorizedSource && await realpath(args.path)!==await realpath(config.authorizedSource)) throw new Error('Only the assigned study source can be opened.')
          verifySource()
          const opened=await inherited(tool.name,args,exec,'model')
          if(plan&&opened.video_sha256!==plan.sha256) throw new Error('Source changed; create a fresh plan for this source.')
          if(!bindings.has(exec.agent.session)) {
            const map=baseMap();if(journal)journal.restore(scopeKey(exec),plan.sha256,planHash,map)
            bindings.set(exec.agent.session,map)
          }
          return opened
        }
        if(extended&&args.amr_node_id) {
          const n=lookup(session(exec),args.amr_node_id)
          const {amr_node_id,start,end,...rest}=args
          const lo=Math.max(start??n.start,n.start), hi=Math.min(end??n.end,n.end)
          if(lo>hi) throw new Error('Requested range does not intersect the node.')
          const linked=await inherited(tool.name,{...rest,start:lo,end:hi},exec,'model_node_join')
          return lossless({...linked,amr_node:brief(n),known_calculation_refs:n.calculation_refs??[]})
        }
        return inherited(tool.name,args,exec,'model')
      }}
    toolRegistry.set(wrapped.name, wrapped)
    ctx.tools.register(wrapped)
  }
  baseApply(new Proxy(ctx,{get(t,k){
    if(k==='tools') return {register:registerBaseline}
    const v=Reflect.get(t,k,t);return typeof v==='function'?v.bind(t):v
  }}),{...config,integration:true,_toolRegistry:toolRegistry})
  const additional=[]
  const register=tool=>{additional.push(tool.name);toolRegistry.set(tool.name,tool);ctx.tools.register(tool)}
  if(arm!=='A0') register({name:hierarchical?'amr_query':'investigation_regions',parameters:chosenArg,output:plain,
    description:hierarchical?'Explore a source time range or exact node ID. Optional detail proof, wave, links, or guide. '+AMR_GUIDE:
      'Query the same saved investigation ranges and PTS in a flat list. Use independent original-image tools.',
    async execute(a,exec){
      if(a.detail==='guide') return {purpose:AMR_GUIDE,examples:hierarchical?['amr_query({start:0,end:2})',
        'amr_query({node_id:"source",detail:"wave"})','amr_refine({node_id:"source",mode:"time",reason:"check an uncertain interval"})']:['investigation_regions({start:0,end:2})'],
        recovery:'Use a found ID and actual integer PTS; image-space ROI is [x,y,width,height] in the original.'}
      const map=session(exec)
      await log({event:'amr_query',arm,arguments:a})
      if(!a.node_id) {
        if((a.start??0)>(a.end??Infinity)) throw new Error('Give start <= end in source seconds.')
        return lossless(page([...map.values()].filter(n=>n.start<=(a.end??Infinity)&&n.end>=(a.start??-Infinity)).map(brief),a))
      }
      const n=lookup(map,a.node_id)
      const value={...brief(n),nominees:page(n.nominees,a),original_addresses:page(n.known_pts,a),anchor_pts:n.anchor_pts??[],time_base:plan.time_base,
        unknown_interiors:page(n.unknown_interiors??[],a),native_roi:n.spatial_native,resolution_max_s:n.resolution_max_s,
        source_address_roots:n.source_address_roots??[],scoped_calculations:n.scoped_calculations??[],
        parent_measurements_are_context:n.parent_measurements_are_context??false,
        stops:n.stops,refs:n.calculation_refs??[],original_receipt_ids:n.original_receipt_ids??{},derived_receipt_ids:n.derived_receipt_ids??[]}
      if(a.detail==='wave') value.wave=await inherited('wave_query',{start:n.start,end:n.end,page_size:a.page_size??4},exec,'amr_query')
      if(a.detail==='links') value.links=await inherited('evidence_routes',{start:n.start,end:n.end,page_size:a.page_size??8},exec,'amr_query')
      if(a.detail==='proof') value.proof={anchor_and_signal:n.anchor_and_signal??null,local_measurements:n.local_measurements??null,
        nonhierarchical:page(plan.edges.filter(e=>e.nodes.includes(n.id)),a)}
      return lossless(value)
    }})
  if(hierarchical) register({
    name:'amr_refine',
    description:'Organize an actual temporal or native-pixel comparison under a known node. Reads pixels for calculations and returns scope, source addresses and computation refs. To receive originals or make an observation crop, request them separately.',
    parameters:{type:'object',properties:{node_id:str,mode:{type:'string',enum:['time','space']},
      pts:{type:'array',items:integer},native_xywh:{type:'array',items:integer},reason:str},required:['node_id','mode','reason']},
    output:{schema:{type:'object',properties:{summary:{type:'object',additionalProperties:true},envelope:str,images:imagesSchema},
      required:['summary','envelope','images']},render:(_,v)=>[{type:'text',text:v.envelope+'\n'+JSON.stringify(v.summary)}]},
    async execute(a,exec){
      const map=session(exec),node=lookup(map,a.node_id)
      const [lo,hi]=node.bounds_pts
      const space=a.mode==='space'
      if(!['time','space'].includes(a.mode)||!a.reason?.trim()) throw new Error('Choose time or space and explain the observation purpose.')
      if(a.crop_pts!=null) throw new Error('OBSERVATION_IS_SEPARATE. Use delivery_request and then evidence_crop.')
      const legal=p=>Number.isSafeInteger(p)&&clock.has(p)&&p>=lo&&p<=hi
      let pts=[...new Set(a.pts??[])].sort((a,b)=>a-b)
      let probe,regions=[]
      if(space){
        const roi=a.native_xywh
        if(pts.length<2||!pts.every(legal)) throw new Error('INVALID_PTS. Supply two or more exact source PTS inside the node.')
        if(!roi||roi.length!==4||!roi.every(Number.isSafeInteger)||roi[2]<2||roi[3]<2||
           !within(roi,node.spatial_native??[0,0,plan.width,plan.height]))
          throw new Error('ROI_OUTSIDE_PARENT. Supply an integer rectangle of at least 2x2 within the parent ROI.')
        const [x,y,w,h]=roi,dx=Math.floor(w/2),dy=Math.floor(h/2)
        regions=[[x,y,dx,dy],[x+dx,y,w-dx,dy],[x,y+dy,dx,h-dy],[x+dx,y+dy,w-dx,h-dy]]
      }else{
        const interior=plan.clock.filter(r=>r.pts>lo&&r.pts<hi)
        if(!interior.length) throw new Error('NO_INTERNAL_PTS. Inspect an original or widen the requested time interval.')
        if(pts.length>1||pts[0]!=null&&(!legal(pts[0])||pts[0]===lo||pts[0]===hi))
          throw new Error('INVALID_PTS. Supply one exact interior PTS or omit it to use the midpoint.')
        probe=pts[0]??interior.reduce((best,row)=>Math.abs(row.seconds-(node.start+node.end)/2)<Math.abs(best.seconds-(node.start+node.end)/2)?row:best).pts
        pts=[lo,probe,hi]
      }
      const roi=space?a.native_xywh:node.spatial_native??null
      const key=hash([definition,runtime,plan.sha256,plan.time_base,planHash,node.id,node.bounds_pts,node.spatial_native??null,a.mode,pts,roi])
      const sourceRoots=pts.map(p=>({
        pts:p,frame_id:[plan.sha256,clock.get(p).frame,p,plan.time_base].join(':'),type:'source_address'
      }))
      const reply=(children,scopeCalculations,geometry,temporal,version,faults,cacheHit)=>{
        const data={node:node.id,mode:a.mode,pts,source_address_roots:sourceRoots,
          scoped_calculations:scopeCalculations,children:children.map(brief),version,faults,
          internal_pixel_access_used:scopeCalculations.length>0,observation_images_delivered:0,
          host_status:faults.length?'partial':'computed',cache_hit:cacheHit,geometry,temporal}
        return lossless({summary:data,images:[],
          envelope:'Computation and source addresses. To see an image, request the original; then request an optional observation crop.'})
      }
      const saved=node.children.map(id=>map.get(id)).filter(n=>n?.refinement_key===key)
      if(saved.length){
        const previous=saved[0].refinement_record
        await log({event:'amr_computation_reused',node:node.id,key,pts})
        return reply(saved,previous.calculations,previous.geometry,previous.temporal,previous.version,[],true)
      }
      if(!inFlight.has(map)) inFlight.set(map,new Map())
      const pending=inFlight.get(map)
      const previous=pending.get(key)
      if(previous) return previous
      const execute=async()=>{
        const faults=[],calculations=[]
        const attempt=async(name,args,domain)=>{
          try{
            const r=await inherited(name,args,exec,'amr_refine_compute')
            if(r.status&&r.status!=='completed'&&r.status!=='supported') faults.push({tool:name,status:r.status,domain})
            if(r.result_ref) calculations.push({tool:name,result_ref:r.result_ref,domain})
            return r
          }catch(e){
            faults.push({tool:name,reason:e.message,domain})
            return null
          }
        }
        const localComparison=([reference,...samples])=>attempt('compare_object_views',{
          mode:'direct',prototypes:[{pts:reference,native_xywh:roi}],
          samples:samples.map(p=>({pts:p,native_xywh:roi}))},{pts:[reference,...samples],native_xywh:roi})
        let geometry,temporal
        if(space){
          const r=await localComparison(pts)
          geometry={proof:r?.result_ref??null,state:r?.status==='completed'?'inspect_actual_heldout_scope':'unknown'}
        }else if(roi){
          const measurements=[]
          for(const pair of [[lo,hi],[lo,probe],[probe,hi]]){
            const r=await localComparison(pair)
            measurements.push({pts:pair,ref:r?.result_ref??null,state:r?.status??'unknown'})
          }
          temporal={measurements,native_xywh:roi,path_increment_state:'No distance across ROI fits is assumed comparable.'}
        }else{
          const measurements=[]
          for(const [p,q] of [[lo,hi],[lo,probe],[probe,hi]]){
            const r=await attempt('visual_compare',{pts_a:p,pts_b:q},{pts:[p,q],native_xywh:null})
            const v=r?.channels??r?.summary??{}
            measurements.push({pts:[p,q],ref:r?.result_ref??null,edge:v.edge_xor_fraction_unregistered??null,
              hsv_total_variation:v.hsv_total_variation??null})
          }
          temporal={measurements,scope:'Whole-frame coordinates; no time interpolation or spatial inference.',
            new_minus_old:Object.fromEntries(['edge','hsv_total_variation'].map(k=>[k,
              measurements.every(r=>r[k]!=null)?measurements[1][k]+measurements[2][k]-measurements[0][k]:null]))}
        }
        const referenceIds=calculations.map(c=>c.result_ref)
        const scopes=space?regions.map(roi=>({bounds:[lo,hi],roi})): [[lo,probe],[probe,hi]].map(bounds=>({bounds,roi:node.spatial_native}))
        const batch=randomUUID().slice(0,8)
        const children=scopes.map((child,i)=>{
          const [start,end]=child.bounds
          const direct=space?[]:calculations.filter(({domain})=>domain.pts[0]===start&&domain.pts[1]===end)
          const known=pts.filter(p=>p>=start&&p<=end)
          const resolution=Math.max(0,...known.slice(1).map((p,i)=>clock.get(p).seconds-clock.get(known[i]).seconds))
          return {id:`${node.id}/${space?'R':'T'}${i+1}-${batch}`,parent_id:node.id,children:[],
            kind:space?'session_spatial':'session_temporal',start:clock.get(start).seconds,end:clock.get(end).seconds,bounds_pts:child.bounds,
            nominees:node.nominees.filter(p=>p>=start&&p<=end),known_pts:known,spatial_native:child.roi,
            source_address_roots:sourceRoots.filter(r=>known.includes(r.pts)),scoped_calculations:direct,
            calculation_refs:direct.map(r=>r.result_ref),original_receipt_ids:{},derived_receipt_ids:[],
            parent_measurements_are_context:true,
            unknown_interiors:known.slice(1).map((p,i)=>[known[i],p]).filter(([p,q])=>clock.get(q).frame-clock.get(p).frame>1),
            stops:Object.fromEntries(['gray','hsv','edge','clip'].map(ch=>[ch,{S0:'not_evaluated',S1:'not_evaluated',
              S0_scope:'session_child',S1_scope:'session_child'}])),resolution_max_s:resolution,
            refinement_key:faults.length?null:key,refinement_record:{calculations,geometry,temporal,faults,version:null}}
        })
        const version=journal?.add(scopeKey(exec),plan.sha256,planHash,{parent:node.id,children,refs:referenceIds,scoped_calculations:calculations})??null
        for(const n of children){
          n.refinement_record.version=version
          map.set(n.id,n)
          node.children.push(n.id)
        }
        node.calculation_refs=[...new Set([...(node.calculation_refs??[]),...referenceIds])]
        node.scoped_calculations=[...(node.scoped_calculations??[]),...calculations]
        await log({event:'amr_computation',node:node.id,mode:a.mode,pts,version,faults,calculation_refs:referenceIds,observation_images:0})
        return reply(children,calculations,geometry,temporal,version,faults,false)
      }
      const computation=execute()
      pending.set(key,computation)
      try{return await computation}
      finally{pending.delete(key)}
    }
  })
  void log({event:'tool_surface',tools:[...tools.keys()],additional,arm,automaticPolicy:policy})
}
