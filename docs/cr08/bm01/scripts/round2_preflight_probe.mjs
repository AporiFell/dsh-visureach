import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const name = 'bm01-round2-preflight-probe'
export const inject = ['tools', 'agents', 'llm']

async function listFiles(root) {
  const res = []
  for (const ent of await readdir(root, { withFileTypes: true }).catch((e) => (e.code === 'ENOENT' ? [] : Promise.reject(e)))) {
    const p = join(root, ent.name)
    if (ent.isDirectory()) res.push(...(await listFiles(p)))
    else res.push(p)
  }
  return res
}

export function apply(ctx, config) {
  let intercepted = 0
  const report = {
    task_id: config.taskId,
    condition: config.condition,
    paid_model_requests: 0,
    provider_start_intercepted: 0,
    finish: 'running',
  }

  let readyResolve
  const appReady = new Promise((resolve) => {
    readyResolve = resolve
  })
  ctx.on('ready', () => readyResolve())

  const guard = async () => {
    intercepted++
    report.provider_start_intercepted = intercepted
    await workPromise.catch(() => {})
    await writeFile(config.out, JSON.stringify(report, null, 2))
    throw new Error('BM01_ROUND2_NO_PAID_PREFLIGHT: zero paid model calls')
  }
  ctx.llm.prepareCall = guard
  ctx.llm.stream = guard

  const workPromise = run().catch((err) => {
    report.finish = 'failed'
    report.error = String(err?.stack || err)
    return report
  })
  workPromise.catch(() => {})

  async function run() {
    await Promise.race([appReady, new Promise((resolve) => setTimeout(resolve, 30000))])
    const handle = await ctx.agents.create({
      sessionId: randomUUID(),
      meta: { cwd: config.work },
      agentOptions: {
        provider: 'deepseek-account',
        model: 'deepseek-flash',
        reasoningEffort: 'max',
        maxTokens: 32768,
      },
    })
    const actor = handle.agent
    const snapshot = () => {
      const s = ctx.tools.schemas(actor)
      return {
        tool_count: s.length,
        tool_names: s.map((x) => x.name).sort(),
        schema_bytes: Buffer.byteLength(JSON.stringify(s), 'utf8'),
      }
    }
    const execTool = async (toolName, args, opts = {}) => {
      let res
      let thrown = null
      try {
        res = await ctx.tools.execute({
          name: toolName,
          arguments: args,
          callId: randomUUID(),
          agent: actor,
          signal: opts.signal || new AbortController().signal,
        })
      } catch (err) {
        thrown = String(err?.message || err)
      }
      const isErr = Boolean(thrown) || Boolean(res?.isError)
      if (!opts.expectError && isErr) {
        throw new Error(`Unexpected failure in ${toolName}: ${thrown || JSON.stringify(res)}`)
      }
      const text = (res?.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n')
      return { isError: isErr, thrown, value: res?.value ?? null, text }
    }

    report.initial_surface = snapshot()

    if (['A', 'B', 'C'].includes(config.condition)) {
      const opened = await execTool('video_open', { path: config.videoPath })
      assert.equal(opened.value.visual_computation, 'uncomputed')
      assert.equal(opened.value.catalog_frames, 0)
      assert.equal(opened.value.source_frames, config.expectedFrames)
      const cacheFiles = await listFiles(config.cacheDir)
      assert.equal(
        cacheFiles.filter((f) => /\.(png|raw)$|routes\.json$|complete\.json$/.test(f)).length,
        0,
        'Round 2 default video_open must trigger ZERO background visual compute',
      )
      await execTool('observation_goal', { goal: `Round 2 zero-paid preflight check on ${config.taskId}` })
      const deliv = await execTool('delivery_request', { pts: [config.samplePts], reason: 'Verify native frame delivery before compute' })
      assert.equal(deliv.value?.images?.length ?? 0, 1)

      if (config.condition === 'A') {
        assert.equal(report.initial_surface.tool_count, 7)
      } else if (config.condition === 'B') {
        assert.equal(report.initial_surface.tool_count, 8)
        const exp = await execTool('observer_guide', { capability: 'scope_refinement' })
        assert.ok((exp.value?.newly_exposed_tools ?? []).includes('amr_scope'))
      } else if (config.condition === 'C') {
        assert.equal(report.initial_surface.tool_count, 10)
        const pl = await execTool('requirement_query', {
          questions: [{ terms: ['D2'], answer: 'yes' }],
          weights_for: ['D2'],
          weight_carrier: 'D2',
          weight_bounds_pts: [config.firstPts, config.lastPts],
        })
        assert.equal(pl.value?.inventory_statistics?.weight_status, 'uncomputed')
        const exp = await execTool('observer_guide', { capability: 'scope_refinement' })
        assert.ok((exp.value?.newly_exposed_tools ?? []).includes('amr_scope'))
      }
      report.open_value = opened.value
    } else if (config.condition === 'P1') {
      assert.equal(report.initial_surface.tool_count, 8)
      const probed = await execTool('video_probe', { input: config.videoPath })
      assert.ok(!probed.isError)
      const dry = await execTool('video_storyboard', { input: config.videoPath, dryRun: true })
      assert.ok(!dry.isError)
    } else if (config.condition === 'P2') {
      assert.ok(report.initial_surface.tool_names.includes('mcp__watch_skill__list_videos'))
      const listed = await execTool('mcp__watch_skill__list_videos', {})
      assert.ok(!listed.isError)
    }

    report.final_surface = snapshot()
    report.finish = 'passed'
    await writeFile(config.out, JSON.stringify(report, null, 2))
    return report
  }
}
