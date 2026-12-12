/**
 * Independent, deterministic tests for the ECR-03 atomic claim store.
 *
 * These run with no DSH host and no model. They are the "can be tested on its
 * own" half of the module requirement; the host-integration half is exercised by
 * the engineering preflight probe inside a composed DSH profile.
 *
 * Usage: node ecr03_store_tests.mjs [report.json]
 */

import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { ClaimStore } from '../claimstore/claim_store.mjs'

const CONFIG = { timeBase: '1/1000', ptsMin: 3, ptsMax: 6910, videoSha256: 'media-sha' }
const EVIDENCE_IDS = ['ev-aaa111', 'ev-bbb222', 'ev-ccc333']
const FRAME_PTS = { 'ev-aaa111': 1000, 'ev-bbb222': 2000, 'ev-ccc333': 3000 }

function fakeEvidence() {
  return {
    available: true,
    describe: () => ({
      available: true,
      originals: 3,
      derived: 2,
      journal_loaded: true,
      journal_file: 'fixture',
      view_packs: 0,
      event_counts: { delivery_request: 1 },
      error: null,
    }),
    has: (id) => EVIDENCE_IDS.includes(id),
    get: (id) => (FRAME_PTS[id] != null ? { evidence_id: id, pts: FRAME_PTS[id] } : null),
    hasDerived: (id) => ['derived-x1', 'derived-orphan'].includes(id),
    originOf: (id) => {
      if (id === 'derived-x1') return { derived_id: id, parent_evidence_id: 'ev-aaa111' }
      if (id === 'derived-orphan') return { derived_id: id, parent_evidence_id: null }
      return null
    },
  }
}

function claim(over = {}) {
  const base = {
    subject: '水瓶',
    predicate: '瓶口朝向',
    value: '朝上',
    source_locator: {
      evidence_ids: ['ev-aaa111'],
      pts: 1000,
      time_base: '1/1000',
      region: [120, 90, 60, 80],
    },
    in_image_support: '瓶颈位于画面上部，瓶口开口朝向画面上方',
    context_support: [],
    scope: { time: { kind: 'point', pts: 1000 }, space: 'whole frame', objects: ['水瓶'], conditions: '瓶身完整可见' },
    conflicting_evidence: '',
    unknown_boundary: '该时间点的姿态判断不涉及后续运动与液体状态',
    status: 'established',
    empty_reasons: {
      context_support: '直接观察，无上游命题依赖',
      conflicting_evidence: '未观察到矛盾证据',
      unknown_boundary: '该时间点的姿态判断不涉及后续运动',
    },
  }
  return { ...base, ...over }
}

function derivedClaim(over = {}) {
  return claim({
    predicate: '瓶口边缘可见度',
    value: '清晰可辨',
    source_locator: { derived_ids: ['derived-x1'], pts: 1000, time_base: '1/1000', region: [120, 90, 60, 80] },
    context_support: [{ claim_id: 'P01', relation: '同一原图放大后的同一区域' }],
    ...over,
  })
}

const results = []
let n = 0
async function test(name, fn) {
  n++
  const started = Date.now()
  try {
    const detail = await fn()
    results.push({ index: n, name, passed: true, detail: detail ?? null, ms: Date.now() - started })
  } catch (err) {
    results.push({ index: n, name, passed: false, error: String(err?.stack || err), ms: Date.now() - started })
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}
function assertEqual(actual, expected, label) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a !== e) throw new Error(`${label}: expected ${e}, got ${a}`)
}

async function withStore(fn, { sessionKey = 'session-alpha', dir = null } = {}) {
  const root = dir || (await mkdtemp(join(tmpdir(), 'ecr03-store-')))
  const store = new ClaimStore({ dir: root, sessionKey, evidence: fakeEvidence(), config: CONFIG })
  await store.load()
  try {
    return await fn({ store, dir: root })
  } finally {
    if (!dir) await rm(root, { recursive: true, force: true })
  }
}

// ---------------------------------------------------------------- 1. commit
await test('single claim commit assigns a stable id and persists', async () => {
  return withStore(async ({ store }) => {
    const res = await store.commit([claim()])
    assertEqual(res.accepted.length, 1, 'accepted count')
    assertEqual(res.accepted[0].claim_id, 'P01', 'first id')
    assertEqual(res.rejected.length, 0, 'rejected count')
    assertEqual(res.accepted[0].lifecycle, 'active', 'lifecycle')
    assertEqual(res.evidence_registry.available, true, 'registry availability')
    return { id: res.accepted[0].claim_id, store: res.store }
  })
})

