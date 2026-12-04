import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {apply} from './index.mjs'

const [directory,out,pythonPath,release] = process.argv.slice(2).map(p=>resolve(p))
await mkdir(out)
const hash = raw=>createHash('sha256').update(raw).digest('hex')
const read = async name=>JSON.parse(await readFile(join(directory,name)))
const evidence = await read('routes.json')
const manifest = await read('manifest.json')
const video = manifest.video_path
const bindingSha = hash(await readFile(join(directory,'binding.json')))
const goal = 'Verify the same legal native source and inspect optional evidence metadata.'
const address = manifest.pool.find(r=>r.in_catalog&&evidence.per_pts[r.pts]?.length&&evidence.domains_by_pts[r.pts]?.length)
assert.ok(address)
const sequence = evidence.evolution[0]
assert.ok(sequence)
const clock = manifest.pool.map(r=>({pts:r.pts,seconds:r.seconds,frame:r.source_frame}))
const parents = sequence.pts.slice(0,2)
const time = new Map(clock.map(r=>[r.pts,r.seconds]))
assert.ok(clock.some(r=>parents[0]<r.pts && r.pts<parents[1]))
const planPath = join(out,'plan.json')
await writeFile(planPath,JSON.stringify({sha256:manifest.video_sha256,
  width:manifest.probe.width,height:manifest.probe.height,time_base:manifest.time_base,clock,edges:[],
  nodes:[{id:'source',kind:'source',parent_id:null,start:clock[0].seconds,end:clock.at(-1).seconds,
    bounds_pts:[clock[0].pts,clock.at(-1).pts],known_pts:manifest.pool.filter(p=>p.in_catalog).map(p=>p.pts),
    children:['investigation'],nominees:[],stops:{}},
  {id:'investigation',kind:'scoped_comparison',parent_id:'source',start:time.get(parents[0]),end:time.get(parents[1]),
    bounds_pts:parents,known_pts:parents,children:[],nominees:[],stops:{}}]}))
