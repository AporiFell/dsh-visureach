import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {apply} from '../stage18/index.mjs'

const [stage18,lockPath,out,pythonPath] = process.argv.slice(2).map(p=>resolve(p))
const read = async p=>JSON.parse(await readFile(p,'utf8'))
const hash = raw=>createHash('sha256').update(raw).digest('hex')
const lock = await read(lockPath)
await mkdir(out)
const proofs = {}
for (const [name,relative] of [['robot','pilot/robot'],['pour','fixed/pour']]) {
  const bundle = join(stage18,relative)
  const item = lock.cases[name]
  const manifest = await read(join(bundle,'manifest.json'))
  const clock = manifest.pool.map(({pts,seconds,source_frame})=>({pts,seconds,frame:source_frame}))
  const video = manifest.video_path
  assert.equal(hash(await readFile(video)),item.source_sha256)
  assert.equal(hash(await readFile(join(bundle,'binding.json'))),item.binding_sha256)
  const plan = join(out,name+'-plan.json')
  const [left,right] = [clock[0],clock.at(-1)]
  await writeFile(plan,JSON.stringify({sha256:item.source_sha256,width:item.size[0],height:item.size[1],
    time_base:manifest.time_base,clock,edges:[],nodes:[{id:'source',kind:'source_range',parent_id:null,
      start:left.seconds,end:right.seconds,bounds_pts:[left.pts,right.pts],known_pts:[left.pts,right.pts],
      children:[],nominees:[],stops:{}}]}))
  const modes = {}
  let explicit = 0
  const services = {llm:{resolveModelInfo:async()=>({inputModalities:['image']})},attachments:{
    saveImage:async({data,mediaType})=>{
      explicit++
      return {attachmentId:'sha256:'+hash(data),mediaType,width:data.readUInt32BE(16),height:data.readUInt32BE(20),bytes:data.length}
    }}}
  for (const mode of ['A','D']) {
    const tools = new Map()
    apply({effect:f=>f(),tools:{register:t=>tools.set(t.name,t)},get:k=>services[k]},
      {navigationMode:mode,amrEnabled:mode==='D',authorizedSource:video,planPath:plan,
       studyBundle:{directory:bundle,bindingSha:item.binding_sha256},pythonPath,cacheDir:join(out,name+'-cache-'+mode)})
    const exec = {agent:{id:'engineering-'+name+'-'+mode,
      session:{requestHeader:()=>({config:{provider:'engineering',model:'engineering'}})}}}
    const call = async (name,args)=>{
      const t = tools.get(name)
      const got = await t.execute(args,exec)
      assert.ok(Array.isArray(t.output.render(args,got)))
      return got
    }
    const atOpen=explicit
    const start = await call('video_open',{path:video})
    assert.equal(start.catalog_frames,item.catalogue_frames)
    assert.equal(start.video_sha256,item.source_sha256)
    assert.deepEqual([start.width,start.height],item.size)
    const catalogue = await call('catalog_search',{mode:'earliest',page_size:4})
    const pts = [...catalogue.frames.matchAll(/pts=(-?\d+)/g)].map(x=>Number(x[1]))
    assert.ok(pts.length===4)
    let scope
    if (mode==='D') {
      const guide = await call('observer_guide',{dimension:'D3'})
      const root = await call('amr_query',{node_id:'source',detail:'proof'})
      const route = await call('evidence_routes',{channel:'relation_evolution',page_size:2})
      assert.equal(guide.dimension,'D3')
      assert.deepEqual(root.bounds_pts,[left.pts,right.pts])
      assert.ok(route.total>0 && route.result_ref)
      scope={guide:guide.dimension,amrRoot:root.id,evolutionRoutes:route.total}
    } else {
      assert.ok(!tools.has('amr_query') && !tools.has('observer_guide'))
      assert.ok(!catalogue.frames.includes(' | [D'))
    }
    assert.equal(explicit,atOpen)
    await call('observation_goal',{goal:'Check that an original source address stays legal in both engineering profiles.'})
    const original = manifest.pool.find(x=>!x.in_catalog)
    assert.ok(original)
    const got = await call('delivery_request',{pts:[original.pts],reason:'Verify the same legal off-catalogue original.'})
    assert.equal(got.images.length,1)
    assert.deepEqual([got.images[0].width,got.images[0].height],item.size)
    modes[mode] = {first_pts:pts,count:start.catalog_frames,off_catalogue_pts:original.pts,
      original_hash:got.images[0].attachmentId,scope,metadata_attachments:0,
      tools:Object.fromEntries([...tools].map(([n,t])=>[n,hash(JSON.stringify({parameters:t.parameters,description:t.description}))]))}
  }
  assert.deepEqual(modes.A.first_pts,modes.D.first_pts)
  assert.equal(modes.A.original_hash,modes.D.original_hash)
  assert.equal(explicit,2)
  proofs[name]={source_sha256:item.source_sha256,modes,common_tools:Object.keys(modes.A.tools).filter(k=>k in modes.D.tools),
    d_additional_tools:Object.keys(modes.D.tools).filter(k=>!(k in modes.A.tools)),
    explicit_native_attachments:explicit,model_calls:0}
}
await writeFile(join(out,'result.json'),JSON.stringify(proofs,null,2))