await test('batch commit stores every claim in one call', async () => {
  return withStore(async ({ store }) => {
    const res = await store.commit([
      claim(),
      claim({ predicate: '瓶底位置', value: '画面上方', source_locator: { evidence_ids: ['ev-aaa111'], pts: 1000, time_base: '1/1000' } }),
      claim({ scope: { time: { kind: 'point', pts: 2000 }, space: 'whole frame', objects: ['水瓶'], conditions: '瓶身完整可见' },
        source_locator: { evidence_ids: ['ev-bbb222'], pts: 2000, time_base: '1/1000' } }),
    ])
    assertEqual(res.submitted, 3, 'submitted')
    assertEqual(res.accepted.map((c) => c.claim_id), ['P01', 'P02', 'P03'], 'ids')
    return { accepted: res.accepted.map((c) => c.claim_id) }
  })
})

// ---------------------------------------------------------------- 2. query
await test('field query is deterministic and exact', async () => {
  return withStore(async ({ store }) => {
    await store.commit([claim(), claim({ value: '朝下', predicate: '瓶口朝向',
      scope: { time: { kind: 'point', pts: 2000 }, space: 'whole frame', objects: ['水瓶'], conditions: '可见' },
      source_locator: { evidence_ids: ['ev-bbb222'], pts: 2000, time_base: '1/1000' } })])
    const hit = await store.query({ predicate: '瓶口朝向', value: '朝上' })
    assertEqual(hit.match_count, 1, 'predicate+value match')
    assertEqual(hit.matches[0].claim_id, 'P01', 'matched id')
    const miss = await store.query({ predicate: '瓶口朝向', value: '朝左' })
    assertEqual(miss.match_count, 0, 'value alias must not merge')
    assertEqual(miss.empty_result, true, 'empty result flag')
    assert(miss.note.includes('not evidence'), 'empty result must be labelled as no-record, not disproof')
    return { matches: hit.match_count, miss_note: miss.note }
  })
})

await test('direct id access returns full record and version history', async () => {
  return withStore(async ({ store }) => {
    await store.commit([claim()])
    const got = await store.get(['P01'])
    assertEqual(got.claims.length, 1, 'claims')
    assertEqual(got.claims[0].version, 1, 'version')
    assertEqual(got.claims[0].status, 'established', 'status')
    assertEqual(got.claims[0].unknown_boundary, '该时间点的姿态判断不涉及后续运动与液体状态', 'unknown boundary kept')
    assertEqual(got.resampled_source_images, 0, 'reading must not re-sample source images')
    const missing = await store.get(['P77'])
    assertEqual(missing.empty_result, true, 'missing id is empty')
    return { version: got.claims[0].version }
  })
})

await test('time point and time range queries match correctly', async () => {
  return withStore(async ({ store }) => {
    await store.commit([
      claim(),
      claim({ value: '朝下', scope: { time: { kind: 'point', pts: 2000 }, space: 'whole frame', objects: ['水瓶'], conditions: '可见' },
        source_locator: { evidence_ids: ['ev-bbb222'], pts: 2000, time_base: '1/1000' } }),
    ])
    const intervalClaim = await store.commit([
      claim({ predicate: '翻转过程', value: '发生至少一次朝向变化',
        scope: { time: { kind: 'interval', from_pts: 1000, to_pts: 2000 }, space: 'whole frame', objects: ['水瓶'], conditions: '连续观察' },
        source_locator: { evidence_ids: ['ev-aaa111', 'ev-bbb222'], pts: null, time_base: '1/1000' },
        context_support: [{ claim_id: 'P01' }, { claim_id: 'P02' }] }),
    ])
    assertEqual(intervalClaim.accepted.length, 1, 'interval claim committed after its upstream claims')
    const point = await store.query({ time_point: 1500 })
    assertEqual(point.match_count, 1, 'point 1500 matches only the interval claim')
    assertEqual(point.matches[0].claim_id, 'P03', 'interval match')
    const range = await store.query({ time_range: [1900, 2100] })
    assertEqual(range.match_count, 2, 'range overlaps point 2000 and interval 1000-2000')
    const exact = await store.query({ time_point: 1000, predicate: '瓶口朝向' })
    assertEqual(exact.match_count, 1, 'combined point+predicate')
    return { point: point.match_count, range: range.match_count }
  })
})

