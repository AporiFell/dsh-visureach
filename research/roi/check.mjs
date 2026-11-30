import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {copyFile, mkdir, readFile, writeFile} from 'node:fs/promises'
import {join, resolve} from 'node:path'
import {apply} from './index.mjs'

const [controlPath, treatmentPath, target] = process.argv.slice(2).map(p=>resolve(p))
await mkdir(target)
const readConfig = async path => {
  const text = await readFile(path,'utf8')
  const entry = text.split(/\r?\n/).find(line=>line.startsWith('- {"insert"'))
  return JSON.parse(entry.slice(2)).insert[0].config
}
const sha = data => createHash('sha256').update(data).digest('hex')
const make = async (path, arm) => {
  const config = await readConfig(path)
  const plan = JSON.parse(await readFile(config.studyPlan,'utf8'))
  const cacheKey = plan.source_sha256+'-fps5'
  const prepared = join(config.cacheDir,'observer-index-v5',cacheKey)
  const cacheDir = join(target,arm)
  const copied = join(cacheDir,'observer-index-v5',cacheKey)
  await mkdir(copied,{recursive:true})
  const manifest=JSON.parse(await readFile(join(prepared,'manifest.json'),'utf8'))
  for (const name of ['catalog','index','wave']) {
    const dest=join(copied,name+'.json')
    await copyFile(manifest[name+'_path'],dest)
    manifest[name+'_path']=dest
  }
  await writeFile(join(copied,'manifest.json'),JSON.stringify(manifest))
  const studyPlan=join(target,arm+'-signed-plan.json')
  plan.catalogue_sha256=sha(await readFile(manifest.catalog_path))
  await writeFile(studyPlan,JSON.stringify(plan))
  const calls = new Map()
  const services = {llm:{resolveModelInfo:async()=>({inputModalities:['image']})},
    attachments:{saveImage:async({data, mediaType})=>({attachmentId:'sha256:'+sha(data),
       width:data.readUInt32BE(16),height:data.readUInt32BE(20),bytes:data.length,mediaType})}}
  const exec = {agent:{id:'roi-ablation-'+arm,session:{requestHeader:()=>({config:{provider:'engineering',model:'engineering'}})}}}
  apply({effect:f=>f(),tools:{register:t=>calls.set(t.name,t)},get:k=>services[k]},
        {...config,cacheDir,studyPlan,studyCatalogue:manifest.catalog_path,controlLog:join(target,arm+'.jsonl')})
  const call = (name,args)=>calls.get(name).execute(args,exec)
  const source = await call('video_open',{path:config.authorizedSource})
  await call('observation_goal',{goal:'Verify the same pixels and explicit geometry in the two study profiles.'})
  return {source, call, surface:[...calls.keys()]}
}
const d = await make(controlPath,'D')
const c = await make(treatmentPath,'C')
assert.deepEqual(d.surface,c.surface)
assert.equal(d.source.catalog_frames,c.source.catalog_frames)
assert.equal(d.source.video_sha256,c.source.video_sha256)
const argumentsForBoth = {mode:'overview',page_size:30}
const [dMetadata,cMetadata] = await Promise.all([d.call('catalog_search',argumentsForBoth),c.call('catalog_search',argumentsForBoth)])
assert.match(cMetadata.frames,/optional local measurement vicinity/)
assert.doesNotMatch(dMetadata.frames,/optional local measurement vicinity/)
assert.equal(cMetadata.frames.replace(/ \| optional local measurement vicinity \{[^\n]+\}/g,''),dMetadata.frames)
const [dChanges,cChanges] = await Promise.all([d.call('change_search',{dimension:'D2'}),c.call('change_search',{dimension:'D2'})])
assert.ok(dChanges.items.every(x=>!Object.hasOwn(x,'region')))
assert.ok(cChanges.items.every(x=>Object.hasOwn(x,'region')))
const picks = {pts:[110592],reason:'Read the same exact original in both profiles.'}
const [dImages,cImages] = await Promise.all([d.call('delivery_request',picks),c.call('delivery_request',picks)])
assert.equal(dImages.images.length,1)
assert.deepEqual(dImages.images,cImages.images)
const visual = {mode:'direct',prototypes:[{pts:107520,native_xywh:[0,0,160,120]}],
  samples:[{pts:110592,native_xywh:[0,0,160,120]}]}
const [dLocal,cLocal] = await Promise.all([d.call('compare_object_views',visual),c.call('compare_object_views',visual)])
assert.equal(dLocal.status,'completed')
assert.equal(cLocal.status,'completed')
assert.ok(cLocal.result_ref && dLocal.result_ref)
const measurementArgs = {measurement_pts:110592,dimension:'D2'}
const [dSupports,cSupports]=await Promise.all([d.call('evidence_search',measurementArgs),c.call('evidence_search',measurementArgs)])
assert.deepEqual(dSupports,cSupports)
assert.equal(cSupports.pts,110592)
assert.ok(cSupports.items.some(x=>x.measurement.mask_runs_row_major?.length&&x.evidence_root_ids.length))
await assert.rejects(d.call('evidence_search',{measurement_pts:110592.5}),/integer source PTS/)
await assert.rejects(d.call('evidence_search',{measurement_pts:1}),/no study catalogue entry/)
await writeFile(join(target,'check.json'),JSON.stringify({same_tools:true,same_catalogue:true,
    same_native_attachment:dImages.images[0],spatial_hints_present_in_C:true,spatial_hints_absent_from_D:true,
    on_demand_roi_calculations_completed_both:true, explicit_measured_masks_equal:true,
    explicit_support_source_pts:cSupports.pts},null,2))
