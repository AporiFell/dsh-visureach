import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [bundle, sdk, pythonPath, source, output, cacheDir, expect] = process.argv.slice(2)
const load = file => import(pathToFileURL(resolve(file)).href)
const sdkModule = name => load(join(sdk, '@deepseek-ai', name, 'lib', 'index.js'))
const { Context } = await sdkModule('cordis')
const { ToolRuntime } = await sdkModule('dsh-tools')
const { createScope } = await sdkModule('dsh-scope')
const { apply } = await load(join(bundle, 'index.js'))
const root = new Context()
root.provide('systemPrompt', { tools: () => () => {}, section: () => () => {}, getSectionOrder: () => 0 })
root.provide('llm', { resolveModelInfo: async () => ({ inputModalities: ['image'] }) })
await root.plugin(ToolRuntime)
let host
await root.plugin({ name: 'ic01-contract-check', inject: ['tools'], apply(ctx) { host = ctx } })
let raw
const wrapped = new Proxy(host, { get(target, key) {
  if (key !== 'tools') {
    const value = Reflect.get(target, key, target)
    return typeof value === 'function' ? value.bind(target) : value
  }
  return { register(definition) {
    if (definition.name !== 'visual_compare') return target.tools.register(definition)
    return target.tools.register({ ...definition, async execute(...args) {
      raw = await definition.execute(...args)
      return raw
    } })
  } }
} })
apply(wrapped, { ic01: true, fullSourceIndex: true, frameLimit: 0, sampleFps: 5,
  experimentCondition: 'B', disclosureMode: 'static', pythonPath, cacheDir, processLocks: false })
const actor = { id: 'contract-test', session: { requestHeader: () => ({ config: { provider: 'offline', model: 'fixture' } }) } }
actor.ctx = createScope(host, actor).ctx
let index = 0
const execute = (name, args) => host.tools.execute({ callId: String(++index), name, arguments: args,
  agent: actor, signal: new AbortController().signal })
const slots = (value, path = '$') => {
  if (value === undefined) return [{ path, kind: 'undefined' }]
  if (typeof value === 'number' && !Number.isFinite(value)) return [{ path, kind: 'non-finite' }]
  if (!value || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([k,v]) => slots(v, path+'.'+k))
}
const open = await execute('video_open', { path: source })
assert.equal(open.isError, false, JSON.stringify(open).slice(0, 2000))
const originalArgs = { pts_a: 31440, pts_b: 43200, include_matches: true }
const receipt = await execute('visual_compare', originalArgs)
const invalidSlots = slots(raw)
const rawSummary = JSON.parse(JSON.stringify(raw))
const negative = await execute('visual_compare', { pts_a: 31440, pts_b: 31440 })
assert.equal(negative.isError, true)
assert.match(JSON.stringify(negative), /distinct source frames/)
const details = await execute('evidence_detail', { result_ref: rawSummary.result_ref, path: ['channels', 'local'] })
assert.equal(details.isError, false, JSON.stringify(details).slice(0, 2000))
const proof = JSON.parse(details.content.find(x => x.type === 'text').text)
const expectedFailure = expect === 'fail'
assert.equal(receipt.isError, expectedFailure, JSON.stringify(receipt).slice(0, 2000))
assert.deepEqual(invalidSlots, expectedFailure ? [{ path: '$.channels.local.first_region', kind: 'undefined' }] : [])
if (expectedFailure) assert.match(JSON.stringify(receipt), /not lossless JSON/)
assert.equal(rawSummary.channels.local.state, 'unsupported')
assert.ok(!Object.hasOwn(rawSummary.channels.local, 'first_region'))
const positiveArgs = { pts_a: 26000, pts_b: 40240, include_matches: true }
const positive = await execute('visual_compare', positiveArgs)
assert.equal(positive.isError, false, JSON.stringify(positive).slice(0, 2000))
assert.deepEqual(slots(raw), [])
const supportedPreview = JSON.parse(positive.content.find(x => x.type === 'text').text)
assert.ok(supportedPreview.channels.local.region_count > 0)
assert.ok(Array.isArray(supportedPreview.channels.local.first_region))
await mkdir(output, { recursive: true })
const report = { arguments: originalArgs, invalid_slots_before_host_validation: invalidSlots,
  response: receipt, computed_preview_without_undefined: rawSummary, stored_local_details: proof, invalid_input_control: negative, supported_input: positiveArgs, supported_response: positive,
  package_entry_sha256: createHash('sha256').update(await readFile(join(bundle, 'index.js'))).digest('hex'), paid_turns: 0 }
await writeFile(join(output, 'visual-compare.json'), JSON.stringify(report, null, 2)+'\n')
console.log(JSON.stringify({ expect, actual_is_error: receipt.isError, invalidSlots,
  firstRegionPresent: Object.hasOwn(rawSummary.channels.local, 'first_region'), image_blocks: receipt.content.filter(b => b.type==='image').length }))
