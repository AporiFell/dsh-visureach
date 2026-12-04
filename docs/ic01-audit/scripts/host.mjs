/** Test package-root entry, actual DSH SDK, and MCP using the same native originals. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [packageRoot, sdkModules, python, video, alternative, out] = process.argv.slice(2).map(x => resolve(x))
const imp = path => import(pathToFileURL(path))
const {apply} = await imp(join(packageRoot,'index.js'))
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const requireImages = {resolveModelInfo: async () => ({inputModalities:['image']})}
const packageInfo = JSON.parse(await readFile(join(packageRoot,'package.json')))
const attachments = []
const services = {
  llm: requireImages,
  attachments: {async saveImage({data, mediaType, name}) {
    const row = {attachmentId:'sha256:'+sha(data), mediaType, width:data.readUInt32BE(16),
      height:data.readUInt32BE(20), bytes:data.length, name}
    attachments.push(row)
    return row
  }},
}
const config = {pythonPath:python, processLocks:false, frameLimit:0, ic01:true}
const sessions = () => ({requestHeader:() => ({config:{provider:'test',model:'image'}})})
const sig = new AbortController().signal
const directory = join(out,'candidate')
await mkdir(directory,{recursive:true})

function mock(condition, extra={}) {
  const tools = new Map()
  apply({tools:{register:t=>tools.set(t.name,t)}, get:k=>services[k], effect:f=>f()},
    {...config, experimentCondition:condition, disclosureMode:'static', cacheDir:directory,...extra})
  return {
    names: [...tools.keys()].sort(),
    async run(actor,name,args={}) {
      assert.ok(tools.has(name),name)
      return tools.get(name).execute(args,{agent:actor,signal:sig})
    },
  }
}
const a = mock('A'), b = mock('B'), c = mock('C')
assert.deepEqual(c.names.filter(k=>!['requirement_expand','requirement_query'].includes(k)),b.names)
assert.equal(a.names.length,7)
assert.equal(b.names.length,38)
assert.equal(c.names.length,40)
const sameId = 'audit-reuse-id'
const actor = {id:sameId,session:sessions()}
const another = {id:sameId,session:sessions()}
const baseline = {id:'audit-baseline',session:sessions()}
const goal = {goal:'Compare visible local change and original reference.'}
const beforeOpen = attachments.length
const opened = await c.run(actor,'video_open',{path:video})
const fromB = await b.run(baseline,'video_open',{path:video})
const timeActor = {id:'audit-time',session:sessions()}
const fromA = await a.run(timeActor,'video_open',{path:video})
assert.equal(opened.video_sha256,fromB.video_sha256)
assert.equal(opened.video_sha256,fromA.video_sha256)
assert.equal(fromB.reused_index,true)
assert.equal(fromA.nominations_by_dimension,undefined)
const timeView = await a.run(timeActor,'catalog_search',{dimension:'D2'})
assert.ok(!timeView.frames.includes('[D2]'))
const indices = await readdir(join(directory,'observer-index-v5'))
const manifests = await Promise.all(indices.filter(n=>!n.endsWith('checkpoint')).map(
  async n=>JSON.parse(await readFile(join(directory,'observer-index-v5',n,'manifest.json')))))
const manifest = manifests.find(r=>r.video_sha256===opened.video_sha256 &&
  r.nomination_counts.D2)
assert.ok(manifest)
const pool = manifest.pool
const off = pool.find(r=>!r.in_catalog)
assert.ok(off,'Select a diagnostic source having a legal off-catalogue frame')
const request = {questions:[{terms:['D2'],answer:'yes'}],weights_for:['D2','D1_AND_D2'],
  weight_carrier:'D6',include_inventory_frequency:true}
const firstWeight = await c.run(actor,'requirement_query',request)
const secondWeight = await c.run(actor,'requirement_query',request)
const fullWeight = await c.run(actor,'requirement_query',{...request,mode:'full'})
assert.equal(firstWeight.native_measurement_cache_hit,false)
assert.equal(secondWeight.native_measurement_cache_hit,true)
const matrix = firstWeight.dynamic_attribute_matrix
assert.notEqual(matrix.D6.D2.n,matrix.catalogue.D2.n)
assert.equal(matrix.D2.D2.weight,1)
assert.ok(Object.keys(firstWeight.attribute_descriptions).includes('D2'))
assert.ok(matrix.D1.D1_AND_D2)
const names = new Set(c.names)
assert.ok(firstWeight.compatible.every(r=>r.methods.every(name=>names.has(name))))
const handle = firstWeight.compatible[0].details
const expanded = await c.run(actor,'requirement_expand',{handle,include_evidence:true})
assert.deepEqual(expanded.option,fullWeight.options.find(r=>r.id===expanded.option.id))
if (expanded.evidence.result_ref) {
  const proof = await c.run(actor,'evidence_detail',{result_ref:expanded.evidence.result_ref,path:['attributes']})
  assert.ok(proof.total > 0)
}
await c.run(another,'video_open',{path:video})
await assert.rejects(c.run(another,'requirement_expand',{handle}),/valid handle/i)
const stages = []
stages.push(await c.run(actor,'context_resample',{mode:'A',source_dimension:'D2',target_dimension:'D2'}))
for (const [mode,target] of [['B','D2'],['C','D3']]) {
  const previous = stages.at(-1)
  const next = await c.run(actor,'context_resample',{mode,target_dimension:target,previous_result_ref:previous.result_ref})
  assert.equal(next.carrier_pts_count,previous.positive_pts_count)
  assert.equal(next.previous_result_ref,previous.result_ref)
  stages.push(next)
}
const scoped = await c.run(actor,'context_resample',{mode:'D',target_dimension:'D2',
  previous_result_ref:stages.at(-1).result_ref,bounds_pts:[pool[2].pts,pool.at(-3).pts],roi:[0,0,100,80]})
assert.ok(scoped.positive_pts.every(p => p >= pool[2].pts && p <= pool.at(-3).pts))
assert.equal(scoped.carrier_weight.n,scoped.carrier_pts_count)
const fallback = await c.run(actor,'evidence_detail',{result_ref:stages[0].result_ref,path:['positive_pts']})
assert.equal(fallback.total,stages[0].positive_pts_count)
await assert.rejects(c.run(another,'evidence_detail',{result_ref:stages[0].result_ref}),/another session|Unknown result_ref/i)
await assert.rejects(c.run(another,'context_resample',{mode:'B',target_dimension:'D2',
  previous_result_ref:stages[0].result_ref}),/another session|Unknown result_ref/i)
const paged = await c.run(actor,'evidence_views',{view:'all'})
const originalViews = await c.run(actor,'evidence_detail',{result_ref:paged.result_ref,path:['views','time','sampled_pts']})
assert.equal(originalViews.total,pool.length)
assert.equal(attachments.length,beforeOpen)
await c.run(actor,'observation_goal',goal)
const fromModel = await c.run(actor,'delivery_request',{pts:[off.pts],reason:'Verify off-catalogue native frame.'})
assert.equal(fromModel.delivered,1)
const fromBHash = async (h, actorId) => {
  await h.run(actorId,'observation_goal',goal)
  return (await h.run(actorId,'delivery_request',{pts:[off.pts],reason:'Verify common native permissions.'})).images[0].attachmentId
}
assert.equal(await fromBHash(a,timeActor),fromModel.images[0].attachmentId)
assert.equal(await fromBHash(b,baseline),fromModel.images[0].attachmentId)
await c.run(actor,'video_open',{path:alternative})
await assert.rejects(c.run(actor,'requirement_expand',{handle}),/valid handle/i)
await assert.rejects(c.run(actor,'context_resample',{mode:'B',target_dimension:'D2',
  previous_result_ref:stages[0].result_ref}),/Unknown result_ref/i)
const otherVersion = mock('C',{enabledRelations:['R0']})
const newVersion = await otherVersion.run(actor,'video_open',{path:video})
assert.equal(newVersion.reused_index,false)
assert.equal(newVersion.video_sha256,opened.video_sha256)
await assert.rejects(otherVersion.run(actor,'requirement_expand',{handle}),/valid handle/i)
await assert.rejects(otherVersion.run(actor,'context_resample',{mode:'B',target_dimension:'D2',
  previous_result_ref:stages[0].result_ref}),/runtime version/i)

const toolLib = name => join(sdkModules,'@deepseek-ai',name,'lib','index.js')
const viewsCr05 = await c.run(actor,'evidence_views',{view:'all',strategy:'cr05'})
assert.equal(viewsCr05.strategy,'cr05')
assert.ok(viewsCr05.cr05_orders?.temporal_ranges?.count > 0)
const refSample = await c.run(actor,'reference_sample',{dimension:'D2',max_centers:2})
assert.equal(refSample.automatic_attachments,0)
assert.ok(typeof refSample.generation_basis === 'string')
const amrRoot = await c.run(actor,'amr_query',{start:0,end:20})
assert.ok(amrRoot.items.some(n=>n.id==='source'))
const amrRefined = await c.run(actor,'amr_refine',{node_id:'source',mode:'time',reason:'Audit host AMR temporal refinement parity.'})
assert.equal(amrRefined.images.length,0)
assert.equal(amrRefined.summary.children.length,2)
assert.ok(amrRefined.summary.scoped_calculations.length > 0)
const lmRoutes = await c.run(actor,'evidence_routes',{channel:'local_measurement',amr_node_id:amrRefined.summary.children[0].id})
assert.equal(lmRoutes.amr_node.id,amrRefined.summary.children[0].id)

const {Context} = await imp(toolLib('cordis'))
const {ToolRuntime} = await imp(toolLib('dsh-tools'))
const {createScope} = await imp(toolLib('dsh-scope'))
const root = new Context()
root.provide('systemPrompt',{tools:()=>()=>{},section:()=>()=>{},getSectionOrder:()=>0})
root.provide('llm',services.llm)
root.provide('attachments',services.attachments)
await root.plugin(ToolRuntime)
let host
await root.plugin({name:'ic01-audit-host',inject:['tools'],apply(ctx){host=ctx}})
apply(host,{...config,disclosureMode:'dynamic',cacheDir:directory})
const sdkActors = ['sdk-a','sdk-b'].map(id=>{
  const agent = {id,session:sessions()}
  agent.ctx = createScope(host,agent).ctx
  return agent
})
const sdk = host.tools
const [sA,sB] = sdkActors
const sdkCall = (agent,name,arguments_) => sdk.execute({callId: name, name, arguments:arguments_, agent,signal:sig})
assert.equal(sdk.schemas(sA).length,10)
assert.equal((await sdkCall(sA,'observer_guide',{tool:'context_resample'})).isError,false)
assert.ok(sdk.schemas(sA).some(t=>t.name==='context_resample'))
assert.ok(!sdk.schemas(sB).some(t=>t.name==='context_resample'))
assert.equal((await sdkCall(sA,'video_open',{path:video})).isError,false)
assert.equal((await sdkCall(sA,'observation_goal',goal)).isError,false)
const oldCount = attachments.length
assert.equal((await sdkCall(sA,'delivery_request',{pts:[off.pts],reason:'SDK native delivery parity.'})).isError,false)
assert.equal(attachments.length,oldCount+1)
assert.equal(attachments.at(-1).attachmentId,fromModel.images[0].attachmentId)
const fallbackSdk = mock('C',{disclosureMode:'dynamic',supportsDynamicRegistration:false})
assert.deepEqual(fallbackSdk.names,c.names)

const mcpLists = {}
let mcpImage
for (const condition of ['A','B','C']) {
  const settings = join(out, `mcp-${condition}.json`)
  await writeFile(settings,JSON.stringify({...config,experimentCondition:condition,cacheDir:directory}))
  const call = (id,name,args) => ({jsonrpc:'2.0',id,method:'tools/call',params:{name,arguments:args}})
  const commands = [
    {jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'audit',version:'1'}}},
    {jsonrpc:'2.0',method:'notifications/initialized'},
    {jsonrpc:'2.0',id:2,method:'tools/list'},
  ]
  if (condition==='C') commands.push(call(3,'video_open',{path:video}),call(4,'observation_goal',goal),
    call(5,'evidence_views',{view:'all'}), call(6,'delivery_request',{pts:[off.pts],reason:'Verify MCP native image.'}))
  const raw = spawnSync(process.execPath,[join(packageRoot,'mcp_stdio.js'),settings,dirname(video)],{
    input:commands.map(x=>JSON.stringify(x)).join('\n')+'\n',encoding:'utf8',maxBuffer:16*1024*1024,
  })
  assert.equal(raw.status,0, raw.stderr)
  const messages = new Map(raw.stdout.trim().split('\n').map(line=>JSON.parse(line)).map(x=>[x.id,x.result]))
  mcpLists[condition] = messages.get(2).tools.map(t=>t.name).sort()
  if (condition==='C') {
    for (const id of [3,4,5]) {
      const data = messages.get(id)
      assert.ok(!data.isError,JSON.stringify(data))
      assert.ok(data.content.every(x=>x.type==='text'))
    }
    const received = messages.get(6).content.find(x=>x.type==='image')
    assert.ok(received,JSON.stringify(messages.get(6)).slice(0,800))
    mcpImage = 'sha256:'+sha(Buffer.from(received.data,'base64'))
    assert.equal(mcpImage,fromModel.images[0].attachmentId)
  }
}
for (const [condition,h] of [['A',a],['B',b],['C',c]]) assert.deepEqual(mcpLists[condition],h.names)
const summary = {
  package: packageInfo.version, source_sha256:opened.video_sha256, time_base:opened.time_base,
  installed_entry:'index.js', conditions:Object.fromEntries(Object.entries(mcpLists).map(([k,v])=>[k,v.length])),
  sdk:{actual_toolruntime:true, dynamic_default:10, session_isolation:true, full_dsh_application:false},
  source_delivery:{off_catalogue_pts:off.pts, native_png:mcpImage, across_profiles:true, across_sdk_and_mcp:true},
  weights:{catalogue_D2:matrix.catalogue.D2,D6_D2:matrix.D6.D2,D2_D2:matrix.D2.D2,
    cold:firstWeight.native_measurement_cache_hit,warm:secondWeight.native_measurement_cache_hit,
    progressive_bytes:Buffer.byteLength(JSON.stringify(firstWeight)),full_bytes:Buffer.byteLength(JSON.stringify(fullWeight))},
  rounds:[...stages,scoped].map(r=>({mode:r.mode,carrier:r.carrier_pts_count,n:r.selected_pts_count,
    pass:r.positive_pts_count,fail:r.failed_pts_count,unknown:r.unknown_pts_count})),
  cr05_orders: viewsCr05.cr05_orders,
  cr07_reference_sample: {centers: refSample.change_centers, sequence: refSample.sequence, automatic_attachments: refSample.automatic_attachments},
  amr: {node: 'source', children: amrRefined.summary.children.length, calculations: amrRefined.summary.scoped_calculations.length, images: amrRefined.images.length},
  cross_source_cross_session_and_cross_version_rejected:true, zero_automatic_attachments:true,
}
await writeFile(join(out,'host-results.json'),JSON.stringify(summary,null,2)+'\n')
console.log(JSON.stringify(summary,null,2))
