import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir, readFile, writeFile} from 'node:fs/promises'
import {join, resolve} from 'node:path'
import {apply} from '../amr/index.mjs'

const [video, run, output, pythonPath] = process.argv.slice(2).map(p=>resolve(p))
await mkdir(output)
const read = async name => JSON.parse(await readFile(join(run,name),'utf8'))
const {source_sha256:sha256,stream,frames:clock} = await read('clock.json')
const scan = await read('base_scan.json')
const coarse = await read('A/receipt.json')
const candidates = scan.investigation_ranges.filter(r=>r.source_indices[1]-r.source_indices[0]>1)
const nodes = [{id:'source',kind:'source',parent_id:null,start:clock[0].seconds,end:clock.at(-1).seconds,
  bounds_pts:[clock[0].pts,clock.at(-1).pts],known_pts:coarse.pool.map(r=>r.pts),
  children:candidates.map((_,i)=>'scan-'+i),nominees:[],stops:{}}]
for (const [i,r] of candidates.entries()) nodes.push({id:'scan-'+i,kind:'scan_cue_coarse_range',parent_id:'source',
  start:r.start,end:r.end,bounds_pts:r.bounds_pts,known_pts:r.bounds_pts,children:[],nominees:[],stops:{}})
const plan = {sha256,width:stream.width,height:stream.height,time_base:stream.time_base,clock,nodes,edges:[]}
const planPath = join(output,'plan.json')
await writeFile(planPath,JSON.stringify(plan))
const registered = new Map()
const attaches = []
const services = {llm:{resolveModelInfo:async()=>({inputModalities:['image']})},
  attachments:{saveImage:async({data,mediaType})=>{
    const sha=createHash('sha256').update(data).digest('hex')
    attaches.push(sha)
    return {attachmentId:'sha256:'+sha,mediaType,width:data.readUInt32BE(16),height:data.readUInt32BE(20),bytes:data.length}
  }}}
const ctx={effect:f=>f(),tools:{register:t=>registered.set(t.name,t)},get:k=>services[k]}
const exec={agent:{id:'scan-amr-check',session:{requestHeader:()=>({config:{provider:'engineering',model:'engineering'}})}}}
apply(ctx,{arm:'A2',authorizedSource:video,pythonPath,planPath,cacheDir:join(output,'cache'),controlLog:join(output,'calls.jsonl')})
const call=(name,args)=>registered.get(name).execute(args,exec)
const bound = await call('video_open',{path:video})
assert.equal(bound.video_sha256,sha256)
await call('observation_goal',{goal:'Investigate coarse ranges independently proposed by a native raster scan.'})
const trigger = await call('change_triggers',{page_size:30})
const rows = []
for (const n of nodes.slice(1)) {
  const found = await call('amr_query',{node_id:n.id,detail:'proof'})
  assert.equal(found.id,n.id)
  const result=await call('amr_refine',{node_id:n.id,mode:'time',reason:'Inspect the midpoint of this base-scan cue range.'})
  assert.equal(result.images.length,0)
  const {pts,children,scoped_calculations} = result.summary
  const detail = scoped_calculations.find(x=>x.result_ref)
  if (detail) await call('evidence_detail',{result_ref:detail.result_ref})
  rows.push({id:n.id,bounds_pts:n.bounds_pts,pts,
    midpoint_pts:pts.filter(p=>!n.bounds_pts.includes(p)),
    child_count:children.length,scoped_calculations,refine_attachments:result.images.length})
}
assert.equal(attaches.length,0)
// Materialize all refined midpoints on demand. No evaluation address enters the plan or this list.
for (const row of rows) if (row.midpoint_pts.length) {
  const requested = await call('delivery_request',{pts:row.midpoint_pts,reason:'Verify scanned change candidates on native originals.'})
  row.explicit_images = requested.images
}
await writeFile(join(output,'result.json'),JSON.stringify({source_sha256:sha256,time_base:stream.time_base,
  scan_ranges:scan.investigation_ranges.length,eligible_ranges:candidates.length,refined_rows:rows,
  prior_trigger_ref:trigger.result_ref, explicit_original_attachments:attaches.length,model_calls:0},null,2))