// ---------------------------------------------------------------- 3. rejects
await test('nonexistent evidence reference is rejected', async () => {
  return withStore(async ({ store }) => {
    const res = await store.commit([claim({ source_locator: { evidence_ids: ['ev-does-not-exist'], pts: 1000, time_base: '1/1000' } })])
    assertEqual(res.accepted.length, 0, 'accepted')
    assertEqual(res.rejected[0].code, 'E_EVIDENCE_UNKNOWN', 'code')
    assertEqual(res.rejected[0].unknown_evidence_ids, ['ev-does-not-exist'], 'unknown ids')
    return res.rejected[0]
  })
})

await test('wrong time positioning is rejected (PTS must match the cited frame)', async () => {
  return withStore(async ({ store }) => {
    const res = await store.commit([
      claim({
        source_locator: { evidence_ids: ['ev-aaa111'], pts: 1500, time_base: '1/1000' },
        scope: { time: { kind: 'point', pts: 1500 }, space: 'whole frame', objects: ['水瓶'], conditions: '可见' },
      }),
    ])
    assertEqual(res.accepted.length, 0, 'accepted')
    assertEqual(res.rejected[0].code, 'E_TIME_LOCATOR_MISMATCH', 'code')
    assertEqual(res.rejected[0].asserted_pts, 1500, 'asserted')
    assertEqual(res.rejected[0].cited_pts, [1000], 'cited')
    return res.rejected[0]
  })
})

await test('wrong time base is rejected', async () => {
  return withStore(async ({ store }) => {
    const res = await store.commit([claim({ source_locator: { evidence_ids: ['ev-aaa111'], pts: 1000, time_base: '1/90000' } })])
    assertEqual(res.rejected[0].code, 'E_TIME_BASE_MISMATCH', 'code')
    return res.rejected[0]
  })
})

await test('exact duplicate claim is rejected with the original id', async () => {
  return withStore(async ({ store }) => {
    await store.commit([claim()])
    const again = await store.commit([claim()])
    assertEqual(again.accepted.length, 0, 'accepted')
    assertEqual(again.rejected[0].code, 'E_DUPLICATE_CLAIM', 'code')
    assertEqual(again.rejected[0].duplicate_of, 'P01', 'duplicate_of')
    return again.rejected[0]
  })
})

await test('same-scope different-value claims are surfaced as a conflict', async () => {
  return withStore(async ({ store }) => {
    await store.commit([claim()])
    const res = await store.commit([claim({ value: '朝下' })])
    assertEqual(res.accepted.length, 1, 'both claims are stored; the store does not adjudicate truth')
    assertEqual(res.conflicts.length, 1, 'conflict surfaced')
    assertEqual(res.conflicts[0].code, 'W_CONFLICT_SAME_SCOPE', 'code')
    assertEqual(res.conflicts[0].with_claim, 'P01', 'conflicting claim')
    return { accepted: res.accepted[0].claim_id, conflict: res.conflicts[0] }
  })
})

await test('same subject and predicate at different time points is not a conflict', async () => {
  return withStore(async ({ store }) => {
    await store.commit([claim()])
    const res = await store.commit([
      claim({ value: '朝下',
        scope: { time: { kind: 'point', pts: 2000 }, space: 'whole frame', objects: ['水瓶'], conditions: '可见' },
        source_locator: { evidence_ids: ['ev-bbb222'], pts: 2000, time_base: '1/1000' } }),
    ])
    assertEqual(res.accepted.length, 1, 'accepted')
    assertEqual(res.conflicts.length, 0, 'different time points must not be misjudged as conflict')
    return { conflicts: res.conflicts.length }
  })
})

await test('nonexistent upstream dependency is rejected', async () => {
  return withStore(async ({ store }) => {
    const res = await store.commit([
      claim({
        source_locator: {},
        empty_reasons: {
          source_locator: '纯逻辑派生命题，来源通过上游命题追溯',
          conflicting_evidence: '无',
          unknown_boundary: '无',
        },
        context_support: [{ claim_id: 'P99', relation: '推导' }],
      }),
    ])
    assertEqual(res.accepted.length, 0, 'accepted')
    assertEqual(res.rejected[0].code, 'E_DEPENDENCY_UNKNOWN', 'code')
    assertEqual(res.rejected[0].unknown_dependencies, ['P99'], 'unknown deps')
    return res.rejected[0]
  })
})

