/** Exercise preserved opt-in global and local routes via standard MCP stdio. */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'

const [plugin, pythonPath, video, out] = process.argv.slice(2).map(p=>resolve(p))
await mkdir(out,{recursive:true})
const settings = join(out,'mcp-settings.json')
await writeFile(settings,JSON.stringify({pythonPath,cacheDir:join(out,'cache')}))
const clock = JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_frames',
  '-show_entries','frame=pts,pts_time','-of','json',video])).frames
const start = Number(clock[0].pts_time)
const end = Number(clock.at(-1).pts_time)
const smallest = Math.min(...clock.slice(1).map((frame, i)=>Number(frame.pts_time) - Number(clock[i].pts_time)))
const pages = Array.from({length:Math.ceil(clock.length / 8)},(_,page)=>[
  'source_resample',{start,end,fps:2/smallest,cursor:page*8,page_size:8,
    reason:'Verify every real source address in this small independent fixture.'},
])
const args = [
  ['video_open',{path:video}],
  ['observation_goal',{goal:'Verify every legal native source frame before visual analysis.'}],
  ...pages,
  ['amr_scope',{bounds_pts:[Number(clock[5].pts),Number(clock[12].pts)],include_dacf_advisory:true}],
  ['wave_query',{start:0.5,end:1.2}],
  ['evidence_views',{view:'spatial',strategy:'cr05_spatial',start_pts:Number(clock[5].pts),end_pts:Number(clock[12].pts)}],
]
const commands = args.map(([name,params],i)=>({jsonrpc:'2.0',id:i+1,method:'tools/call',params:{name,arguments:params}}))
const result = spawnSync(process.execPath,[join(plugin,'mcp_stdio.js'),settings,dirname(video)],
  {input:commands.map(x=>JSON.stringify(x)).join('\n')+'\n',encoding:'utf8',maxBuffer:32*1024*1024})
assert.equal(result.status,0,result.stderr)
const replies=result.stdout.trim().split('\n').map(line=>JSON.parse(line))
for (const reply of replies) assert.ok(!reply.result.isError,JSON.stringify(reply).slice(0,500))
const readback = replies.slice(2,2+pages.length).flatMap(({result})=>{
  const summary = result.content.find(c=>c.type==='text').text
  const addresses = [...summary.matchAll(/pts=(-?\d+) source_frame=\d+/g)].map(match=>Number(match[1]))
  assert.equal(result.content.filter(c=>c.type==='image').length,addresses.length)
  return addresses
})
assert.deepEqual(readback,clock.map(f=>Number(f.pts)))
const metadata = [...replies.slice(0,2), ...replies.slice(2+pages.length)]
assert.ok(metadata.every(({result})=>result.content.every(c=>c.type==='text')))
const dacf = JSON.parse(replies.at(-3).result.content[0].text)
const projected = JSON.parse(replies.at(-1).result.content[0].text)
assert.equal(dacf.dacf_advisory.status,'experimental')
assert.equal(dacf.dacf_advisory.advisory_only,true)
assert.equal(projected.strategy,'cr05_spatial')
assert.deepEqual(projected.computation.relations.capabilities,['spatial'])
console.log(JSON.stringify({dacf:dacf.dacf_advisory,wave_query_completed:true,
  cr05_spatial_completed:true,cr05_relation_dependencies:projected.computation.relations.capabilities,
  metadata_auto_attachments:0, native_addresses_verified:readback.length},null,2))
