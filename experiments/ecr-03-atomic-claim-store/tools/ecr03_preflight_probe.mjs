// ECR-03 engineering preflight probe (§7), zero paid model calls.
//
// Boots inside one composed run profile, creates the observation Agent, and:
//   1. intercepts every provider call so no paid request can leave the process;
//   2. snapshots the exact model-facing tool surface (A must not expose claim
//      tools, B must expose exactly the five claim tools and nothing else new);
//   3. exercises the claim tools through the real host path
//      `ctx.tools.execute(...)` and asserts the returned wire form;
//   4. runs the §7 matrix deterministically, including the P01/P02/revoke
//      mechanism simulation.
//
// The report is the primary evidence for ENGINEERING_PREFLIGHT.md.

import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ClaimStore } from '../claimstore/claim_store.mjs'

export const name = 'ecr03-preflight-probe'
export const inject = ['tools', 'agents', 'llm']

const CLAIM_TOOLS = ['claim_commit', 'claim_query', 'claim_get', 'claim_revise', 'claim_dependencies']

const FORBIDDEN_UNIVERSAL = [
  'bash', 'pwsh', 'read', 'write', 'edit', 'glob', 'grep',
  'web_search', 'web_fetch', 'subagent', 'subagent_fork', 'workflow', 'ralph',
  'task_start', 'task_end', 'job_list', 'job_output', 'skill', 'present',
  'plugin_manager', 'office_render', 'office_convert',
]

const VISUREACH_FORBIDDEN_IN_PEERS = [
  'video_storyboard', 'video_probe', 'video_index', 'video_locate', 'video_zoom',
  'video_subtitles', 'video_danmaku', 'video_help', 'mcp__watch_skill__',
]

function leakCheck(condition, names) {
  const universal = names.filter((n) => FORBIDDEN_UNIVERSAL.includes(n))
  const foreign = names.filter((n) => VISUREACH_FORBIDDEN_IN_PEERS.some((p) => n === p || n.startsWith(p)))
  const claim = names.filter((n) => CLAIM_TOOLS.includes(n))
  return {
    universal_leaked: universal,
    other_product_leaked: foreign,
    claim_tools_present: claim,
    passed: !universal.length && !foreign.length,
  }
}

/** Recursively collect evidence provenance rows from any tool response shape. */
function collectEvidence(value, text) {
  const found = new Map()
  const walk = (node, depth = 0) => {
    if (node == null || depth > 8) return
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1)
      return
    }
    if (typeof node === 'string') {
      if (node.startsWith('{') && node.length < 200000) {
        try {
          walk(JSON.parse(node), depth + 1)
        } catch {
          // not JSON, ignore
        }
      }
      return
    }
    if (typeof node !== 'object') return
    if (typeof node.evidence_id === 'string' && node.pts != null) {
      found.set(node.evidence_id, { id: node.evidence_id, pts: Number(node.pts), derived: false })
    }
    if (typeof node.derived_id === 'string') {
      found.set(node.derived_id, {
        id: node.derived_id,
        pts: node.pts != null ? Number(node.pts) : null,
        derived: true,
        parent: node.parent_evidence_id || null,
      })
    }
    for (const child of Object.values(node)) walk(child, depth + 1)
  }
  walk(value)
  if (typeof text === 'string') {
    for (const line of text.split('\n')) {
      const id = line.match(/evidence_id=(ev-[0-9a-f]{8,})/)
      const pts = line.match(/\bpts=(\d+)\b/)
      if (!id || !pts || found.has(id[1])) continue
      found.set(id[1], { id: id[1], pts: Number(pts[1]), derived: false })
    }
  }
  return [...found.values()]
}

