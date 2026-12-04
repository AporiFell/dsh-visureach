import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {apply} from '../amr/index.mjs'

const [videoArg,planArg,outArg,pythonArg,referenceArg]=process.argv.slice(2)
const [video,planPath,out,pythonPath]=[videoArg,planArg,outArg,pythonArg].map(p=>resolve(p))
await mkdir(out)
const plan=JSON.parse(await readFile(planPath,'utf8'))
const tools=new Map()
const payloads=new Map()
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const services={llm:{resolveModelInfo:async()=>({inputModalities:['image']})},
  attachments:{saveImage:async({data,mediaType})=>{
    const key=digest(data)
    payloads.set(key,data)
    return {attachmentId:'sha256:'+key,mediaType,width:data.readUInt32BE(16),height:data.readUInt32BE(20),bytes:data.length}
  }}}
const ctx={effect:f=>f(),tools:{register:t=>tools.set(t.name,t)},get:k=>services[k]}
const config={arm:'A2',authorizedSource:video,planPath,pythonPath,cacheDir:join(out,'cache'),
  controlLog:join(out,'calls.jsonl'),compactEvidence:false}
const exec={agent:{id:'temporal-host-check',session:{requestHeader:()=>({config:{provider:'engineering',model:'engineering'}})}}}
apply(ctx,config)
const call=(name,args)=>tools.get(name).execute(args,exec)
await call('video_open',{path:video})
await call('observation_goal',{goal:'Find short unresolved visual change from the measured timeline.'})
const navigation=await call('change_triggers',{page_size:30})
await writeFile(join(out,'change-triggers.json'),JSON.stringify(navigation,null,2))
assert.equal(payloads.size,0)
// This PTS comes from the separate full-reference score. It exercises the discovered
// node and must never be used to evaluate the automated shortlist.
const reference=Number(referenceArg)
const gap=plan.nodes.find(n=>n.parent_id&&n.bounds_pts[0]<reference&&reference<n.bounds_pts[1])
assert.ok(gap)
const proof=await call('amr_query',{node_id:gap.id,detail:'proof'})
const refine=await call('amr_refine',{node_id:gap.id,mode:'time',reason:'Exercise this verified investigation gap.'})
assert.equal(refine.images.length,0)
assert.deepEqual(refine.summary.pts,[gap.bounds_pts[0],reference,gap.bounds_pts[1]])
assert.equal(refine.summary.children.length,2)
assert.equal(refine.summary.scoped_calculations.length,3)
const received=await call('delivery_request',{pts:[reference],reason:'Visually inspect the interval midpoint.'})
assert.equal(received.images.length,1)
const details=refine.summary.scoped_calculations[1].result_ref
const lookup=await call('evidence_detail',{result_ref:details,path:[]})
assert.ok(lookup)
for(const [key,bytes] of payloads) await writeFile(join(out,key+'.png'),bytes)
await writeFile(join(out,'result.json'),JSON.stringify({source_sha256:plan.sha256,time_base:plan.time_base,bounds:gap.bounds_pts,
  preexisting_node:proof.id,refine_attachments:refine.images.length,explicit_original:received.images[0],
  pts:reference,calculation_refs_retrievable:true,automatic_shortlist_not_used_for_reference_check:true},null,2))
