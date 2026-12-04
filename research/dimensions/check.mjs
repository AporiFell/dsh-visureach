import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { apply as study } from './index.mjs'
import { apply as base } from '../../video_observer_offline060/index.js'

const [video, candidateCatalog, output, pythonPath, seedPlan] = process.argv.slice(2).map(p => resolve(p))
await mkdir(output)
const catalogueBytes = await readFile(candidateCatalog)
const candidates = JSON.parse(catalogueBytes)
const dimensions = ['D1','D2','D3','D4','D5','D6']
const videoHash = createHash('sha256').update(await readFile(video)).digest('hex')
assert.equal(candidates.source.sha256, videoHash)
const attachments = []
const services = {llm:{resolveModelInfo:async()=>({inputModalities:['image']})},
  attachments:{saveImage:async({data,mediaType})=>{
    const sha = createHash('sha256').update(data).digest('hex')
    attachments.push(sha)
    return {attachmentId:'sha256:'+sha,mediaType,width:data.readUInt32BE(16),height:data.readUInt32BE(20),bytes:data.length}
  }}}

const cacheDir = join(output,'cache')
if (seedPlan) {
  const plan = JSON.parse(await readFile(seedPlan,'utf8'))
  assert.equal(plan.catalogue_sha256,createHash('sha256').update(catalogueBytes).digest('hex'))
  assert.equal(plan.source_sha256,videoHash)
  const prepared = dirname(candidateCatalog)
  const inputs = JSON.parse(await readFile(join(prepared,'manifest.json'),'utf8'))
  const cached = join(cacheDir,'observer-index-v5',videoHash+'-fps5')
  await mkdir(cached,{recursive:true})
  for (const item of ['catalog','index','wave']) {
    await copyFile(join(prepared,item+'.json'),join(cached,item+'.json'))
    inputs[item+'_path'] = join(cached,item+'.json')
  }
  await writeFile(join(cached,'manifest.json'),JSON.stringify(inputs))
}
const make = async (plugin, id) => {
  const tools = new Map()
  const session = {requestHeader:()=>({config:{provider:'engineering',model:'engineering'}})}
  const exec = {agent:{id,session}}
  plugin({effect:fn=>fn(), tools:{register:t=>tools.set(t.name,t)}, get:key=>services[key]},
    {cacheDir,pythonPath,...(seedPlan ? {researchNavigation:false} : {})})
  const call = async (name, args) => {
    const tool = tools.get(name)
    const value = await tool.execute(args, exec)
    const rendered = tool.output.render(args,value)
    assert.ok(Array.isArray(rendered))
    return value
  }
  return {call, tools}
}
const original = await make(base,'baseline')
const now = await make(study,'dimensions')
assert.deepEqual([...original.tools.keys()], [...now.tools.keys()])
assert.ok(!Object.hasOwn(original.tools.get('evidence_search').parameters.properties,'nomination_pts'))
assert.equal((await now.call('observer_guide',{})).overview.length < 650,true)
for (const dimension of dimensions) {
  const result = await now.call('observer_guide',{dimension})
  assert.equal(result.dimension,dimension)
  for (const field of ['queryable','judgment','limits','boundary']) assert.ok(result[field])
}
assert.equal((await now.call('observer_guide',{dimension:'D7'})).status,'unknown_dimension')
await original.call('video_open',{path:video})
const bound = await now.call('video_open',{path:video})
assert.equal(bound.video_sha256,videoHash)
await now.call('observation_goal',{goal:'Verify nomination reasons, their references, and free source sampling.'})
const ledger = {}
for (const dimension of dimensions) {
  const filter = {dimension,mode:'earliest',page_size:4}
  const found = await now.call('catalog_search',filter)
  const comparison = await original.call('catalog_search',filter)
  assert.equal(found.frames,comparison.frames)
  if (!found.matched) {
    ledger[dimension] = {matched:0}
    continue
  }
  const tick = Number(found.frames.match(/pts=(-?\d+)/)[1])
  const reason = await now.call('evidence_search',{nomination_pts:tick,dimension,page_size:1})
  assert.equal(reason.reasons[0].dimension,dimension)
  assert.ok(reason.page_distinct_root_ids.length && reason.result_ref && reason.nomination_details.count===1)
  const result = await now.call('evidence_detail',{result_ref:reason.result_ref,path:['nomination_details','0']})
  assert.ok(result.entries.some(x=>x.key==='comparison_frame_ids'))
  const roots = await now.call('evidence_detail',{result_ref:reason.result_ref,path:['nomination_details','0','evidence_root_ids']})
  assert.equal(roots.entries[0].value,reason.page_distinct_root_ids[0])
  const refs = await now.call('evidence_detail',{result_ref:reason.result_ref,path:['actual_source_pts','0']})
  assert.ok(refs.entries.some(x=>x.key==='pts'))
  await assert.rejects(original.call('evidence_detail',{result_ref:reason.result_ref}),/Unknown result_ref/)
  ledger[dimension] = {matched:found.matched, sample_pts:tick,
    reference_count:reason.actual_source_pts.count ?? reason.actual_source_pts.length}
}
const joint = candidates.frames.find(f => f.independent_evidence_groups.some(g=>g.dimensions.includes('D1')
  && g.dimensions.includes('D3')) && f.nominations.some(a=>a.dimension_id==='D1'
    && f.nominations.some(b=>b.dimension_id==='D3'&& b.evidence_root_ids.includes(a.evidence_root_ids[0]))))
