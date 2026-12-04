/** Verify package-root static fallback using the real ToolRuntime registry. */
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [pkg, sdk, cache] = process.argv.slice(2).map(p=>resolve(p))
const module = async name => import(pathToFileURL(join(sdk,'@deepseek-ai',name,'lib','index.js')))
const {Context} = await module('cordis')
const {ToolRuntime} = await module('dsh-tools')
const {createScope} = await module('dsh-scope')
const {apply} = await import(pathToFileURL(join(pkg,'index.js')))
const root = new Context()
root.provide('systemPrompt',{tools:()=>()=>{}, section:()=>()=>{}, getSectionOrder:()=>0})
await root.plugin(ToolRuntime)
let ctx
await root.plugin({name:'ic01-static-fallback-probe', inject:['tools'],apply(c){ctx=c}})
const agent = {id:'fallback-audit',session:{}}
agent.ctx = createScope(ctx,agent).ctx
await mkdir(cache,{recursive:true})
apply(ctx,{ic01:true,disclosureMode:'dynamic',supportsDynamicRegistration:false,cacheDir:cache})
const tools = ctx.tools.schemas(agent).map(t=>t.name).sort()
assert.equal(tools.length,40)
assert.ok(tools.includes('context_resample') && tools.includes('requirement_query') && tools.includes('amr_query') && tools.includes('amr_refine') && tools.includes('reference_sample'))
console.log(JSON.stringify({sdk:'0.2.0-rc.2',registered:tools.length,static_fallback:true,tools},null,2))
