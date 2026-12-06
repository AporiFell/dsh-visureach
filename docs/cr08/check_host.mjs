/** Validate the installed candidate via DSH ToolRuntime and MCP stdio. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { readdir, mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [plugin, sdk, pythonPath, video, out] = process.argv.slice(2).map(p=>resolve(p))
const imp = p => import(pathToFileURL(p))
const library = name => imp(join(sdk,'@deepseek-ai',name,'lib','index.js'))
const {Context} = await library('cordis')
const {ToolRuntime} = await library('dsh-tools')
const {createScope} = await library('dsh-scope')
const {apply} = await imp(join(plugin,'index.js'))
const clock = JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_frames',
  '-show_entries','frame=pts','-of','json',video])).frames
const pts = i => Number(clock[i].pts)
const sha = b => createHash('sha256').update(b).digest('hex')
const pngs = []
const root = new Context()
root.provide('systemPrompt',{tools:()=>()=>{},section:()=>()=>{},getSectionOrder:()=>0})
root.provide('llm',{resolveModelInfo:async()=>({inputModalities:['image']})})
root.provide('attachments',{async saveImage({data,mediaType,name}) {
  const digest = sha(data)
  pngs.push(digest)
  return {attachmentId:'sha256:'+digest,mediaType,name,bytes:data.length,width:data.readUInt32BE(16),height:data.readUInt32BE(20)}
}})
await root.plugin(ToolRuntime)
let host
await root.plugin({name:'cr08-acceptance',inject:['tools'],apply(ctx){host=ctx}})
await mkdir(out,{recursive:true})
const cacheDir = join(out,'sdk-cache')
apply(host,{pythonPath,cacheDir,ic01:true,disclosureMode:'dynamic'})
const [a,b] = ['a','b'].map(id=>{
  const agent={id,session:{requestHeader:()=>({config:{provider:'metadata-only',model:'image-capable'}})}}
  agent.ctx=createScope(host,agent).ctx
  return agent
})
const call = (agent,name,arguments_) => host.tools.execute({
  callId:name,name,arguments:arguments_,agent,signal:new AbortController().signal,
})
async function ok(name,args) {
  const reply=await call(a,name,args)
  assert.ok(!reply.isError,JSON.stringify(reply).slice(0,1200))
}
assert.equal(host.tools.schemas(a).length,10)
await ok('video_open',{path:video})
const folder=join(cacheDir,'observer-index-v5')
const [binding]=(await readdir(folder)).filter(n=>n.includes('-source-'))
const sourceFiles=(await readdir(join(folder,binding))).sort()
assert.deepEqual(sourceFiles,['catalog.json','clock.json','manifest.json','wave.json'])
const goal = {goal:'Verify exact independently accessible originals.'}
const request = {pts:[pts(6)],reason:'Read an exact native PTS before visual computation.'}
assert.equal((await call(b,'delivery_request',request)).isError,true)
await ok('observation_goal',goal)
await ok('delivery_request',request)
assert.equal(pngs.length,1)
await ok('observer_guide',{tool:'context_resample'})
assert.ok(host.tools.schemas(a).some(s=>s.name==='context_resample'))
assert.ok(!host.tools.schemas(b).some(s=>s.name==='context_resample'))
await ok('context_resample',{mode:'B',target_dimension:'D2',bounds_pts:[pts(5),pts(8)]})
await ok('catalog_search',{dimension:'D2',mode:'earliest',start:0,end:1})
await ok('requirement_query',{weights_for:['D2'],weight_carrier:'D2'})
assert.equal(pngs.length,1)
const settings=join(out,'mcp.json')
await writeFile(settings,JSON.stringify({pythonPath,cacheDir:join(out,'mcp-cache')}))
const messages=[
  {method:'initialize',params:{protocolVersion:'2025-11-25'}},
  {method:'tools/list',params:{}},
  ...[
    ['video_open',{path:video}], ['observation_goal',goal],
    ['evidence_routes',{channel:'local_relation',relation_channel:'R4',start:0.5,end:0.8}],
    ['delivery_request',request],
  ].map(([name,args])=>({method:'tools/call',params:{name,arguments:args}})),
].map((r,i)=>({jsonrpc:'2.0',id:i+1,...r}))
const mcp=spawnSync(process.execPath,[join(plugin,'mcp_stdio.js'),settings,dirname(video)],
  {input:messages.map(x=>JSON.stringify(x)).join('\n')+'\n',encoding:'utf8',maxBuffer:4*1024*1024})
assert.equal(mcp.status,0,mcp.stderr)
const replies=mcp.stdout.trim().split('\n').map(line=>JSON.parse(line))
assert.equal(replies[1].result.tools.length,40)
for(const r of replies.slice(2,5)) {
  assert.ok(!r.result.isError,JSON.stringify(r).slice(0,900))
  assert.ok(r.result.content.every(x=>x.type==='text'))
}
const image=replies.at(-1).result.content.find(c=>c.type==='image')
assert.ok(image)
assert.equal(sha(Buffer.from(image.data,'base64')),pngs[0])
console.log(JSON.stringify({sdk_initial:10,sdk_activated:host.tools.schemas(a).length,session_isolation:true,
  mcp_tools:40,source_files_at_open:sourceFiles,metadata_auto_attachments:0,
  sdk_mcp_png_sha256:pngs[0],exact_pts:pts(6),paid_model_calls:0},null,2))