await test('circular dependency is rejected', async () => {
  return withStore(async ({ store }) => {
    await store.commit([claim()])
    await store.commit([
      claim({
        predicate: '朝向变化次数',
        value: '至少一次',
        source_locator: {},
        empty_reasons: { source_locator: '由 P01 与 P02 派生', conflicting_evidence: '无', unknown_boundary: '无' },
        context_support: [{ claim_id: 'P01', relation: '上游单点事实' }],
      }),
    ])
    const revised = await store.revise({
      claim_id: 'P01',
      action: 'correct',
      reason: '模拟：把上游改为依赖下游，试图形成环',
      patch: {
        source_locator: {},
        empty_reasons: {
          source_locator: '模拟环依赖',
          conflicting_evidence: '无',
          unknown_boundary: '无',
        },
        context_support: [{ claim_id: 'P02', relation: '反向依赖' }],
      },
    })
    assertEqual(revised.accepted, false, 'accepted')
    assertEqual(revised.code, 'E_DEPENDENCY_CYCLE', 'code')
    return revised
  })
})

// ---------------------------------------------------------------- 4. lifecycle
await test('upstream retraction invalidates the downstream dependent', async () => {
  return withStore(async ({ store }) => {
    await store.commit([claim()])
    const derived = await store.commit([
      claim({
        predicate: '朝向变化次数',
        value: '至少一次',
        source_locator: {},
        empty_reasons: { source_locator: '由 P01 与 P02 派生', conflicting_evidence: '无', unknown_boundary: '无' },
        context_support: [{ claim_id: 'P01', relation: '上游单点事实' }],
      }),
    ])
    assertEqual(derived.accepted[0].claim_id, 'P02', 'derived id')
    const revoked = await store.revise({ claim_id: 'P01', action: 'retract', reason: '时间定位错误，撤回' })
    assertEqual(revoked.accepted, true, 'revise accepted')
    assertEqual(revoked.dependents_invalidated, ['P02'], 'dependent invalidated')
    const dependent = await store.get(['P02'])
    assertEqual(dependent.claims[0].lifecycle, 'needs_revalidation', 'lifecycle')
    assertEqual(dependent.claims[0].usable_as_premise, false, 'must not stay usable as premise')
    assertEqual(dependent.claims[0].invalidated_by, 'P01.v1', 'invalidated_by')
    const defaultQuery = await store.query({ predicate: '朝向变化次数' })
    assertEqual(defaultQuery.match_count, 0, 'invalidated claim is not returned as a valid premise by default')
    const withInvalid = await store.query({ predicate: '朝向变化次数', include_invalid: true })
    assertEqual(withInvalid.match_count, 1, 'explicit include_invalid still shows it for audit')
    const deps = await store.dependencies('P01')
    assertEqual(deps.downstream, ['P02'], 'downstream listing')
    // A new claim may not build on an invalidated premise.
    const blocked = await store.commit([
      claim({ predicate: '结论', value: '已完成翻转', source_locator: {},
        empty_reasons: { source_locator: '派生', conflicting_evidence: '无', unknown_boundary: '无' },
        context_support: [{ claim_id: 'P02', relation: '上游派生' }] }),
    ])
    assertEqual(blocked.rejected[0].code, 'E_DEPENDENCY_NOT_USABLE', 'invalid premise cannot be reused')
    return { revoked: revoked.claim_id, invalidated: revoked.dependents_invalidated, lifecycle: dependent.claims[0].lifecycle }
  })
})