export function apply(ctx, config) {
  let intercepted = 0
  const report = {
    task_id: config.taskId,
    condition: config.condition,
    product: config.product,
    paid_model_requests: 0,
    provider_start_intercepted: 0,
    finish: 'running',
    cases: [],
    tool_calls_log: [],
  }

  let readyResolve
  const appReady = new Promise((resolve) => {
    readyResolve = resolve
  })
  ctx.on('ready', () => readyResolve())

  // Pure tripwire: the host always attempts one provider call for the dummy
  // prompt, so interception is expected. Replacing the provider entry points
  // makes a real paid call impossible, and the probe's own work runs through
  // ctx.tools.execute, which does not need a provider.
  const guard = async () => {
    intercepted++
    report.provider_start_intercepted = intercepted
    // Hold the host turn until the probe's deterministic work has finished, so
    // the session cannot go idle (and the process cannot be closed) while the
    // §7 matrix is still running. A real provider call is impossible either way
    // because both entry points are replaced here.
    await workPromise.catch(() => {})
    throw new Error('BM02_NO_PAID_PREFLIGHT: zero paid model calls')
  }
  ctx.llm.prepareCall = guard
  ctx.llm.stream = guard

  const workPromise = run().catch(async (err) => {
    report.finish = 'failed'
    report.error = String(err?.stack || err)
    await writeFile(config.out, JSON.stringify(report, null, 2)).catch(() => {})
    return report
  })
  workPromise.catch(() => {})

  async function run() {
    await Promise.race([appReady, new Promise((resolve) => setTimeout(resolve, 30000))])

    const createAgent = async (label) => {
      const handle = await ctx.agents.create({
        sessionId: randomUUID(),
        meta: { cwd: config.work },
        agentOptions: {
          provider: config.route.provider,
          model: config.route.model,
          reasoningEffort: config.route.reasoningEffort,
          maxTokens: config.route.maxTokens,
        },
      })
      return { label, actor: handle.agent }
    }

    const snapshot = (actor) => {
      const schemas = ctx.tools.schemas(actor)
      return {
        tool_count: schemas.length,
        tool_names: schemas.map((x) => x.name).sort(),
        schema_bytes: Buffer.byteLength(JSON.stringify(schemas), 'utf8'),
      }
    }

    const execTool = async (actor, toolName, args, opts = {}) => {
      let res
      let thrown = null
      const started = Date.now()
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
      const elapsed = Date.now() - started
      const isErr = Boolean(thrown) || Boolean(res?.isError)
      if (!opts.expectError && isErr) {
        throw new Error(`Unexpected failure in ${toolName}: ${thrown || JSON.stringify(res)}`)
      }
      const blocks = (res?.content || []).filter((b) => b.type === 'text').map((b) => b.text)
      const text = blocks.join('\n')
      let parsed = null
      let parseError = null
      if (!isErr && text) {
        try {
          parsed = JSON.parse(text)
        } catch (err) {
          parseError = String(err?.message || err)
        }
      }
      report.tool_calls_log.push({
        tool: toolName,
        is_error: isErr,
        elapsed_ms: elapsed,
        text_chars: text.length,
        image_blocks: (res?.content || []).filter((b) => b.type === 'image').length,
      })
      return {
        isError: isErr,
        thrown,
        value: res?.value ?? null,
        text,
        text_chars: text.length,
        parsed,
        parseError,
        elapsed_ms: elapsed,
        image_blocks: (res?.content || []).filter((b) => b.type === 'image').length,
      }
    }

    const addCase = async (id, name, fn) => {
      const entry = { id, name, passed: false }
      const started = Date.now()
      try {
        const detail = await fn()
        entry.passed = true
        entry.detail = detail ?? null
      } catch (err) {
        entry.error = String(err?.message || err)
      }
      entry.ms = Date.now() - started
      report.cases.push(entry)
      return entry
    }

    const claim = (over = {}) => ({
      subject: '水瓶',
      predicate: 'probe_predicate',
      value: 'probe_value',
      source_locator: {},
      in_image_support: 'preflight 结构测试用，非真实视觉判断',
      context_support: [],
      scope: { time: { kind: 'unspecified' }, space: null, objects: ['水瓶'], conditions: null },
      conflicting_evidence: '',
      unknown_boundary: '',
      status: 'established',
      empty_reasons: {
        source_locator: 'preflight 结构测试用，不主张视觉证据',
        context_support: 'preflight 结构测试用，无上游命题',
        conflicting_evidence: 'preflight 结构测试用',
        unknown_boundary: 'preflight 结构测试用',
      },
      ...over,
    })

    const primary = await createAgent('primary')
    report.initial_surface = snapshot(primary.actor)
    report.leak_check = leakCheck(config.condition, report.initial_surface.tool_names)

    // ---------------------------------------------------------------- 1. surface
    await addCase('surface_claim_tools', 'A exposes no claim tool / B exposes exactly the five claim tools', async () => {
      const present = report.initial_surface.tool_names.filter((n) => CLAIM_TOOLS.includes(n))
      if (config.condition === 'A' && present.length) {
        throw new Error(`condition A must not expose claim tools, found ${present.join(',')}`)
      }
      if (config.condition === 'B') {
        const missing = CLAIM_TOOLS.filter((n) => !present.includes(n))
        if (missing.length) throw new Error(`condition B is missing claim tools: ${missing.join(',')}`)
      }
      const claimSchemaBytes = config.condition === 'B'
        ? Buffer.byteLength(JSON.stringify(ctx.tools.schemas(primary.actor).filter((s) => CLAIM_TOOLS.includes(s.name))), 'utf8')
        : 0
      return {
        claim_tools_present: present,
        schema_bytes_total: report.initial_surface.schema_bytes,
        claim_tool_schema_bytes: claimSchemaBytes,
        visureach_tool_count: report.initial_surface.tool_count - present.length,
      }
    })

    await addCase('surface_no_leak', 'no universal or foreign-product tool is exposed', async () => {
      if (!report.leak_check.passed) throw new Error(JSON.stringify(report.leak_check))
      return report.leak_check
    })

    // ---------------------------------------------------------------- 2. isolation (before any journal exists)
    report.isolation = {}
    const secondary = await createAgent('secondary')
    if (config.condition === 'B') {
      await addCase('session_isolation', 'a second session cannot see the first session store', async () => {
        const empty = await execTool(secondary.actor, 'claim_query', {})
        if (empty.isError) throw new Error(`query failed: ${empty.thrown || empty.text}`)
        if (empty.value?.match_count !== 0) throw new Error(`second session saw ${empty.value?.match_count} claims`)
        const closed = await execTool(
          secondary.actor,
          'claim_commit',
          { claims: [claim({ source_locator: { evidence_ids: ['ev-000000000000'], pts: 1000, time_base: '1/1000' } })] },
        )
        const code = closed.value?.rejected?.[0]?.code
        return {
          second_session_match_count: empty.value?.match_count,
          second_session_commit_code: code,
          note: 'the second session has no delivery journal, so evidence references fail closed instead of being trusted',
        }
      })
    }

    // ---------------------------------------------------------------- 3. product evidence
    const probes = {}
    const opened = await execTool(primary.actor, 'video_open', { path: config.videoPath })
    probes.video_open = {
      video_sha256: opened.value?.video_sha256,
      source_frames: opened.value?.source_frames,
      catalog_frames: opened.value?.catalog_frames,
      width: opened.value?.width,
      height: opened.value?.height,
      time_base: opened.value?.time_base,
      reused_index: opened.value?.reused_index,
    }
    await execTool(primary.actor, 'observation_goal', {
      goal: 'ECR-03 engineering preflight: verify the atomic claim store host integration; no real observation',
    })
    const delivered = await execTool(primary.actor, 'delivery_request', {
      // Frozen source PTS of real frames in M09 (verified against delivered receipts).
      pts: [3, 1204, 2405, 4808, 6009, 6910],
      reason: 'ECR-03 工程预检：取得真实交付证据 ID 以验证命题存储的证据引用校验',
    })
    let evidenceRows = collectEvidence(delivered.value, delivered.text)
    const listed = await execTool(primary.actor, 'evidence_list', {})
    const listedRows = collectEvidence(listed.value, listed.text)
    for (const row of listedRows) if (!evidenceRows.some((e) => e.id === row.id)) evidenceRows.push(row)
    const originals = evidenceRows.filter((e) => !e.derived && /^ev-[0-9a-f]{8,}$/.test(e.id))
    if (!originals.length) throw new Error('preflight could not obtain any delivered original evidence id')
    probes.delivery = {
      delivered: delivered.value?.delivered ?? null,
      images: delivered.image_blocks,
      originals: originals.length,
      first: originals.slice(0, 3),
    }
    const parent = originals[0]
    // evidence_crop is a deferred tool under dynamic disclosure; expose it the
    // same way the product's own guide does, then use it.
    const guide = await execTool(primary.actor, 'observer_guide', { tool: 'evidence_crop' })
    probes.guide_expose = {
      is_error: guide.isError,
      newly_exposed_tools: (guide.value?.newly_exposed_tools || []).slice(0, 10),
    }
    const cropped = await execTool(primary.actor, 'evidence_crop', {
      evidence_id: parent.id,
      native_xywh: [120, 90, 160, 160],
      scale: 2,
      reason: 'ECR-03 工程预检：产生派生证据以验证来源追踪',
    })
    const cropRows = collectEvidence(cropped.value, cropped.text)
    const derivedRow = cropRows.find((e) => e.derived && e.id.startsWith('derived-'))
    probes.crop = { derived_ids: cropRows.filter((e) => e.derived).map((e) => e.id), parent: parent.id }
    const mkClaim = (over = {}) => claim({
      source_locator: { evidence_ids: [parent.id], pts: parent.pts, time_base: '1/1000' },
      scope: { time: { kind: 'point', pts: parent.pts }, space: null, objects: ['水瓶'], conditions: null },
      ...over,
    })
    report.evidence_prep = probes

    if (config.condition === 'A') {
      // A has no claim tools; the engineering matrix is B-only, but the surface
      // assertions above still ran so the A/B tool delta is proven.
      report.final_surface = snapshot(primary.actor)
      report.finish = 'passed'
      await writeFile(config.out, JSON.stringify(report, null, 2))
      return report
    }

    // ---------------------------------------------------------------- 4. §7 matrix
    const state = { committedIds: [], firstCommitAt: Date.now() }
    const commitOne = async (label, payload) => {
      const res = await execTool(primary.actor, 'claim_commit', { claims: [payload], note: label })
      if (res.isError) throw new Error(`${label}: tool error ${res.thrown || res.text}`)
      return res
    }

    await addCase('wire_serialization', 'tool responses arrive as structured value plus JSON text block', async () => {
      const res = await commitOne('wire', mkClaim({ predicate: 'probe_wire', value: 'ok' }))
      const problems = []
      if (!res.value) problems.push('no structured value')
      if (!res.text) problems.push('no text block')
      if (res.parseError) problems.push(`text block is not JSON: ${res.parseError}`)
      if (res.parsed && JSON.stringify(res.parsed) !== JSON.stringify(res.value)) {
        problems.push('text block does not serialise the structured value')
      }
      if (problems.length) throw new Error(problems.join('; '))
      if ((res.value.accepted || []).length !== 1) {
        throw new Error(`structurally valid claim was not accepted: ${JSON.stringify(res.value.rejected)}`)
      }
      report.session_key = res.value.session_key || null
      state.committedIds.push(...(res.value.accepted || []).map((c) => c.claim_id))
      return {
        value_keys: Object.keys(res.value),
        text_chars: res.text_chars,
        image_blocks: res.image_blocks,
        accepted: res.value.accepted,
      }
    })

    await addCase('single_and_batch_commit', 'single commit and batch commit both assign stable ids', async () => {
      const single = await commitOne('single', mkClaim({ predicate: 'probe_single', value: 'one' }))
      const singleId = single.value.accepted?.[0]?.claim_id
      if (!singleId) throw new Error('single commit returned no id')
      const batch = await execTool(primary.actor, 'claim_commit', {
        claims: [
          mkClaim({ predicate: 'probe_batch', value: 'first' }),
          mkClaim({ predicate: 'probe_batch', value: 'second' }),
          mkClaim({ predicate: 'probe_batch', value: 'third' }),
        ],
        note: 'batch',
      })
      const ids = (batch.value.accepted || []).map((c) => c.claim_id)
      if (ids.length !== 3) throw new Error(`batch accepted ${ids.length}/3`)
      state.committedIds.push(singleId, ...ids)
      state.batchIds = ids
      return { single: singleId, batch: ids, submitted: batch.value.submitted }
    })

    await addCase('id_and_field_query', 'query by id access and by exact field', async () => {
      const byId = await execTool(primary.actor, 'claim_get', { ids: [state.committedIds[0]] })
      if (byId.value?.claims?.length !== 1) throw new Error('claim_get did not return the claim')
      const byField = await execTool(primary.actor, 'claim_query', { predicate: 'probe_batch', value: 'second' })
      if (byField.value?.match_count !== 1) throw new Error(`field query matched ${byField.value?.match_count}`)
      const alias = await execTool(primary.actor, 'claim_query', { predicate: 'probe_batch', value: 'SECOND' })
      if (alias.value?.match_count !== 0) throw new Error('case-folding merged values that must stay distinct')
      if (alias.value?.empty_result !== true) throw new Error('empty query result not flagged')
      if (!String(alias.value?.note || '').includes('not evidence')) throw new Error('empty result note missing')
      return {
        get_version: byId.value.claims[0].version,
        field_match: byField.value.match_count,
        empty_note: alias.value.note,
      }
    })

    await addCase('time_point_and_range_query', 'point and range queries resolve against frozen PTS', async () => {
      const pts = parent.pts
      const point = await execTool(primary.actor, 'claim_query', { time_point: pts })
      const exact = (point.value.matches || []).filter((m) => m.time.kind === 'point' && m.time.pts === pts)
      if (!exact.length) throw new Error(`point query at pts ${pts} matched nothing`)
      const range = await execTool(primary.actor, 'claim_query', { time_range: [pts, pts] })
      if (!(range.value.match_count >= exact.length)) throw new Error('range query returned fewer rows than point query')
      return { pts, point_matches: point.value.match_count, range_matches: range.value.match_count }
    })

    await addCase('reject_unknown_evidence', 'non-existent evidence reference is rejected', async () => {
      const res = await execTool(
        primary.actor,
        'claim_commit',
        { claims: [mkClaim({ predicate: 'probe_bad_evidence', source_locator: { evidence_ids: ['ev-deadbeefcafe'], pts: parent.pts, time_base: '1/1000' } })] },
      )
      const code = res.value?.rejected?.[0]?.code
      if (code !== 'E_EVIDENCE_UNKNOWN') throw new Error(`expected E_EVIDENCE_UNKNOWN, got ${code}`)
      return { code, message: res.value.rejected[0].message }
    })

    await addCase('reject_wrong_time_localisation', 'time localisation contradicting the cited frame is rejected', async () => {
      const wrongPts = parent.pts + 100
      const res = await execTool(primary.actor, 'claim_commit', {
        claims: [
          mkClaim({
            predicate: 'probe_bad_time',
            source_locator: { evidence_ids: [parent.id], pts: wrongPts, time_base: '1/1000' },
            scope: { time: { kind: 'point', pts: wrongPts }, space: null, objects: ['水瓶'], conditions: null },
          }),
        ],
      })
      const rejection = res.value?.rejected?.[0]
      if (rejection?.code !== 'E_TIME_LOCATOR_MISMATCH') {
        throw new Error(`expected E_TIME_LOCATOR_MISMATCH, got ${rejection?.code}`)
      }
      return { code: rejection.code, asserted_pts: rejection.asserted_pts, cited_pts: rejection.cited_pts }
    })

    await addCase('reject_exact_duplicate', 'an exact duplicate proposition is rejected with the original id', async () => {
      const first = await commitOne('dup-base', mkClaim({ predicate: 'probe_dup', value: 'same' }))
      state.committedIds.push(first.value.accepted[0].claim_id)
      const again = await execTool(primary.actor, 'claim_commit', { claims: [mkClaim({ predicate: 'probe_dup', value: 'same' })] })
      const rejection = again.value?.rejected?.[0]
      if (rejection?.code !== 'E_DUPLICATE_CLAIM') throw new Error(`expected E_DUPLICATE_CLAIM, got ${rejection?.code}`)
      if (rejection.duplicate_of !== first.value.accepted[0].claim_id) throw new Error('duplicate_of points at the wrong claim')
      return { code: rejection.code, duplicate_of: rejection.duplicate_of }
    })

    let conflictBaseId
    await addCase('conflict_same_scope', 'overlapping scope with a different value is surfaced as a conflict', async () => {
      const base = await commitOne('conflict-base', mkClaim({
        predicate: 'probe_conflict',
        value: 'value-A',
        source_locator: { evidence_ids: [parent.id], pts: parent.pts, time_base: '1/1000' },
        scope: { time: { kind: 'point', pts: parent.pts }, space: null, objects: ['水瓶'], conditions: null },
        empty_reasons: { context_support: 'probe', conflicting_evidence: 'probe', unknown_boundary: 'probe' },
      }))
      conflictBaseId = base.value.accepted[0].claim_id
      state.committedIds.push(conflictBaseId)
      const conflict = await execTool(primary.actor, 'claim_commit', {
        claims: [mkClaim({
          predicate: 'probe_conflict',
          value: 'value-B',
          source_locator: { evidence_ids: [parent.id], pts: parent.pts, time_base: '1/1000' },
          scope: { time: { kind: 'point', pts: parent.pts }, space: null, objects: ['水瓶'], conditions: null },
          empty_reasons: { context_support: 'probe', conflicting_evidence: 'probe', unknown_boundary: 'probe' },
        })],
      })
      state.committedIds.push(...(conflict.value.accepted || []).map((c) => c.claim_id))
      const surfaced = conflict.value?.conflicts?.[0]
      if (conflict.value.accepted.length !== 1) throw new Error('both conflicting claims must be stored')
      if (surfaced?.code !== 'W_CONFLICT_SAME_SCOPE') throw new Error(`expected W_CONFLICT_SAME_SCOPE, got ${surfaced?.code}`)
      if (surfaced.with_claim !== conflictBaseId) throw new Error('conflict pair is wrong')
      return { code: surfaced.code, with_claim: surfaced.with_claim }
    })

    await addCase('no_conflict_across_time_points', 'different time points with different values are not a conflict', async () => {
      const second = originals.find((e) => e.pts !== parent.pts) || originals[originals.length - 1]
      const res = await execTool(primary.actor, 'claim_commit', {
        claims: [mkClaim({
          predicate: 'probe_conflict',
          value: 'value-C',
          source_locator: { evidence_ids: [second.id], pts: second.pts, time_base: '1/1000' },
          scope: { time: { kind: 'point', pts: second.pts }, space: null, objects: ['水瓶'], conditions: null },
          empty_reasons: { context_support: 'probe', conflicting_evidence: 'probe', unknown_boundary: 'probe' },
        })],
      })
      if (res.value.accepted.length !== 1) throw new Error(`rejected: ${JSON.stringify(res.value.rejected)}`)
      if ((res.value.conflicts || []).length !== 0) throw new Error('different time points were misjudged as a conflict')
      state.committedIds.push(...res.value.accepted.map((c) => c.claim_id))
      return { accepted: res.value.accepted[0].claim_id, conflicts: res.value.conflicts.length }
    })

    await addCase('reject_unknown_dependency', 'dependency on a claim that does not exist is rejected', async () => {
      const res = await execTool(primary.actor, 'claim_commit', {
        claims: [mkClaim({
          predicate: 'probe_bad_dep',
          context_support: [{ claim_id: 'P999', relation: 'probe' }],
        })],
      })
      const rejection = res.value?.rejected?.[0]
      if (rejection?.code !== 'E_DEPENDENCY_UNKNOWN') throw new Error(`expected E_DEPENDENCY_UNKNOWN, got ${rejection?.code}`)
      return { code: rejection.code, unknown: rejection.unknown_dependencies }
    })

    let derivedClaimId
    let derivedBaseId
    await addCase('derived_evidence_provenance', 'derived evidence must keep a traceable original parent', async () => {
      if (!derivedRow) throw new Error('no derived evidence was produced by evidence_crop')
      const base = await commitOne('derive-base', mkClaim({
        predicate: 'probe_derived',
        value: 'crop-supported',
        source_locator: { derived_ids: [derivedRow.id], pts: derivedRow.pts, time_base: '1/1000' },
        scope: { time: { kind: 'point', pts: derivedRow.pts }, space: null, objects: ['水瓶'], conditions: null },
        empty_reasons: { context_support: 'probe', conflicting_evidence: 'probe', unknown_boundary: 'probe' },
      }))
      derivedBaseId = base.value.accepted[0].claim_id
      if (!derivedBaseId) throw new Error('derived claim was not accepted')
      state.committedIds.push(derivedBaseId)
      const orphan = await execTool(primary.actor, 'claim_commit', {
        claims: [mkClaim({ predicate: 'probe_bad_derived', source_locator: { derived_ids: ['derived-not-real'], pts: 1000, time_base: '1/1000' } })],
      })
      const code = orphan.value?.rejected?.[0]?.code
      if (code !== 'E_EVIDENCE_UNKNOWN') throw new Error(`expected rejection for unknown derived id, got ${code}`)
      return { accepted_derived: derivedBaseId, parent: derivedRow.parent, unknown_derived_code: code }
    })

    await addCase('reject_cycle', 'a dependency cycle is rejected', async () => {
      const upstream = await commitOne('cycle-up', mkClaim({ predicate: 'probe_cycle_up', value: 'v1' }))
      const upId = upstream.value.accepted[0].claim_id
      state.committedIds.push(upId)
      const down = await execTool(primary.actor, 'claim_commit', {
        claims: [mkClaim({
          predicate: 'probe_cycle_down',
          value: 'v1',
          context_support: [{ claim_id: upId, relation: 'probe upstream' }],
          empty_reasons: { source_locator: 'probe derived claim', context_support: 'probe', conflicting_evidence: 'probe', unknown_boundary: 'probe' },
        })],
      })
      const downId = down.value.accepted?.[0]?.claim_id
      if (!downId) throw new Error(`downstream claim rejected: ${JSON.stringify(down.value.rejected)}`)
      state.committedIds.push(downId)
      state.cyclePair = { upId, downId }
      const loop = await execTool(primary.actor, 'claim_revise', {
        claim_id: upId,
        action: 'correct',
        reason: '工程预检：试图把上游改为依赖下游以制造环',
        patch: {
          context_support: [{ claim_id: downId, relation: 'probe reverse' }],
          empty_reasons: { source_locator: 'probe', context_support: 'probe', conflicting_evidence: 'probe', unknown_boundary: 'probe' },
        },
      })
      if (loop.value?.accepted !== false || loop.value?.code !== 'E_DEPENDENCY_CYCLE') {
        throw new Error(`expected E_DEPENDENCY_CYCLE, got ${loop.value?.code}`)
      }
      return { code: loop.value.code, pair: state.cyclePair }
    })

    await addCase('downstream_invalidation', 'revising an upstream claim marks dependents as needing re-validation', async () => {
      const { upId, downId } = state.cyclePair
      const revised = await execTool(primary.actor, 'claim_revise', {
        claim_id: upId,
        action: 'retract',
        reason: '工程预检：撤回上游以验证下游失效标记',
      })
      if (revised.value?.accepted !== true) throw new Error(`retract rejected: ${JSON.stringify(revised.value)}`)
      if (!(revised.value.dependents_invalidated || []).includes(downId)) {
        throw new Error('dependent was not invalidated')
      }
      const dependent = await execTool(primary.actor, 'claim_get', { ids: [downId] })
      const record = dependent.value?.claims?.[0]
      if (!record) throw new Error('dependent claim disappeared')
      if (record.usable_as_premise !== false) throw new Error('invalidated claim is still usable as a premise')
      if (record.lifecycle !== 'needs_revalidation') throw new Error(`lifecycle is ${record.lifecycle}`)
      const blocked = await execTool(primary.actor, 'claim_commit', {
        claims: [mkClaim({
          predicate: 'probe_after_invalidation',
          context_support: [{ claim_id: downId, relation: 'probe' }],
          empty_reasons: { source_locator: 'probe', context_support: 'probe', conflicting_evidence: 'probe', unknown_boundary: 'probe' },
        })],
      })
      const code = blocked.value?.rejected?.[0]?.code
      if (code !== 'E_DEPENDENCY_NOT_USABLE') throw new Error(`expected E_DEPENDENCY_NOT_USABLE, got ${code}`)
      const deps = await execTool(primary.actor, 'claim_dependencies', { claim_id: upId })
      return {
        invalidated: revised.value.dependents_invalidated,
        dependent_lifecycle: record.lifecycle,
        blocked_new_claim: code,
        downstream_listing: deps.value?.downstream,
      }
    })

    await addCase('mechanism_simulation', 'commit P01 -> get P01 -> derive P02 from P01 -> revoke P01 -> P02 needs re-validation', async () => {
      const p01 = await commitOne('sim-p01', mkClaim({ predicate: 'probe_sim_up', value: 'v1' }))
      const p01id = p01.value.accepted[0].claim_id
      const read1 = await execTool(primary.actor, 'claim_get', { ids: [p01id] })
      if (read1.value?.claims?.length !== 1) throw new Error('P01 could not be read back')
      const p02 = await execTool(primary.actor, 'claim_commit', {
        claims: [mkClaim({
          predicate: 'probe_sim_down',
          value: 'derived-from-P01',
          context_support: [{ claim_id: read1.value.claims[0].claim_id, relation: '由 P01 推导' }],
          empty_reasons: { source_locator: '由上游命题派生', context_support: '有上游', conflicting_evidence: 'probe', unknown_boundary: 'probe' },
        })],
      })
      const p02id = p02.value.accepted?.[0]?.claim_id
      if (!p02id) throw new Error(`P02 rejected: ${JSON.stringify(p02.value.rejected)}`)
      const revoke = await execTool(primary.actor, 'claim_revise', {
        claim_id: p01id,
        action: 'retract',
        reason: '工程预检：撤销 P01，P02 应标记为需要重新验证',
      })
      const after = await execTool(primary.actor, 'claim_get', { ids: [p02id] })
      const record = after.value?.claims?.[0]
      if (!record) throw new Error('P02 disappeared')
      if (record.usable_as_premise !== false) throw new Error('P02 is still usable after P01 was revoked')
      if (record.lifecycle !== 'needs_revalidation') throw new Error(`P02 lifecycle ${record.lifecycle}`)
      state.committedIds.push(p01id, p02id)
      state.simPair = { p01id, p02id }
      return {
        p01: p01id,
        p02: p02id,
        revoke_invalidated: revoke.value.dependents_invalidated,
        p02_lifecycle: record.lifecycle,
      }
    })

    await addCase('in_session_persistence_recovery', 'a fresh store instance recovers the same journal state', async () => {
      const storeDir = join(config.runDir, 'claim-store')
      const sessionKey = report.session_key
      if (!sessionKey) throw new Error('no session key recorded from tool responses')
      const recovered = new ClaimStore({
        dir: storeDir,
        sessionKey,
        evidence: null,
        config: {
          timeBase: config.timeBase,
          ptsMin: config.ptsMin,
          ptsMax: config.ptsMax,
        },
      })
      const loaded = await recovered.load()
      if (!loaded.recovered) throw new Error('journal did not replay')
      const stats = recovered.stats()
      const first = await recovered.get([state.committedIds[0]])
      if (!first.claims.length) throw new Error('recovered store cannot read a committed claim')
      const invalidated = await recovered.get([state.simPair.p02id])
      if (invalidated.claims[0]?.usable_as_premise !== false) throw new Error('recovered store lost the invalidation state')
      return {
        events: loaded.events,
        claims: stats.claims,
        versions: stats.versions,
        journal_bytes: stats.journal_bytes,
      }
    })

    await addCase('dependency_ledger', 'dependency traversal exposes the recorded graph', async () => {
      const deps = await execTool(primary.actor, 'claim_dependencies', { claim_id: state.simPair.p01id })
      if (!(deps.value?.downstream || []).includes(state.simPair.p02id)) {
        throw new Error(`downstream missing: ${JSON.stringify(deps.value)}`)
      }
      const missing = await execTool(primary.actor, 'claim_dependencies', { claim_id: 'P999' })
      if (missing.value?.empty_result !== true) throw new Error('unknown id did not return an explicit empty result')
      return { downstream: deps.value.downstream, unknown_empty: missing.value.empty_result }
    })

    report.final_surface = snapshot(primary.actor)
    report.leak_check_final = leakCheck(config.condition, report.final_surface.tool_names)
    const claimCalls = report.tool_calls_log.filter((c) => CLAIM_TOOLS.includes(c.tool))
    report.claim_operations = {
      committed_ids: state.committedIds.length,
      claim_tool_calls: claimCalls.length,
      claim_tool_ms: claimCalls.reduce((a, c) => a + c.elapsed_ms, 0),
      claim_tool_response_chars: claimCalls.reduce((a, c) => a + c.text_chars, 0),
      vision_tool_calls: report.tool_calls_log.length - claimCalls.length,
      vision_tool_ms: report.tool_calls_log.filter((c) => !CLAIM_TOOLS.includes(c.tool)).reduce((a, c) => a + c.elapsed_ms, 0),
      by_tool: claimCalls.reduce((acc, c) => {
        const row = acc[c.tool] || { calls: 0, ms: 0, chars: 0 }
        row.calls += 1
        row.ms += c.elapsed_ms
        row.chars += c.text_chars
        acc[c.tool] = row
        return acc
      }, {}),
    }
    const failed = report.cases.filter((c) => !c.passed)
    report.summary = {
      cases: report.cases.length,
      passed: report.cases.length - failed.length,
      failed: failed.map((c) => ({ id: c.id, error: c.error })),
    }
    report.finish = failed.length ? 'failed' : 'passed'
    await writeFile(config.out, JSON.stringify(report, null, 2))
    return report
  }
}