let attachments=0
const services={
  llm:{resolveModelInfo:async()=>({inputModalities:['image']})},
  attachments:{saveImage:async({data,mediaType})=>{
    attachments++
    return {attachmentId:'sha256:'+hash(data),mediaType,width:data.readUInt32BE(16),height:data.readUInt32BE(20),bytes:data.length}
  }},
}
function setup(mode,amrEnabled=false,sha=bindingSha) {
  const tools=new Map()
  apply({effect:f=>f(),tools:{register:t=>tools.set(t.name,t)},get:k=>services[k]},
    {authorizedSource:video,studyBundle:{directory,bindingSha:sha},navigationMode:mode,amrEnabled,planPath,
      cacheDir:join(out,'cache'),pythonPath,processLocks:false,controlLog:join(out,'calls.jsonl')})
  const exec={agent:{id:'candidate-'+mode,session:{requestHeader:()=>({config:{provider:'engineering',model:'engineering'}})}}}
  return {tools,call:async(name,args)=>{
    const t=tools.get(name)
    const value=await t.execute(args,exec)
    assert.ok(Array.isArray(t.output.render(args,value)))
    return value
  }}
}
await assert.rejects(setup('D',false,'wrong-key').call('video_open',{path:video}),/bundle binding changed/)
const outcomes={}
const held=[]
for(const mode of ['A','B','C','D']) {
  const {tools,call}=setup(mode,mode==='D')
  const opened=await call('video_open',{path:video})
  await call('observation_goal',{goal})
  assert.equal(opened.video_sha256,manifest.video_sha256)
  assert.equal(opened.sampled_frames,manifest.sampled_frame_count)
  assert.equal(opened.catalog_frames,manifest.catalog_frame_count)
  let guide=false,overlay=false,routeCount=0
  const listing=await call('catalog_search',{start:address.seconds-.000001,end:address.seconds+.000001})
  assert.ok(listing.frames.includes(address.frame_id))
  if(mode==='A') {
    assert.ok(!listing.frames.includes(' | [D'))
    assert.ok(!tools.has('evidence_search'))
  } else {
    guide=(await call('observer_guide',{dimension:'D3'})).dimension==='D3'
    assert.ok(guide)
    const why=await call('evidence_search',{nomination_pts:address.pts})
    assert.ok(why.total>0)
    const argument=tools.get('evidence_routes').parameters.properties.channel.enum
    assert.equal(argument.includes('local_measurement'),mode==='C'||mode==='D')
    assert.equal(argument.includes('relation_evolution'),mode==='D')
    if(mode==='C'||mode==='D') {
      const domains=await call('evidence_routes',{channel:'local_measurement',anchor_pts:address.pts})
      const pairs=await call('evidence_routes',{channel:'local_relation',anchor_pts:address.pts})
      assert.ok(domains.total>0 && pairs.total>0)
      const fig=await call('relation_figure2',{pts:address.pts})
      const support=await call('evidence_detail',{result_ref:fig.result_ref,path:['figure1','scoped_observations','count']})
      const links=await call('evidence_detail',{result_ref:fig.result_ref,path:['figure2','scoped_relationships','count']})
      assert.ok(support.value>0 && links.value>0)
      overlay=true
    }
    if(mode==='D') {
      const result=await call('evidence_routes',{channel:'relation_evolution',anchor_pts:sequence.pts[1]})
      assert.ok(result.total>0)
      routeCount=result.total
    }
  }
  assert.equal(attachments,held.length)
  if (mode==='D') {
    const query=await call('amr_query',{node_id:'investigation',detail:'proof'})
    assert.deepEqual(query.bounds_pts,parents)
    const refined=await call('amr_refine',{node_id:'investigation',mode:'time',reason:'Trace a real interval independently of viewing.'})
    assert.equal(refined.images.length,0)
    assert.ok(refined.summary.scoped_calculations.length>0)
    const region=[Math.floor(manifest.probe.width/4),Math.floor(manifest.probe.height/4),
      Math.floor(manifest.probe.width/4),Math.floor(manifest.probe.height/4)]
    const spatial=await call('amr_refine',{node_id:'investigation',mode:'space',native_xywh:region,
      pts:parents,reason:'Measure smaller spatial support at the same exact native addresses.'})
    assert.equal(spatial.images.length,0)
    assert.equal(spatial.summary.children.length,4)
    assert.ok(spatial.summary.scoped_calculations.length>0)
    outcomes.amr={time:refined.summary,space:spatial.summary}
  } else assert.ok(!tools.has('amr_query'))
  const original=await call('delivery_request',{pts:[address.pts],reason:'Verify the same address across optional study surfaces.'})
  held.push(original.images[0].attachmentId)
  outcomes[mode]={catalogue:opened.catalog_frames,guide,overlay,routeCount}
}
assert.equal(new Set(held).size,1)
assert.equal(attachments,4)
if (release) {
  const published = await import(pathToFileURL(join(release,'index.js')))
  const tools = new Map()
  published.apply({effect:f=>f(),tools:{register:t=>tools.set(t.name,t)},get:k=>services[k]},
    {cacheDir:join(out,'published-cache'),pythonPath,processLocks:false})
  const exec={agent:{id:'published-release',session:{requestHeader:()=>({config:{provider:'engineering',model:'engineering'}})}}}
  const call=(name,args)=>tools.get(name).execute(args,exec)
  const base = await call('video_open',{path:video})
  assert.equal(base.video_sha256,manifest.video_sha256)
  await call('observation_goal',{goal})
  const actual = await call('delivery_request',{pts:[address.pts],reason:'Read the identical legal PTS from the published package.'})
  assert.equal(actual.images[0].attachmentId,held[0])
  outcomes.published={catalogue:base.catalog_frames,identical_native_bytes:true}
}
await writeFile(join(out,'result.json'),JSON.stringify({actual_source_pts:address.pts,source_sha256:manifest.video_sha256,
  native_attachment_id:held[0],total_originals:attachments,metadata_images:0,across_modes:outcomes,models:0},null,2))
