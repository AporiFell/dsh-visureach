import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const name = 'bm01-cr08-windows-probe'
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
    mode: config.mode,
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
    throw new Error('BM01_NO_PAID_PREFLIGHT: zero paid model calls')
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

    // 0. Initial surface before any video_open: 0 compute files!
    report.initial_surface = snapshot()
    assert.equal((await listFiles(config.cacheDir)).filter((f) => /observer-index-v5/.test(f)).length, 0)

    const t0 = performance.now()
    const opened = await execTool('video_open', {
      path: config.media.M02,
      ...(config.fullAnalysis ? { analysis: 'full' } : {}),
    })
    const openMs = Math.round((performance.now() - t0) * 100) / 100
    report.video_open = { ms: openMs, value: opened.value }

    if (config.mode === 'C_dynamic_full_accept') {
      // §3 Core architecture checks on default demand-driven open
      assert.equal(opened.value.visual_computation, 'uncomputed')
      assert.equal(opened.value.source_frames, 750)
      const cacheFilesAfterOpen = await listFiles(config.cacheDir)
      const sourceEntries = cacheFilesAfterOpen
        .filter((f) => /observer-index-v5[\\/][^\\/]+-source-[^\\/]+[\\/](clock|manifest|catalog|wave)\.json$/.test(f))
        .map((f) => f.split(/[\\/]/).at(-1))
        .sort()
      assert.deepEqual(sourceEntries, ['catalog.json', 'clock.json', 'manifest.json', 'wave.json'])
      assert.equal(
        cacheFilesAfterOpen.filter((f) => /\.(png|raw)$|routes\.json$|complete\.json$/.test(f)).length,
        0,
        'Default video_open must produce ZERO analysis rasters or routes.json/complete.json',
      )

      // Time-only catalog navigation + arbitrary PTS original delivery BEFORE any visual compute
      const timeNav = await execTool('catalog_search', { mode: 'earliest', start: 0, end: 5 })
      const blockedBeforeGoal = await execTool('delivery_request', { pts: [14400], reason: 'pre-goal check' }, { expectError: true })
      assert.ok(blockedBeforeGoal.isError)
      await execTool('observation_goal', { goal: 'CR-08 integrated Windows DSH acceptance & contract verification.' })
      const deliv = await execTool('delivery_request', { pts: [14400, 0, 29960], reason: 'Arbitrary PTS delivery before any compute' })
      const evId = deliv.text.match(/evidence_id=(ev-[a-f0-9]+)/)?.[1]
      assert.ok(evId, 'Missing ev-* ID')
      const nativeAfterDelivery = (await listFiles(config.cacheDir)).filter((f) => /[\\/]native[\\/]frame_\d+\.png$/.test(f))
      assert.equal(nativeAfterDelivery.length, 3, 'delivery_request should extract only the 3 requested native PNGs')
      assert.equal(
        (await listFiles(config.cacheDir)).filter((f) => !/[\\/]native[\\/]/.test(f) && /\.(png|raw)$|routes\.json$|complete\.json$/.test(f)).length,
        0,
        'Time nav & original delivery must trigger ZERO background visual compute',
      )

      // PrediLoom discovery + theoretical weight check -> ZERO visual compute!
      const plEmpty = await execTool('requirement_query', {})
      const plTheory = await execTool('requirement_query', {
        questions: [{ terms: ['local_change_detection', 'hierarchical_refinement'], operator: 'any', answer: 'yes' }],
        weights_for: ['D2'],
        weight_carrier: 'D2',
        weight_bounds_pts: [0, 29960],
      })
      assert.equal(plTheory.value?.inventory_statistics?.weight_status, 'uncomputed')
      assert.equal(
        (await listFiles(config.cacheDir)).filter((f) => /\.(raw)$|routes\.json$|complete\.json$/.test(f)).length,
        0,
        'PrediLoom theoretical lookup must not compute candidate weights or rasters',
      )

      // Activate PrediLoom-recommended tools step by step via observer_guide
      const guideSteps = []
      for (const opt of (plTheory.value?.compatible || []).filter((c) => c.activation?.status === 'on_demand')) {
        if (opt.id !== 'catalog_search' && opt.id !== 'amr_scope') continue
        const arg = opt.activation.activate_via.arguments
        const exp = await execTool('observer_guide', arg)
        guideSteps.push({
          from_option: opt.id,
          arg,
          newly_exposed_tools: exp.value?.newly_exposed_tools ?? [],
          surface: snapshot(),
        })
      }
      // Unlock remaining tools needed for contract regression & interruption tests
      for (const t of ['video_text_search', 'evidence_crop', 'observation_record', 'frame_ocr', 'amr_refine', 'evidence_routes', 'evidence_detail', 'context_resample', 'reference_sample']) {
        await execTool('observer_guide', { tool: t })
      }

      // Contract fixes on top of CR-08 bound source
      const subRes = await execTool('video_text_search', { channel: 'subtitle', start: 0, end: 5 })
      assert.equal(subRes.isError, false)
      assert.equal(subRes.value.status, 'unavailable')
      const asrRes = await execTool('video_text_search', { channel: 'asr', start: 0, end: 5 })
      assert.equal(asrRes.isError, false)

      const okCrop = await execTool('evidence_crop', {
        evidence_id: evId,
        native_xywh: [90, 180, 430, 140],
        scale: 1,
        reason: 'Valid crop around BADGE S-03',
      })
      const derivedId = JSON.parse(okCrop.value.description).derived_id
      assert.ok(derivedId)

      const oobCrop = await execTool('evidence_crop', {
        evidence_id: evId,
        native_xywh: [80, 430, 1120, 300],
        scale: 1,
        reason: 'OOB bounds test on CR-08 bound manifest',
      }, { expectError: true })
      assert.ok(oobCrop.text.includes('never silently clamped') && oobCrop.text.includes('1280x720'))

      const obsMix = await execTool('observation_record', {
        action: 'create',
        kind: 'direct',
        claim_scope: 'visual',
        content: 'Mixed ev + derived rejection test',
        evidence_ids: [evId, derivedId],
      }, { expectError: true })
      assert.ok(obsMix.text.includes(derivedId) && obsMix.text.includes('allows=[visual_region]'))

      const obsMeas = await execTool('observation_record', {
        action: 'create',
        kind: 'direct',
        claim_scope: 'measurement',
        content: 'Ev under measurement rejection test',
        evidence_ids: [evId],
      }, { expectError: true })
      assert.ok(obsMeas.text.includes(evId) && obsMeas.text.includes('allows=[visual,visual_region]'))

      const obsOk = await execTool('observation_record', {
        action: 'create',
        kind: 'direct',
        claim_scope: 'visual_region',
        content: 'Valid derived visual_region',
        evidence_ids: [derivedId],
      })
      assert.equal(obsOk.isError, false)

      const ocrEng = await execTool('frame_ocr', { pts: 14400, language: 'eng', query: 'E09' })
      assert.equal(ocrEng.value.status, 'completed')
      assert.equal(ocrEng.value.resolved_language, 'en-US')
      const ocrZh = await execTool('frame_ocr', { pts: 14400, language: 'chi_sim' })
      assert.equal(ocrZh.value.status, 'completed')
      assert.equal(ocrZh.value.resolved_language, 'zh-Hans-CN')
      const ocrZzz = await execTool('frame_ocr', { pts: 14400, language: 'zzz' })
      assert.equal(ocrZzz.value.status, 'failed')
      assert.ok(ocrZzz.value.installed_languages.includes('en-US'))

      const amrBad = await execTool('amr_scope', { bounds_pts: [0, 30000], level: 'time' }, { expectError: true })
      assert.ok(amrBad.text.includes('[0, 29960]'))
      const amrOk = await execTool('amr_scope', { bounds_pts: [0, 29960], level: 'time', execute_measurement: true })
      const refineBad = await execTool('amr_refine', {
        node_id: amrOk.value.amr.amr_node_id,
        mode: 'time',
        pts: [0, 14400, 29960],
        reason: 'Array rejection bounds hint test',
      }, { expectError: true })
      assert.ok(refineBad.text.includes('0 < pts < 29960'))

      // Scoped R3 -> R4 + Interruption & Resume + Explicit measure_weights
      const r3 = await execTool('evidence_routes', { channel: 'local_relation', relation_channel: 'R3', start: 13.8, end: 15.0 })
      const r4 = await execTool('evidence_routes', { channel: 'local_relation', relation_channel: 'R4', start: 13.8, end: 15.0 })
      assert.ok((r4.value?.computation?.relations?.computation?.tracks_reused ?? 0) > 0, 'R4 must reuse R3 tracks')

      const beforeAbort = (await listFiles(config.cacheDir)).filter((f) => /complete\.json$/.test(f)).length
      const ac = new AbortController()
      setTimeout(() => ac.abort(), 120)
      const aborted = await execTool('evidence_routes', { channel: 'local_relation', relation_channel: 'R0', start: 14.0, end: 15.2 }, { signal: ac.signal, expectError: true })
      const afterAbort = (await listFiles(config.cacheDir)).filter((f) => /complete\.json$/.test(f)).length
      assert.equal(afterAbort, beforeAbort, 'Aborted computation must not publish complete.json')
      const resumed = await execTool('evidence_routes', { channel: 'local_relation', relation_channel: 'R0', start: 14.0, end: 15.2 })
      assert.equal(resumed.value.computation_cache_hit, false)
      const cached = await execTool('evidence_routes', { channel: 'local_relation', relation_channel: 'R0', start: 14.0, end: 15.2 })
      assert.equal(cached.value.computation_cache_hit, true)

      const plMeas = await execTool('requirement_query', {
        questions: [{ terms: ['D2'], answer: 'yes' }],
        weights_for: ['D2'],
        weight_carrier: 'D2',
        weight_bounds_pts: [13800, 15000],
        measure_weights: true,
      })
      assert.ok(plMeas.value?.dynamic_attribute_matrix?.D2?.D2)

      report.checks = {
        source_entries_at_open: sourceEntries,
        time_nav_count: timeNav.value?.total ?? timeNav.value?.frames?.length ?? null,
        delivered_count: deliv.value?.images?.length ?? null,
        prediloom_attr_count: plEmpty.value?.available_attributes?.length ?? 0,
        prediloom_theory_status: plTheory.value?.inventory_statistics?.weight_status,
        guide_activation_steps: guideSteps,
        video_text_search_status: [subRes.value.status, asrRes.value.status],
        evidence_crop_oob_text: oobCrop.text.slice(0, 220),
        observation_record_bad_text: obsMix.text.slice(0, 220),
        ocr_resolved: [ocrEng.value.resolved_language, ocrZh.value.resolved_language, ocrZzz.value.status],
        amr_oob_text: amrBad.text.slice(0, 220),
        amr_refine_bad_text: refineBad.text.slice(0, 220),
        r4_tracks_reused: r4.value?.computation?.relations?.computation?.tracks_reused ?? 0,
        interruption_aborted: aborted.isError,
        interruption_no_complete_leak: afterAbort === beforeAbort,
        resumed_cache_hit: [resumed.value.computation_cache_hit, cached.value.computation_cache_hit],
        pl_measured_weight_d2: plMeas.value.dynamic_attribute_matrix.D2.D2,
      }
    } else if (config.mode === 'B_dynamic') {
      assert.equal(opened.value.visual_computation, 'uncomputed')
      const reqDisc = await execTool('observer_guide', { capability: 'overview.requirement_discovery' })
      const exp = await execTool('observer_guide', { capability: 'scope_refinement' })
      const amr = await execTool('amr_scope', { bounds_pts: [0, 29960], level: 'time' })
      report.checks = {
        b_requirement_discovery_status: reqDisc.value?.availability?.status,
        newly_exposed_tools: exp.value?.newly_exposed_tools ?? [],
        amr_executable: !amr.isError,
      }
    } else if (config.mode === 'C_static' || config.mode === 'C_dynamic_fallback') {
      const guide = await execTool('observer_guide', {})
      const amr = await execTool('amr_scope', { bounds_pts: [0, 29960], level: 'time' })
      report.checks = {
        disclosure_mode: guide.value?.disclosure_mode,
        visual_computation_at_open: opened.value.visual_computation,
        amr_executable: !amr.isError,
      }
    } else if (config.mode === 'explicit_full') {
      assert.ok(opened.value.catalog_frames === 750)
      const rootFiles = await listFiles(config.cacheDir)
      assert.ok(rootFiles.some((f) => /routes\.json$/.test(f)), 'Explicit full open must emit routes.json')
      report.checks = {
        catalog_frames: opened.value.catalog_frames,
        has_routes_json: true,
        visual_computation: opened.value.visual_computation ?? 'full_computed',
      }
    }

    report.final_surface = snapshot()
    report.finish = 'passed'
    await writeFile(config.out, JSON.stringify(report, null, 2))
    return report
  }
}
