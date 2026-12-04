/** Compare frozen CR-05 views and genuine Figure tool outputs over the same source. */
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'

const [research, scratch, plugin, python, out] = process.argv.slice(2).map(x=>resolve(x))
const imp = x=>import(pathToFileURL(x))
const {boundConfig} = await imp(join(research,'research/cloud-cr05/runtime.mjs'))
const {setup,deliver} = await imp(join(research,'research/cloud-cr04/navigation.mjs'))
const {catalogueViews} = await imp(join(research,'research/cloud-cr05/views.mjs'))
const {apply} = await imp(join(plugin,'index.js'))
const root = join(scratch,'cr04')
const tasks = JSON.parse(await readFile(join(root,'development-tasks.json')))
const task = tasks.find(x=>x.case==='cr04-d-micro')
await mkdir(out,{recursive:true})
const old = await boundConfig(root,out,task,python)
const frozen = await setup({...old,mode:'D',agentSuffix:'-ic01parity'})
await frozen.call('video_open',{path:task.source})
await frozen.call('observation_goal',{goal:'Compare apparent motion and local context on the native clock.'})
const manifest = JSON.parse(await readFile(join(old.directory,'manifest.json')))
const catalogue = JSON.parse(await readFile(join(old.directory,'catalog.json')))
const originalViews = catalogueViews(catalogue,manifest)
const defs = new Map()
const images = []
const services = {
  llm:{resolveModelInfo:async()=>({inputModalities:['image']})},
  attachments:{async saveImage({data,mediaType}) {
    const row = {attachmentId:'sha256:'+createHash('sha256').update(data).digest('hex'),mediaType,
      bytes:data.length,width:data.readUInt32BE(16),height:data.readUInt32BE(20)}
    images.push(row)
    return row
  }}
}
apply({tools:{register:t=>defs.set(t.name,t)},get:k=>services[k],effect:f=>f()},
    {ic01:true,authorizedSource:task.source,cacheDir:join(out,'candidate'),pythonPath:python,processLocks:false})
const exec = {agent:{id:'figures',session:{requestHeader:()=>({config:{provider:'engineering',model:'image'}})}}}
const candidate = (tool,args)=>defs.get(tool).execute(args,exec)
const opened = await candidate('video_open',{path:task.source})
assert.equal(opened.video_sha256,task.source_sha256)
await candidate('observation_goal',{goal:'Compare apparent motion and local context on the native clock.'})
const views = await candidate('evidence_views',{view:'all'})
const viewsCr05 = await candidate('evidence_views',{view:'time',strategy:'cr05_time'})
const readPaged = async (ref,path) => {
  let cursor=0, values=[]
  do {
    const page = await candidate('evidence_detail',{result_ref:ref,path,cursor,page_size:60})
    values.push(...page.entries.map(e=>e.value))
    cursor=page.next_cursor
  } while (cursor != null)
  return values
}
const actualTime = await readPaged(views.result_ref,['views','time','catalog_pts'])
const actualSampled = await readPaged(views.result_ref,['views','time','sampled_pts'])
const actualCr05Time = await readPaged(viewsCr05.result_ref,['ordered_pts'])
const selected = [1000,3800].filter(p=>catalogue.frames.some(r=>r.pts===p))
assert.ok(selected.length > 0)
const figures = []
for (const pts of selected) {
  const [left,right] = [await frozen.call('relation_figure2',{pts}), await candidate('relation_figure2',{pts})]
  async function record(call,r) {
    const detail = async path => {
      const page = await call('evidence_detail',{result_ref:r.result_ref,path})
      return page.value ?? page.total ?? null
    }
    return {status:r.status, figure1_region_information:await detail(['figure1','I']),
      scoped_observations:await detail(['figure1','scoped_observations','count']),
      scoped_relationships:await detail(['figure2','scoped_relationships','count']),
      relation_payload_count:await detail(['candidate_relationships']),
      ref_exists:typeof r.result_ref==='string'}
  }
  figures.push({pts,frozen:await record(frozen.call,left),candidate:await record(candidate,right)})
}
assert.equal(frozen.attachments(),0)
assert.equal(images.length,0)
const check = manifest.pool.find(p=>!p.in_catalog).pts
const frozenPng = await deliver(frozen.call,[check])
const challengerImage = await candidate('delivery_request',{pts:[check],reason:'Verify the exact same native frame.'})
assert.equal(frozenPng[check],challengerImage.images[0].attachmentId)
const member = xs => xs.slice().sort((a,b)=>a-b)
const row = {source_sha256:opened.video_sha256,time_base:opened.time_base,images_via_metadata:0,
  native_off_catalogue_pts:check, native_png_hash:frozenPng[check],
  views:{frozen_time_order:originalViews.raw.time,actual_time_order:actualTime,
    cr05_optional_time_order:actualCr05Time,
    cr05_optional_exact_time_order:JSON.stringify(originalViews.raw.time)===JSON.stringify(actualCr05Time),
    time_membership_equal:JSON.stringify(member(originalViews.raw.time))===JSON.stringify(member(actualTime)),
    exact_time_order:JSON.stringify(originalViews.raw.time)===JSON.stringify(actualTime),
    full_clock_entries:actualSampled.length, native_scoped_summary:views.views.combined},
  figures,
}
await writeFile(join(out,'figure-view-audit.json'),JSON.stringify(row,null,2)+'\n')
console.log('Stage 18 figure and CR-05 view comparison complete')
