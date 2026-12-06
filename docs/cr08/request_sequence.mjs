import assert from 'node:assert/strict'
import { readFile, writeFile, mkdir, readdir, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'

const [plugin, evidenweftPath, prediloomPath, pythonPath, video, mode, out] = process.argv.slice(2).map((arg, i) => i === 5 ? arg : resolve(arg))
assert(['A','B','C'].includes(mode))
await mkdir(out, {recursive:true})
const {apply} = await import(pathToFileURL(join(plugin, 'ic01_plugin.js')))
const tools = new Map()
let imageCount = 0
const pictureHashes = []
const cacheDir = join(out, 'cache')
apply({
  effect: fn => fn(),
  tools: {register: t => tools.set(t.name,t)},
  get: name => name === 'llm' ? {resolveModelInfo: async () => ({inputModalities:['image']})}
    : {saveImage: async ({data,mediaType}) => {
      imageCount++
      const attachmentId = createHash('sha256').update(data).digest('hex')
      pictureHashes.push(attachmentId)
      return {attachmentId:'sha256:' + attachmentId, mediaType, width:data.readUInt32BE(16), height:data.readUInt32BE(20), bytes:data.length}
    }},
}, {cacheDir, pythonPath, evidenweftPath, prediloomPath, demandScope:mode === 'B' ? 'capability' : 'scope'})
const exec = {agent: {id:'cr08', session: {requestHeader: () => ({config:{provider:'test', model:'explicit-native'}})}}}
const sessionsLog = process.env.CR08_PROCESS_LOG
const processCount = async () => sessionsLog ? (await readFile(sessionsLog,'utf8').catch(() => '')).split('\n').filter(line => line.includes('"event": "start"')).length : 0
const receipts = []
const outputs = {}
let totalStart
async function call(label, tool, args = {}, opts = {}) {
  const p0 = await processCount()
  const before = performance.now()
  const images = imageCount
  const result = await tools.get(tool).execute(args, opts.signal ? {...exec, signal:opts.signal} : exec)
  const millis = performance.now()-before
  const increment = imageCount-images
  if (!opts.images) assert.equal(increment, 0, `Unexpected images from ${tool}`)
  receipts.push({label, tool, ms: Number(millis.toFixed(2)), attachments:increment,
    response_bytes:Buffer.byteLength(JSON.stringify(result)), media_processes: (await processCount())-p0,
    computation:result.computation ?? result.visual_computation ?? null,
    cache_hit:result.computation_cache_hit ?? null})
  outputs[label] = result
  return result
}
const files = async root => {
  const result = []
  for (const file of await readdir(root,{withFileTypes:true}).catch(err => err.code === 'ENOENT' ? [] : Promise.reject(err))) {
    const path = join(root, file.name)
    if (file.isDirectory()) result.push(...await files(path))
    else result.push(path)
  }
  return result
}
const decoder = process.env.CR08_REAL_FFPROBE ?? 'ffprobe'
const clock = JSON.parse(execFileSync(decoder, ['-v','error','-select_streams','v:0','-show_frames',
  '-show_entries','frame=pts,pts_time','-of','json',video])).frames
const pt = i => Number(clock[i].pts)
const at = i => Number(clock[i].pts_time)
const bounds = (i,j) => [pt(i),pt(j)]
const interval = (i,j) => ({start:at(i),end:at(j)})
const range1 = interval(6, 15)
const range2 = interval(12, 20)
const routeArgs = {channel:'local_relation', page_size:20, ...range1}
const countFiles = async re => (await files(cacheDir)).filter(f=>re.test(f)).length

totalStart = performance.now()
const opened = await call('open','video_open',{path:video, ...(mode === 'A' ? {analysis:'full'} : {})})
assert.equal(opened.source_frames,clock.length)
if (mode !== 'A') {
  assert.equal(opened.visual_computation,'uncomputed')
  assert.equal(await countFiles(/(?:\.png|\.raw|routes\.json|complete\.json)$/),0)
}
await call('time_clock','catalog_search',{mode:'earliest',...range1})
await call('purpose','observation_goal',{goal:'Verify what changed and locate stable original references.'})
await call('first_original','delivery_request',{pts:[pt(3),pt(39)],reason:'Verify two exact native observations.'},{images:true})
assert.equal(imageCount,2)
await call('coverage','observation_coverage',{zoom:'summary'})
if (mode !== 'A') {
  const lookup = await call('pl_theoretical','requirement_query',{questions:[{terms:['D2'],answer:'yes'}],weights_for:['D2'],weight_carrier:'D2',weight_bounds_pts:bounds(6,15)})
  assert.equal(lookup.inventory_statistics.weight_status,'uncomputed')
  assert.equal(await countFiles(/(?:\.raw|routes\.json|complete\.json)$/),0)
}
await call('D2_first','catalog_search',{dimension:'D2',mode:'earliest',...range1})
await call('D2_overlap','catalog_search',{dimension:'D2',mode:'earliest',...range2})
await call('R3','evidence_routes',{...routeArgs,relation_channel:'R3'})
const r4 = await call('R4','evidence_routes',{...routeArgs,relation_channel:'R4'})
if (mode === 'C') assert.ok(r4.computation.relations.computation.tracks_reused > 0)
if (mode === 'B') assert.equal(r4.computation.relations.computation.tracks_reused ?? 0,0)
await call('spatial','evidence_routes',{channel:'local_measurement',...range1})
await call('figure','relation_figure2',{pts:pt(10)})
await call('amr_scope','amr_scope',{bounds_pts:bounds(6,15),execute_measurement:true})
await call('amr_scope_overlap','amr_scope',{bounds_pts:bounds(9,14),execute_measurement:true})
await call('evolution','evidence_routes',{channel:'relation_evolution',...interval(16,37)})
const a = await call('resample_A','context_resample',{mode:'A',source_dimension:'D6',target_dimension:'D2',bounds_pts:bounds(6,15)})
const b = await call('resample_B','context_resample',{mode:'B',target_dimension:'D2',previous_result_ref:a.result_ref})
await call('resample_C','context_resample',{mode:'C',target_dimension:'D3',previous_result_ref:b.result_ref})
await call('resample_D','context_resample',{mode:'D',target_dimension:'D3',bounds_pts:bounds(6,15),roi:[4,4,230,150]})
await call('reference','reference_sample',{dimension:'D2',bounds_pts:bounds(6,15)})
const measured = await call('pl_measure','requirement_query',{questions:[{terms:['D2'],answer:'yes'}],weights_for:['D2'],weight_carrier:'D2',weight_bounds_pts:bounds(6,15),measure_weights:true})
assert.ok(measured.dynamic_attribute_matrix)
if (mode !== 'A') {
  const option = measured.compatible.find(o=>o.capability_id === 'context_resample') ?? measured.compatible[0]
  await call('pl_expand','requirement_expand',{handle:option.details,include_evidence:true})
  const readback = await call('pl_cached','requirement_query',{questions:[{terms:['D2'],answer:'yes'}],weights_for:['D2'],weight_carrier:'D2',weight_bounds_pts:bounds(6,15)})
  assert.deepEqual(readback.dynamic_attribute_matrix,measured.dynamic_attribute_matrix)
}
await call('global_dimension','evidence_views',{view:'dimension',dimension:'D2'})
await call('local_again','catalog_search',{dimension:'D2',mode:'earliest',...range1})
if (mode !== 'A') {
  const abort = new AbortController()
  const before = await countFiles(/complete\.json$/)
  const interrupted = {channel:'local_relation',relation_channel:'R0',...range2}
  const timer = setTimeout(()=>abort.abort(),120)
  try {
    await assert.rejects(call('aborted','evidence_routes',interrupted,{signal:abort.signal}), /cancelled|aborted/i)
  } finally {
    clearTimeout(timer)
  }
  assert.equal(await countFiles(/complete\.json$/),before)
  const resumed = await call('resumed','evidence_routes',interrupted)
  assert.equal(resumed.computation_cache_hit,false)
  const repeated = await call('resumed_cached','evidence_routes',interrupted)
  assert.equal(repeated.computation_cache_hit,true)
}
await call('explicit_full','video_open',{path:video,analysis:'full'})
const wall = performance.now()-totalStart
const bytes = (await Promise.all((await files(cacheDir)).map(path=>stat(path)))).reduce((sum,s)=>sum+s.size,0)
await writeFile(join(out,'sequence.json'),JSON.stringify({mode,video_sha:opened.video_sha256,clock:clock.map(({pts,pts_time})=>[Number(pts),Number(pts_time)]),
  total_ms:wall,cache_bytes:bytes,pictureHashes,receipts},null,2)+'\n')
await writeFile(join(out,'outputs.json'),JSON.stringify(outputs)+'\n')