await test('mechanism simulation: commit P01 -> get P01 -> derive P02 from P01 -> revoke P01 -> P02 needs re-validation', async () => {
  return withStore(async ({ store }) => {
    const p01 = await store.commit([claim()])
    const read1 = await store.get([p01.accepted[0].claim_id])
    const p02 = await store.commit([
      claim({
        predicate: '同一时刻的瓶底位置',
        value: '画面上方',
        source_locator: {},
        empty_reasons: { source_locator: '由 P01 与对象身份一致性派生', conflicting_evidence: '无', unknown_boundary: '不下结论到其他时刻' },
        context_support: [{ claim_id: read1.claims[0].claim_id, relation: '同一对象同一时刻的姿态约束' }],
      }),
    ])
    const revoke = await store.revise({ claim_id: 'P01', action: 'retract', reason: '复核后认为该原图不支持瓶口朝向判断' })
    const after = await store.get(['P02'])
    assertEqual(revoke.dependents_invalidated, ['P02'], 'P02 marked')
    assertEqual(after.claims[0].usable_as_premise, false, 'P02 not usable')
    return {
      p01: p01.accepted[0].claim_id,
      p02: p02.accepted[0].claim_id,
      lifecycle_after: after.claims[0].lifecycle,
    }
  })
})

await test('narrow may only shrink scope; widening is rejected', async () => {
  return withStore(async ({ store }) => {
    await store.commit([
      claim({ scope: { time: { kind: 'interval', from_pts: 1000, to_pts: 2000 }, space: 'whole frame', objects: ['水瓶'], conditions: '可见' },
        source_locator: { evidence_ids: ['ev-aaa111', 'ev-bbb222'], pts: null, time_base: '1/1000' } }),
    ])
    const widened = await store.revise({
      claim_id: 'P01',
      action: 'narrow',
      reason: '试图扩大范围（应被拒绝）',
      patch: { scope: { time: { kind: 'interval', from_pts: 900, to_pts: 2000 }, space: 'whole frame', objects: ['水瓶'], conditions: '可见' } },
    })
    assertEqual(widened.code, 'E_NARROW_WIDENS_SCOPE', 'widening rejected')
    const narrowed = await store.revise({
      claim_id: 'P01',
      action: 'narrow',
      reason: '只保留 1000-1500 区间，因为 2000 前出现遮挡',
      patch: { scope: { time: { kind: 'interval', from_pts: 1000, to_pts: 1500 }, space: 'whole frame', objects: ['水瓶'], conditions: '可见' } },
    })
    assertEqual(narrowed.accepted, true, 'narrow accepted')
    assertEqual(narrowed.to_version, 2, 'version bumped')
    assertEqual(narrowed.previous_version_retained, true, 'history retained')
    return { widened: widened.code, narrowed_to: narrowed.to_version }
  })
})

await test('revise requires a recorded reason and keeps version history', async () => {
  return withStore(async ({ store }) => {
    await store.commit([claim()])
    const noReason = await store.revise({ claim_id: 'P01', action: 'correct', patch: { value: '朝下' } })
    assertEqual(noReason.code, 'E_REVISE_REASON_REQUIRED', 'reason required')
    const corrected = await store.revise({
      claim_id: 'P01',
      action: 'correct',
      reason: '放大后确认瓶口实际朝下',
      patch: { value: '朝下' },
    })
    assertEqual(corrected.accepted, true, 'accepted')
    const got = await store.get(['P01'])
    assertEqual(got.claims[0].version, 2, 'current version')
    assertEqual(got.claims[0].version_history.length, 2, 'both versions retained')
    assertEqual(got.claims[0].revised_reason, '放大后确认瓶口实际朝下', 'current version records the revision reason')
    assertEqual(got.claims[0].version_history[0].version, 1, 'previous version retained')
    assertEqual(got.claims[0].version_history[1].supersedes, 'P01.v1', 'new version points at the one it supersedes')
    return { versions: got.claims[0].version_history.length }
  })
})