if (joint) {
  const root = joint.nominations.find(a=>a.dimension_id==='D1'
    && joint.nominations.some(b=>b.dimension_id==='D3'&&b.evidence_root_ids.includes(a.evidence_root_ids[0]))).evidence_root_ids[0]
  const sameRoot = await now.call('evidence_search',{nomination_pts:joint.pts,root,page_size:40})
  assert.deepEqual(sameRoot.page_distinct_root_ids,[root])
  assert.ok(sameRoot.total>1)
  ledger.shared_root={pts:joint.pts,reasons:sameRoot.total,distinct_roots:1}
}
if (seedPlan) {
  ledger.spatial_supports = {}
  for (const kind of ['connected_difference_pixel_support','thresholded_edge_change_pixels','projected_point_group_near_change']) {
    const frame = candidates.frames.find(f=>f.nominations.some(n=>n.measurement?.kind===kind))
    assert.ok(frame,kind)
    const dimension = frame.nominations.find(n=>n.measurement?.kind===kind).dimension_id
    const wanted = frame.nominations.filter(n=>n.dimension_id===dimension).findIndex(n=>n.measurement?.kind===kind)
    const support = await now.call('evidence_search',{nomination_pts:frame.pts,dimension,cursor:wanted,page_size:1})
    assert.equal(support.reasons[0].measurement_kind,kind)
    const field = kind==='projected_point_group_near_change'?'points_grid_xy':'mask_runs_row_major'
    const detail = await now.call('evidence_detail',{result_ref:support.result_ref,path:['nomination_details','0','measurement',field]})
    assert.ok(detail.total>0)
    ledger.spatial_supports[kind]={pts:frame.pts,items:detail.total}
  }
}
await assert.rejects(now.call('evidence_search',{nomination_pts:1.5}),/integer source PTS/)
const absent = await now.call('evidence_search',{nomination_pts:Number.MAX_SAFE_INTEGER})
assert.equal(absent.status,'outside_sampled_pool')
assert.equal(attachments.length,0)
const range = candidates.catalog_range
const images = await now.call('source_resample',{start:range[0],end:Math.min(range[0]+1,range[1]),count:2,
  reason:'Read source frames independently of nomination coverage.'})
assert.equal(images.images.length,2)
assert.equal(attachments.length,2)
await writeFile(join(output,'result.json'),JSON.stringify({video_sha256:videoHash,dimensions:ledger,
  shared_tool_names:now.tools.size,source_attachments:attachments.length,guide_topics_without_source:6,
  model_calls:0,free_resample:images.images.map(row=>({width:row.width,height:row.height})),
  used_stage12_signed_catalogue:Boolean(seedPlan)},null,2))
