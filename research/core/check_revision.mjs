import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,writeFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {apply} from '../../video_observer_offline060/index.js'

const [robotArg,ledArg,outArg,pythonArg]=process.argv.slice(2)
const [robot,led,out,pythonPath]=[robotArg,ledArg,outArg,pythonArg].map(p=>resolve(p))
await mkdir(out)
const recipes=[
  {case:'robot',path:robot,pts:[114176,114688],wrong:'The piece is still at the jaws in the second image.',
    revised:'The piece is at the jaws in the first image and visibly lower and separate in the second image.'},
  {case:'led',path:led,pts:[579,666],wrong:'The first image no longer has a bright central core.',
    revised:'The first image still shows a bright center. The component is visibly darker in the later image.'}
]
const result={}
for (const recipe of recipes) {
  const tools=new Map()
  const exec={agent:{id:'revision-'+recipe.case,session:{requestHeader:()=>({config:{provider:'engineering',model:'engineering'}})}}}
  const store={llm:{resolveModelInfo:async()=>({inputModalities:['image']})},
    attachments:{saveImage:async({data,mediaType})=>({attachmentId:'sha256:'+createHash('sha256').update(data).digest('hex'),
      width:data.readUInt32BE(16),height:data.readUInt32BE(20),bytes:data.length,mediaType})}}
  apply({effect:f=>f(),tools:{register:t=>tools.set(t.name,t)},get:k=>store[k]},
    {cacheDir:join(out,recipe.case),pythonPath,researchNavigation:false,semanticSearch:false,compactEvidence:false})
  const call=(name,args)=>tools.get(name).execute(args,exec)
  const source=await call('video_open',{path:recipe.path})
  await call('observation_goal',{goal:'Check evidence integrity and persistence after a correction.'})
  const images=await call('delivery_request',{pts:recipe.pts,reason:'Independently check the original visual claim.'})
  assert.equal(images.images.length,2)
  const ids=[...images.envelope.matchAll(/evidence_id=(ev-[a-f0-9]+)/g)].map(m=>m[1])
  assert.equal(ids.length,2)
  const old=await call('observation_record',{action:'create',kind:'direct',content:recipe.wrong,evidence_ids:ids})
  const valid=await call('claim_verify',{revision_id:old.revision_id})
  assert.equal(valid.source_integrity,'verified')
  assert.equal(valid.semantic_support,'requires_independent_review')
  const corrected=await call('observation_record',{action:'revise',kind:'direct',content:recipe.revised,evidence_ids:ids,
    observation_id:old.observation_id,supersedes_revision:old.revision_id,reason:'Independent review of the exact source pixels.'})
  const review=await call('observation_review',{observation_id:old.observation_id,final_claims:[
    {content:recipe.revised,evidence_ids:ids,revision_ids:[old.revision_id]},
    {content:recipe.revised,evidence_ids:ids,revision_ids:[corrected.revision_id]}
  ]})
  assert.deepEqual(review.final_claim_checks.map(x=>x.stale_revision_ids),[[old.revision_id],[]])
  assert.equal(review.items.length,2)
  result[recipe.case]={source_sha256:source.video_sha256,pts:recipe.pts,
    integrity:valid.source_integrity,manual_revision:true,
    obsolete_revision_detected:true,retains_two_records:true,semantics:valid.semantic_support}
}
await writeFile(join(out,'result.json'),JSON.stringify(result,null,2))