// ---------------------------------------------------------------- 5. isolation / recovery
await test('independent sessions are stored in isolation', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ecr03-iso-'))
  try {
    const a = new ClaimStore({ dir: root, sessionKey: 'session-A', evidence: fakeEvidence(), config: CONFIG })
    const b = new ClaimStore({ dir: root, sessionKey: 'session-B', evidence: fakeEvidence(), config: CONFIG })
    await a.load()
    await b.load()
    await a.commit([claim()])
    assertEqual(a.stats().claims, 1, 'A has one claim')
    assertEqual(b.stats().claims, 0, 'B must not see A claims')
    const bQuery = await b.query({})
    assertEqual(bQuery.match_count, 0, 'B query empty')
    await b.commit([claim({ subject: '另一个瓶子' })])
    assertEqual(b.stats().claims, 1, 'B has its own claim')
    assertEqual(a.stats().claim_ids, ['P01'], 'A ids unaffected')
    return { a: a.stats().claim_ids, b: b.stats().claim_ids }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

await test('in-session persistence: a new store instance recovers the journal', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ecr03-rec-'))
  try {
    const first = new ClaimStore({ dir: root, sessionKey: 'session-R', evidence: fakeEvidence(), config: CONFIG })
    await first.load()
    await first.commit([claim()])
    await first.commit([
      claim({ predicate: '朝向变化次数', value: '至少一次', source_locator: {},
        empty_reasons: { source_locator: '由 P01 派生', conflicting_evidence: '无', unknown_boundary: '无' },
        context_support: [{ claim_id: 'P01', relation: '上游' }] }),
    ])
    await first.revise({ claim_id: 'P01', action: 'retract', reason: '恢复测试：撤回' })
    const before = first.exportAll()
    const second = new ClaimStore({ dir: root, sessionKey: 'session-R', evidence: fakeEvidence(), config: CONFIG })
    const loaded = await second.load()
    const after = second.exportAll()
    assertEqual(loaded.recovered, true, 'recovered flag')
    assertEqual(after.stats.claims, before.stats.claims, 'claim count recovered')
    assertEqual(after.stats.versions, before.stats.versions, 'version count recovered')
    assertEqual(after.claims.map((c) => c.current.lifecycle), before.claims.map((c) => c.current.lifecycle), 'lifecycles recovered')
    assertEqual(after.dependency_edges, before.dependency_edges, 'dependency edges recovered')
    const got = await second.get(['P02'])
    assertEqual(got.claims[0].usable_as_premise, false, 'invalidated state recovered')
    return { events: loaded.events, bytes: after.stats.journal_bytes }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------- 6. provenance
await test('original and derived evidence provenance is tracked', async () => {
  return withStore(async ({ store }) => {
    const direct = await store.commit([claim()])
    assertEqual(direct.accepted.length, 1, 'original evidence accepted')
    const derived = await store.commit([derivedClaim()])
    assertEqual(derived.accepted.length, 1, 'derived evidence with a parent is accepted')
    const orphan = await store.commit([
      claim({
        source_locator: { derived_ids: ['derived-orphan'], pts: 1000, time_base: '1/1000' },
        context_support: [{ claim_id: 'P01', relation: '派生' }],
      }),
    ])
    assertEqual(orphan.rejected[0].code, 'E_DERIVED_PROVENANCE_MISSING', 'orphan derived rejected')
    const unknown = await store.commit([
      claim({ source_locator: { derived_ids: ['derived-nope'], pts: 1000, time_base: '1/1000' } }),
    ])
    assertEqual(unknown.rejected[0].code, 'E_EVIDENCE_UNKNOWN', 'unknown derived rejected')
    return { direct: direct.accepted[0].claim_id, derived: derived.accepted[0].claim_id }
  })
})

await test('claim with neither evidence nor upstream support is rejected', async () => {
  return withStore(async ({ store }) => {
    const res = await store.commit([
      claim({
        source_locator: {},
        empty_reasons: { source_locator: '无', context_support: '无', conflicting_evidence: '无', unknown_boundary: '无' },
      }),
    ])
    assertEqual(res.rejected[0].code, 'E_NO_SUPPORT_PATH', 'code')
    return res.rejected[0]
  })
})

await test('missing field and empty-without-reason are rejected structurally', async () => {
  return withStore(async ({ store }) => {
    const missing = claim()
    delete missing.unknown_boundary
    const r1 = await store.commit([missing])
    assertEqual(r1.rejected[0].code, 'E_FIELD_MISSING', 'missing field')
    const r2 = await store.commit([claim({ unknown_boundary: '', empty_reasons: { conflicting_evidence: '无' } })])
    assertEqual(r2.rejected[0].code, 'E_FIELD_EMPTY_WITHOUT_REASON', 'empty without reason')
    const r3 = await store.commit([claim({ status: 'probably' })])
    assertEqual(r3.rejected[0].code, 'E_STATUS_INVALID', 'status enum')
    return { codes: [r1.rejected[0].code, r2.rejected[0].code, r3.rejected[0].code] }
  })
})

// ---------------------------------------------------------------- 7. wire shape
await test('every tool response is JSON-serialisable with a measured size', async () => {
  return withStore(async ({ store }) => {
    const responses = []
    responses.push(await store.commit([claim()]))
    responses.push(await store.get(['P01']))
    responses.push(await store.query({ predicate: '瓶口朝向' }))
    responses.push(await store.dependencies('P01'))
    responses.push(await store.revise({ claim_id: 'P01', action: 'retract', reason: '序列化测试' }))
    const sizes = responses.map((r) => Buffer.byteLength(JSON.stringify(r), 'utf8'))
    for (const [i, response] of responses.entries()) {
      const round = JSON.parse(JSON.stringify(response))
      assert(round.operation, `response ${i} lost its operation field`)
      assert(sizes[i] > 0, `response ${i} empty`)
    }
    assertEqual(responses[0].operation, 'claim_commit', 'op names preserved')
    return { chars: sizes, total_chars: sizes.reduce((a, b) => a + b, 0) }
  })
})

await test('trace journal records every operation for later overhead analysis', async () => {
  return withStore(async ({ store, dir }) => {
    await store.commit([claim()])
    await store.query({})
    await store.get(['P01'])
    await store.dependencies('P01')
    const trace = await readFile(join(dir, `trace-${store.sessionKey}.jsonl`), 'utf8')
    const rows = trace.split('\n').filter(Boolean).map((l) => JSON.parse(l))
    assertEqual(rows.length, 4, 'one trace row per operation')
    assert(rows.every((r) => typeof r.elapsed_ms === 'number'), 'each row measures elapsed time')
    assert(rows.every((r) => typeof r.response_chars === 'number'), 'each row records response size')
    return { rows: rows.map((r) => ({ op: r.op, ms: r.elapsed_ms, chars: r.response_chars })) }
  })
})

await test('responses are lossless JSON (no undefined, NaN or Infinity)', async () => {
  const problems = []
  const walk = (node, path) => {
    if (node === undefined) {
      problems.push(`undefined at ${path || '<root>'}`)
      return
    }
    if (typeof node === 'number' && !Number.isFinite(node)) {
      problems.push(`${String(node)} at ${path || '<root>'}`)
      return
    }
    if (typeof node === 'function' || typeof node === 'bigint') {
      problems.push(`${typeof node} at ${path || '<root>'}`)
      return
    }
    if (Array.isArray(node)) {
      node.forEach((item, i) => walk(item, `${path}[${i}]`))
      return
    }
    if (node && typeof node === 'object') {
      for (const [key, value] of Object.entries(node)) walk(value, path ? `${path}.${key}` : key)
    }
  }
  return withStore(async ({ store }) => {
    const responses = []
    responses.push(await store.commit([claim()]))
    responses.push(await store.query({ predicate: 'does-not-exist' }))
    responses.push(await store.query({ predicate: '瓶口朝向' }))
    responses.push(await store.get(['P01']))
    responses.push(await store.get(['P404']))
    responses.push(await store.dependencies('P01'))
    responses.push(await store.dependencies('P404'))
    responses.push(await store.revise({ claim_id: 'P01', action: 'retract', reason: 'lossless test' }))
    responses.push(await store.revise({ claim_id: 'P404', action: 'retract', reason: 'lossless test' }))
    for (const [i, response] of responses.entries()) walk(response, `response[${i}]`)
    if (problems.length) throw new Error(problems.slice(0, 6).join('; '))
    return { responses: responses.length, max_chars: Math.max(...responses.map((r) => JSON.stringify(r).length)) }
  })
})

// ---------------------------------------------------------------- report
const passed = results.filter((r) => r.passed).length
const report = {
  generated_at: new Date().toISOString(),
  module: 'claimstore/claim_store.mjs',
  host_integration: 'not covered here — see ENGINEERING_PREFLIGHT.md for the DSH host probe',
  total: results.length,
  passed,
  failed: results.length - passed,
  all_passed: passed === results.length,
  results,
}
const outFile = process.argv[2]
if (outFile) await writeFile(outFile, JSON.stringify(report, null, 2))
for (const row of results) {
  console.log(`${row.passed ? 'PASS' : 'FAIL'} ${String(row.index).padStart(2, '0')} ${row.name}${row.passed ? '' : `\n     ${row.error}`}`)
}
console.log(`\n${passed}/${results.length} passed`)
if (passed !== results.length) process.exitCode = 1
