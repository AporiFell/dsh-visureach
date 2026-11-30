import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {apply} from './index.mjs'

const [videoArg,outputArg,pythonArg,observationArgument] = process.argv.slice(2)
const [video,output,python] = [videoArg,outputArg,pythonArg].map(p=>resolve(p))
await mkdir(output,{recursive:false})
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const sha=digest(await readFile(video))
const probed=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_frames',
  '-show_streams','-show_entries','frame=best_effort_timestamp:stream=time_base,width,height','-of','json',video],{encoding:'utf8'}))
const {width,height,time_base}=probed.streams[0]
const [num,den]=time_base.split('/').map(Number)
const clock=probed.frames.map((p,frame)=>({pts:p.best_effort_timestamp,frame,seconds:p.best_effort_timestamp*num/den}))
assert.ok(clock.length>=15)
const [lo,x,y,hi]=[2,5,8,12].map(i=>clock[i].pts)
const [w,h]=[Math.floor(width/2),Math.floor(height/2)]
const region=[0,0,w,h]
const source={id:'source',kind:'source',children:[],bounds_pts:[lo,hi],start:clock[2].seconds,end:clock[12].seconds,
  parent_id:null,known_pts:[lo,hi],nominees:[],stops:{gray:{S0:'stopped',S0_scope:'test_fixture'}}}
const planPath=join(output,'plan.json')
await writeFile(planPath,JSON.stringify({sha256:sha,width,height,time_base,clock,nodes:[source],edges:[]}))
const payloads=new Map()
const calls=[]
const services={
  llm:{resolveModelInfo:async()=>({inputModalities:['image']})},
  attachments:{saveImage:async({data,mediaType})=>{
    const key=digest(data)
    payloads.set(key,data)
    return {attachmentId:'sha256:'+key,mediaType,width:data.readUInt32BE(16),height:data.readUInt32BE(20),bytes:data.length}
  }}
}
function bind(id,arm='A2'){
  const tools=new Map()
  const exec={agent:{id,session:{requestHeader:()=>({config:{provider:'engineering-test',model:'engineering-test'}})}}}
  apply({effect:f=>f(),tools:{register:t=>tools.set(t.name,t)},get:k=>services[k]},
    {arm,automaticPolicy:'S0',...(arm==='A0'?{}:{planPath,authorizedSource:video}),cacheDir:join(output,'cache'),
      pythonPath:python,controlLog:join(output,'tools.jsonl'),compactEvidence:false})
  return async(tool,args)=>{
    if(!tools.has(tool)) throw new Error('TOOL_UNAVAILABLE: '+tool)
    const result=await tools.get(tool).execute(args,exec)
    calls.push({tool,images:result.images?.length??0})
    return result
  }
}
const call=bind('scope-check')
await call('video_open',{path:video})
await call('observation_goal',{goal:'Check actual native scopes and evidence retrieval.'})
const time=await call('amr_refine',{node_id:'source',mode:'time',pts:[y],reason:'Inspect the two actual subintervals.'})
assert.equal(time.images.length,0)
const parent=time.summary.children[0].id
const spaceArgs={node_id:parent,mode:'space',pts:[lo,x],native_xywh:region,reason:'Inspect this local comparison.'}
const spatial=await call('amr_refine',spaceArgs)
assert.equal(spatial.summary.children.length,4)
const [child]=spatial.summary.children
const first=await call('amr_query',{node_id:child.id,detail:'proof'})
assert.ok(first.source_address_roots.length===2&&first.scoped_calculations.length===0)
assert.equal(spatial.summary.scoped_calculations[0].domain.native_xywh.join(','),region.join(','))
await assert.rejects(call('amr_refine',{...spaceArgs,node_id:child.id,native_xywh:region}),/ROI_OUTSIDE_PARENT/)
await assert.rejects(call('amr_refine',{...spaceArgs,crop_pts:x}),/OBSERVATION_IS_SEPARATE/)
const request={...spaceArgs,node_id:child.id,native_xywh:first.native_roi}
const [nested,sameNested]=await Promise.all([call('amr_refine',request),call('amr_refine',request)])
assert.equal(nested.images.length,0)
assert.deepEqual(nested.summary.children,sameNested.summary.children)
const independent=await call('amr_refine',{node_id:child.id,mode:'time',pts:[x],reason:'Try a shorter interval inside the spatial node.'})
const inherited=await call('amr_query',{node_id:independent.summary.children[0].id,detail:'proof'})
assert.deepEqual(inherited.native_roi,first.native_roi)
assert.equal(inherited.scoped_calculations.length,1)
assert.deepEqual(inherited.scoped_calculations[0].domain,{pts:[lo,x],native_xywh:first.native_roi})
assert.ok(independent.summary.temporal.measurements.every(r=>r.ref))
const again=await call('amr_refine',spaceArgs)
assert.equal(again.summary.cache_hit,true)
assert.deepEqual(again.summary.children.map(x=>x.id),spatial.summary.children.map(x=>x.id))
const reopen=bind('scope-check')
await reopen('video_open',{path:video})
const restored=await reopen('amr_refine',spaceArgs)
assert.equal(restored.summary.cache_hit,true)
assert.ok(restored.summary.version>0)
assert.deepEqual(restored.summary.children,again.summary.children)
const reference=await reopen('evidence_detail',{result_ref:spatial.summary.scoped_calculations[0].result_ref,path:['rows']})
assert.ok(reference)
const isolated=bind('another-observer')
await isolated('video_open',{path:video})
await assert.rejects(isolated('amr_query',{node_id:child.id}),/UNKNOWN_NODE/)
assert.equal(payloads.size,0)
const observationPts=observationArgument===undefined?x:Number(observationArgument)
assert.ok(clock.some(frame=>frame.pts===observationPts))
const noAmr=bind('without-amr','A0')
await noAmr('video_open',{path:video})
await noAmr('observation_goal',{goal:'Check the same explicit original without the AMR study tools.'})
await assert.rejects(noAmr('amr_refine',request),/TOOL_UNAVAILABLE/)
const baseline=await noAmr('delivery_request',{pts:[observationPts],reason:'Verify original source access when AMR is off.'})
assert.equal(baseline.images.length,1)
const original=await reopen('delivery_request',{pts:[observationPts],reason:'Explicit observation of this source pixel array.'})
assert.equal(original.images.length,1)
assert.equal(baseline.images[0].attachmentId,original.images[0].attachmentId)
const id=original.envelope.match(/evidence_id=(ev-[a-f0-9]+)/)?.[1]
assert.ok(id)
const cut=await reopen('evidence_crop',{evidence_id:id,native_xywh:first.native_roi,reason:'Explicit observation crop.'})
assert.equal(cut.images.length,1)
const detail=JSON.parse(cut.description)
assert.equal(detail.parent_evidence_id,id)
assert.equal(detail.pts,observationPts)
for(const [sha,buffer] of payloads) await writeFile(join(output,sha+'.png'),buffer)
await writeFile(join(output,'result.json'),JSON.stringify({source_sha256:sha,time_base,pts:[lo,x,y,hi],
  nesting:true,repeated_and_restored_cache:true,scope_isolated:true,geometry_reference_reopened:Boolean(reference),
  original_refs:[original.images[0].attachmentId,cut.images[0].attachmentId],
  scope_on_temporal_child:inherited.native_roi,original_png_copies:payloads.size,
  explicit_observation_pts:observationPts,
  explicit_observation_images:2,base_control_observation_images:1,amr_observation_images:0,
  temporal_roi_scope_computed:true,base_original_matches_with_amr_disabled:true,calls},null,2))
