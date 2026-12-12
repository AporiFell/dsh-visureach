/**
 * ECR-03 atomic claim store — deterministic storage, retrieval, versioning and
 * dependency maintenance for atomic propositions.
 *
 * Design boundary (task §2, §3):
 *   - This module performs NO semantic judgement. It cannot decide whether a
 *     proposition is atomic, true, or well supported. It enforces structure only:
 *     field presence, evidence-reference existence, frozen-PTS time localisation,
 *     dependency existence, dependency cycles, exact duplicates, version and
 *     lifecycle bookkeeping, and downstream invalidation.
 *   - Retrieval is exact field matching, deterministic range matching and direct
 *     ID access. No embedding, no similarity model, no LLM, no generated
 *     compound questions. Object identity and predicate aliases are never merged
 *     automatically: two different strings are two different things.
 *   - An empty query result is returned as an explicit empty result with a note.
 *     The store never reports "no record" as "false".
 *
 * Storage is an append-only JSONL journal plus an in-memory projection. A new
 * instance over the same journal recovers identical state, which is what the
 * §7 "in-session persistence and recovery" case exercises.
 *
 * Intra-batch dependencies are deliberately not supported: a claim can only cite
 * upstream claim ids that already exist, so a derived claim is committed in a
 * later call than its upstream. This keeps ids host-assigned and unguessable.
 */

export const CLAIM_FIELDS = Object.freeze([
  'claim_id',
  'subject',
  'predicate',
  'value',
  'source_locator',
  'in_image_support',
  'context_support',
  'scope',
  'conflicting_evidence',
  'unknown_boundary',
  'status',
])

/** Fields whose emptiness requires an explicit, non-empty reason. */
export const EMPTINESS_CHECKED = Object.freeze([
  'source_locator',
  'in_image_support',
  'context_support',
  'conflicting_evidence',
  'unknown_boundary',
  'value',
])

export const STATUSES = Object.freeze(['established', 'refuted', 'unknown'])
export const LIFECYCLES = Object.freeze(['active', 'superseded', 'retracted', 'needs_revalidation'])

export class ClaimStoreError extends Error {
  constructor(code, detail, extra = {}) {
    super(detail)
    this.name = 'ClaimStoreError'
    this.code = code
    this.detail = detail
    this.extra = extra
  }
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const str = (v) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim())

const isEmptyValue = (v) => {
  if (v === null || v === undefined) return true
  if (typeof v === 'string') return v.trim() === ''
  if (Array.isArray(v)) return v.length === 0
  if (isPlainObject(v)) return Object.keys(v).length === 0
  return false
}

/** Structural identity used for exact-duplicate detection. No aliasing, no stemming. */
function duplicateKey(claim) {
  const scope = isPlainObject(claim.scope) ? claim.scope : {}
  const time = isPlainObject(scope.time) ? scope.time : {}
  const timeKey = time.kind === 'interval'
    ? `interval:${time.from_pts}-${time.to_pts}`
    : `point:${time.pts ?? 'none'}`
  return JSON.stringify([
    str(claim.subject),
    str(claim.predicate),
    str(claim.value),
    timeKey,
    str(scope.space),
    str(scope.conditions),
  ])
}

/** Time spans (inclusive) asserted by a claim's scope, in frozen source PTS. */
function timeSpans(claim) {
  const scope = isPlainObject(claim.scope) ? claim.scope : {}
  const time = isPlainObject(scope.time) ? scope.time : {}
  if (time.kind === 'interval') {
    const from = Number(time.from_pts)
    const to = Number(time.to_pts)
    if (Number.isFinite(from) && Number.isFinite(to)) return [[Math.min(from, to), Math.max(from, to)]]
    return []
  }
  const pts = Number(time.pts)
  if (Number.isFinite(pts)) return [[pts, pts]]
  return []
}

const spansOverlap = (a, b) => a.some(([a0, a1]) => b.some(([b0, b1]) => a0 <= b1 && b0 <= a1))

export class ClaimStore {
  /**
   * @param {object} options
   * @param {string} options.dir          journal directory (one per session)
   * @param {string} options.sessionKey   session identity used for isolation
   * @param {object} [options.evidence]   evidence registry adapter (see evidence_registry.mjs)
   * @param {object} [options.config]     frozen source clock contract
   * @param {object} [options.fs]         injectable filesystem (tests)
   * @param {() => string} [options.now]  injectable clock (tests)
   */
  constructor({ dir, sessionKey, evidence = null, config = {}, fs = null, now = null }) {
    if (!dir) throw new ClaimStoreError('E_CONFIG', 'dir is required')
    if (!sessionKey) throw new ClaimStoreError('E_CONFIG', 'sessionKey is required')
    this.dir = String(dir)
    this.sessionKey = String(sessionKey)
    this.evidence = evidence
    this.config = {
      timeBase: config.timeBase || '1/1000',
      ptsMin: Number.isFinite(config.ptsMin) ? config.ptsMin : null,
      ptsMax: Number.isFinite(config.ptsMax) ? config.ptsMax : null,
      videoSha256: config.videoSha256 || null,
    }
    this.fs = fs
    this.clock = typeof now === 'function' ? now : () => new Date().toISOString()
    this.journalFile = joinPath(this.dir, `claims-${safeKey(this.sessionKey)}.jsonl`)
    this.traceFile = joinPath(this.dir, `trace-${safeKey(this.sessionKey)}.jsonl`)
    this.claims = new Map()      // claim_id -> { claim_id, versions: [record], current: record }
    this.dependents = new Map()  // upstream id -> Set(downstream id)
    this.events = 0
    this.recovered = false
    this.journalBytes = 0
  }

  // ------------------------------------------------------------------ persistence
  async load() {
    const text = await this.#read(this.journalFile)
    this.journalBytes = text ? byteLength(text) : 0
    if (!text) return { recovered: false, events: 0 }
    let replayed = 0
    for (const line of text.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed) continue
      let event
      try {
        event = JSON.parse(trimmed)
      } catch {
        throw new ClaimStoreError('E_JOURNAL_CORRUPT', `unparseable journal line: ${trimmed.slice(0, 120)}`)
      }
      this.#apply(event)
      replayed++
    }
    this.recovered = replayed > 0
    return { recovered: this.recovered, events: replayed }
  }

  async #read(file) {
    if (this.fs && this.fs.readFile) {
      try {
        return await this.fs.readFile(file, 'utf8')
      } catch {
        return ''
      }
    }
    try {
      const { readFile } = await import('node:fs/promises')
      return await readFile(file, 'utf8')
    } catch {
      return ''
    }
  }

  async #append(file, text) {
    if (this.fs && this.fs.appendFile) {
      await this.fs.appendFile(file, text, 'utf8')
      return
    }
    const { appendFile, mkdir } = await import('node:fs/promises')
    await mkdir(this.dir, { recursive: true })
    await appendFile(file, text, 'utf8')
  }

  async #persist(event) {
    const line = JSON.stringify(event) + '\n'
    await this.#append(this.journalFile, line)
    this.journalBytes += byteLength(line)
    this.#apply(event)
  }

  /** Append an audit trace row for every operation (never part of claim state). */
  async trace(entry) {
    const row = { at: this.clock(), session_key: this.sessionKey, ...entry }
    await this.#append(this.traceFile, JSON.stringify(row) + '\n')
    return row
  }

  #apply(event) {
    this.events++
    if (event.op === 'commit' || event.op === 'revise') {
      const snapshot = event.snapshot
      const existing = this.claims.get(snapshot.claim_id)
      const versions = existing ? existing.versions.concat([snapshot]) : [snapshot]
      this.claims.set(snapshot.claim_id, {
        claim_id: snapshot.claim_id,
        versions,
        current: snapshot,
      })
      for (const dep of snapshot.context_support || []) {
        if (!this.dependents.has(dep.claim_id)) this.dependents.set(dep.claim_id, new Set())
        this.dependents.get(dep.claim_id).add(snapshot.claim_id)
      }
    } else if (event.op === 'invalidate') {
      for (const id of event.claim_ids) {
        const entry = this.claims.get(id)
        if (!entry) continue
        const next = {
          ...entry.current,
          lifecycle: 'needs_revalidation',
          usable_as_premise: false,
          invalidated_by: event.invalidated_by,
          invalidated_reason: event.reason,
          invalidated_at: event.at,
        }
        entry.current = next
        entry.versions = entry.versions.concat([next])
      }
    }
  }

  // ------------------------------------------------------------------ ids
  #nextClaimId() {
    return `P${String(this.claims.size + 1).padStart(2, '0')}`
  }

  #current(id) {
    const entry = this.claims.get(id)
    return entry ? entry.current : null
  }

  // ------------------------------------------------------------------ commit
  /**
   * Commit one or more atomic propositions in a single call.
   * A claim whose structure is valid but whose semantics are wrong still commits:
   * structural passing is not visual correctness.
   */
  async commit(rawClaims, meta = {}) {
    const started = nowMs()
    const batch = Array.isArray(rawClaims) ? rawClaims : [rawClaims]
    const result = {
      operation: 'claim_commit',
      session_key: this.sessionKey,
      submitted: batch.length,
      accepted: [],
      rejected: [],
      conflicts: [],
      warnings: [],
      evidence_registry: this.evidence ? this.evidence.describe() : 'unavailable',
    }
    const staged = []

    for (let i = 0; i < batch.length; i++) {
      try {
        const validated = this.#validateShape(batch[i], i)
        const rejection = this.#validateReferences(validated)
        if (rejection) throw rejection
        const conflict = this.#detectConflict(validated)
        const duplicate = this.#findDuplicate(validated)
        if (duplicate) {
          throw new ClaimStoreError(
            'E_DUPLICATE_CLAIM',
            `exact duplicate of ${duplicate}; use claim_revise to change an existing claim instead of re-submitting it`,
            { duplicate_of: duplicate },
          )
        }
        const warnings = []
        if (conflict) {
          warnings.push({ code: 'W_CONFLICT_SAME_SCOPE', ...conflict })
        }
        if (validated.scope.time.kind === 'interval' && this.#discreteSampleEvidence(validated).length > 1) {
          warnings.push({
            code: 'W_INTERVAL_FROM_DISCRETE_SAMPLES',
            message:
              'interval scope cites more than one discrete sample; several point observations do not by themselves establish '
              + 'continuous truth across the interval (structural hint only, not a semantic verdict)',
          })
        }
        staged.push({ validated, warnings })
      } catch (err) {
        if (!(err instanceof ClaimStoreError)) throw err
        result.rejected.push({ index: i, code: err.code, message: err.detail, ...err.extra })
      }
    }

    for (const item of staged) {
      const record = this.#newRecord(item.validated)
      await this.#persist({ op: 'commit', at: this.clock(), batch: meta.batch_id || null, snapshot: record })
      result.accepted.push({
        claim_id: record.claim_id,
        version: record.version,
        status: record.status,
        lifecycle: record.lifecycle,
        usable_as_premise: record.usable_as_premise,
      })
      for (const w of item.warnings) {
        result.warnings.push({ claim_id: record.claim_id, ...w })
        if (w.code === 'W_CONFLICT_SAME_SCOPE') result.conflicts.push({ claim_id: record.claim_id, ...w })
      }
    }

    result.store = this.stats()
    result.elapsed_ms = nowMs() - started
    await this.trace({
      op: 'commit',
      submitted: result.submitted,
      accepted: result.accepted.map((c) => c.claim_id),
      rejected_codes: result.rejected.map((r) => r.code),
      warnings: result.warnings.map((w) => w.code),
      elapsed_ms: result.elapsed_ms,
      response_chars: byteLength(JSON.stringify(result)),
    })
    return result
  }

  #validateShape(raw, index) {
    if (!isPlainObject(raw)) {
      throw new ClaimStoreError('E_CLAIM_NOT_OBJECT', 'each claim must be an object', { index })
    }
    const reasons = isPlainObject(raw.empty_reasons) ? raw.empty_reasons : {}
    const claim = {}
    for (const field of CLAIM_FIELDS) {
      if (field === 'claim_id') continue
      if (!(field in raw)) {
        throw new ClaimStoreError('E_FIELD_MISSING', `required field "${field}" is absent`, { index, field })
      }
      claim[field] = raw[field]
    }
    claim.status = str(claim.status)
    if (!STATUSES.includes(claim.status)) {
      throw new ClaimStoreError('E_STATUS_INVALID', `status must be one of ${STATUSES.join('|')}`, { index, field: 'status' })
    }
    if (!isPlainObject(claim.source_locator) && !isEmptyValue(claim.source_locator)) {
      throw new ClaimStoreError('E_SOURCE_LOCATOR_SHAPE', 'source_locator must be an object or empty', { index, field: 'source_locator' })
    }
    if (!Array.isArray(claim.context_support) && !isEmptyValue(claim.context_support)) {
      throw new ClaimStoreError('E_CONTEXT_SUPPORT_SHAPE', 'context_support must be an array or empty', { index, field: 'context_support' })
    }
    if (!isPlainObject(claim.scope)) {
      throw new ClaimStoreError('E_SCOPE_SHAPE', 'scope must be an object describing time/space/objects/conditions', { index, field: 'scope' })
    }
    for (const field of EMPTINESS_CHECKED) {
      if (!isEmptyValue(claim[field])) continue
      if (!str(reasons[field])) {
        throw new ClaimStoreError(
          'E_FIELD_EMPTY_WITHOUT_REASON',
          `field "${field}" is empty and no reason was given in empty_reasons.${field}`,
          { index, field },
        )
      }
    }
    claim.empty_reasons = reasons
    claim.subject = str(claim.subject)
    claim.predicate = str(claim.predicate)
    claim.in_image_support = str(claim.in_image_support)
    claim.conflicting_evidence = str(claim.conflicting_evidence)
    claim.unknown_boundary = str(claim.unknown_boundary)
    if (typeof claim.value === 'string') claim.value = claim.value.trim()
    if (!claim.subject) throw new ClaimStoreError('E_SUBJECT_EMPTY', 'subject must be a non-empty string', { index })
    if (!claim.predicate) throw new ClaimStoreError('E_PREDICATE_EMPTY', 'predicate must be a non-empty string', { index })
    claim.scope = this.#validateScope(claim.scope, index)
    claim.source_locator = normaliseLocator(claim.source_locator)
    claim.context_support = dependencyRefs(claim.context_support)
    return claim
  }

  #validateScope(scope, index) {
    const out = {
      time: null,
      space: isEmptyValue(scope.space) ? null : str(scope.space),
      objects: Array.isArray(scope.objects) ? scope.objects.map(str).filter(Boolean) : [],
      conditions: isEmptyValue(scope.conditions) ? null : str(scope.conditions),
    }
    const time = scope.time
    if (time == null || isEmptyValue(time)) {
      out.time = { kind: 'unspecified', pts: null, from_pts: null, to_pts: null, time_base: this.config.timeBase }
      return out
    }
    if (!isPlainObject(time)) throw new ClaimStoreError('E_TIME_SHAPE', 'scope.time must be an object', { index })
    if (time.kind === 'interval') {
      const from = integerOrNull(time.from_pts)
      const to = integerOrNull(time.to_pts)
      if (from === null || to === null) {
        throw new ClaimStoreError(
          'E_TIME_BOUNDS_INVALID',
          'interval scope requires integer from_pts and to_pts in frozen source PTS (no display-time floats)',
          { index },
        )
      }
      if (from > to) throw new ClaimStoreError('E_TIME_BOUNDS_INVALID', `from_pts ${from} is after to_pts ${to}`, { index })
      this.#assertPtsRange(from, index)
      this.#assertPtsRange(to, index)
      out.time = { kind: 'interval', pts: null, from_pts: from, to_pts: to, time_base: this.config.timeBase }
      return out
    }
    if (['point', 'unspecified', null, undefined].includes(time.kind)) {
      const pts = integerOrNull(time.pts)
      if (time.kind === 'point' && pts === null) {
        throw new ClaimStoreError('E_TIME_POINT_INVALID', 'point scope requires an integer pts', { index })
      }
      if (pts !== null) this.#assertPtsRange(pts, index)
      out.time = {
        kind: pts === null ? 'unspecified' : 'point',
        pts,
        from_pts: null,
        to_pts: null,
        time_base: this.config.timeBase,
      }
      return out
    }
    throw new ClaimStoreError('E_TIME_KIND_INVALID', `unknown scope.time.kind "${time.kind}"`, { index })
  }

  #assertPtsRange(pts, index) {
    const { ptsMin, ptsMax } = this.config
    if (ptsMin !== null && pts < ptsMin) {
      throw new ClaimStoreError('E_TIME_PTS_OUT_OF_SOURCE', `pts ${pts} is before the first frozen source PTS ${ptsMin}`, { index })
    }
    if (ptsMax !== null && pts > ptsMax) {
      throw new ClaimStoreError('E_TIME_PTS_OUT_OF_SOURCE', `pts ${pts} is after the last frozen source PTS ${ptsMax}`, { index })
    }
  }

  #validateReferences(claim) {
    const locator = claim.source_locator
    if (locator.time_base !== null && locator.time_base !== this.config.timeBase) {
      return new ClaimStoreError(
        'E_TIME_BASE_MISMATCH',
        `time_base "${locator.time_base}" does not match the frozen source time base "${this.config.timeBase}"`,
      )
    }
    const evidenceIds = locator.evidence_ids
    const derivedIds = locator.derived_ids
    if (evidenceIds.length || derivedIds.length) {
      if (!this.evidence || !this.evidence.available) {
        return new ClaimStoreError(
          'E_EVIDENCE_REGISTRY_UNAVAILABLE',
          'no delivered-evidence record is available for this session, so evidence references cannot be verified; '
          + 'the commit is rejected rather than accepting an unverifiable reference',
          { evidence_ids: evidenceIds.concat(derivedIds) },
        )
      }
      const missing = []
      for (const id of evidenceIds) if (!this.evidence.has(id)) missing.push(id)
      for (const id of derivedIds) if (!this.evidence.hasDerived(id)) missing.push(id)
      if (missing.length) {
        return new ClaimStoreError(
          'E_EVIDENCE_UNKNOWN',
          `evidence id(s) were never delivered in this session: ${missing.join(', ')}`,
          { unknown_evidence_ids: missing },
        )
      }
      for (const id of derivedIds) {
        const origin = this.evidence.originOf(id)
        if (!origin || !origin.parent_evidence_id) {
          return new ClaimStoreError('E_DERIVED_PROVENANCE_MISSING', `derived evidence ${id} has no traceable original parent`, {
            derived_id: id,
          })
        }
      }
      const pts = locator.pts
      if (pts !== null && evidenceIds.length) {
        const cited = evidenceIds.map((id) => this.evidence.get(id)).filter(Boolean)
        const ptsSet = new Set(cited.map((e) => e.pts))
        if (cited.length && !ptsSet.has(pts)) {
          return new ClaimStoreError(
            'E_TIME_LOCATOR_MISMATCH',
            `asserted pts ${pts} does not match any cited original evidence's frozen PTS (${[...ptsSet].join(', ')}); `
            + 'time localisation must use the source PTS of the image actually cited',
            { asserted_pts: pts, cited_pts: [...ptsSet] },
          )
        }
      }
      if (pts !== null) this.#assertPtsRange(pts, null)
    } else {
      const deps = claim.context_support
      if (!deps.length) {
        return new ClaimStoreError(
          'E_NO_SUPPORT_PATH',
          'claim cites neither original or derived evidence nor upstream claims; at least one support path is required',
        )
      }
    }
    const depIds = claim.context_support.map((d) => d.claim_id)
    const unknown = depIds.filter((id) => !this.claims.has(id))
    if (unknown.length) {
      return new ClaimStoreError('E_DEPENDENCY_UNKNOWN', `upstream claim id(s) do not exist: ${unknown.join(', ')}`, {
        unknown_dependencies: unknown,
      })
    }
    const unusable = depIds.filter((id) => this.claims.get(id).current.usable_as_premise === false)
    if (unusable.length) {
      return new ClaimStoreError(
        'E_DEPENDENCY_NOT_USABLE',
        `upstream claim(s) are not valid premises (retracted, superseded or pending re-validation): ${unusable.join(', ')}`,
        { unusable_dependencies: unusable },
      )
    }
    const cycle = this.#findCycle(depIds)
    if (cycle) return new ClaimStoreError('E_DEPENDENCY_CYCLE', `dependency cycle detected: ${cycle.join(' -> ')}`, { cycle })
    return null
  }

  #findCycle(depIds) {
    const state = new Map()
    const walk = (id, path) => {
      if (state.get(id) === 'done') return null
      if (state.get(id) === 'visiting') return path.concat([id])
      state.set(id, 'visiting')
      const entry = this.claims.get(id)
      for (const dep of entry?.current.context_support || []) {
        const found = walk(dep.claim_id, path.concat([id]))
        if (found) return found
      }
      state.set(id, 'done')
      return null
    }
    for (const id of depIds) {
      const found = walk(id, [])
      if (found) return found
    }
    return null
  }

  #detectConflict(claim) {
    const spans = timeSpans(claim)
    if (!spans.length) return null
    for (const entry of this.claims.values()) {
      const other = entry.current
      if (!other.usable_as_premise) continue
      if (str(other.subject) !== str(claim.subject)) continue
      if (str(other.predicate) !== str(claim.predicate)) continue
      if (str(other.value) === str(claim.value)) continue
      if (!spansOverlap(spans, timeSpans(other))) continue
      return {
        with_claim: other.claim_id,
        with_version: other.version,
        other_value: other.value,
        message: 'same subject and predicate over an overlapping time span with a different value; '
          + 'both claims are stored and the conflict is surfaced, not resolved by the store',
      }
    }
    return null
  }

  #findDuplicate(claim) {
    const key = duplicateKey(claim)
    for (const entry of this.claims.values()) {
      const other = entry.current
      if (!other.usable_as_premise) continue
      if (duplicateKey(other) === key) return other.claim_id
    }
    return null
  }

  #discreteSampleEvidence(claim) {
    const ids = claim.source_locator.evidence_ids
    if (!this.evidence || !this.evidence.available) return ids
    return ids.filter((id) => {
      const frame = this.evidence.get(id)
      return frame && Number.isFinite(frame.pts)
    })
  }

  #newRecord(claim) {
    const claim_id = this.#nextClaimId()
    const now = this.clock()
    return {
      ...claim,
      claim_id,
      version: 1,
      version_id: `${claim_id}.v1`,
      lifecycle: 'active',
      usable_as_premise: true,
      supersedes: null,
      revised_reason: null,
      committed_at: now,
      session_key: this.sessionKey,
    }
  }

  // ------------------------------------------------------------------ get
  async get(ids) {
    const started = nowMs()
    const list = arrayOfStrings(ids)
    const claims = []
    const missing = []
    for (const id of list) {
      const entry = this.claims.get(id)
      if (!entry) {
        missing.push(id)
        continue
      }
      claims.push({ ...entry.current, version_history: entry.versions.map(summariseVersion) })
    }
    const result = {
      operation: 'claim_get',
      requested: list.length,
      claims,
      missing,
      empty_result: claims.length === 0,
      note: claims.length === 0 && list.length > 0
        ? 'No claim with that id exists. This is an empty result, not evidence that the proposition is false.'
        : null,
      resampled_source_images: 0,
      elapsed_ms: nowMs() - started,
    }
    await this.trace({
      op: 'get',
      ids: list,
      returned: claims.map((c) => c.claim_id),
      missing: missing.length,
      elapsed_ms: result.elapsed_ms,
      response_chars: byteLength(JSON.stringify(result)),
    })
    return result
  }

  // ------------------------------------------------------------------ query
  /** Deterministic field / range / id query. String matching is exact after trimming. */
  async query(filter = {}) {
    const started = nowMs()
    const f = isPlainObject(filter) ? filter : {}
    const includeInvalid = f.include_invalid === true
    const matches = []
    const filterErrors = []
    const timePoint = integerOrNull(f.time_point)
    if (f.time_point != null && timePoint === null) {
      filterErrors.push({ field: 'time_point', code: 'E_TIME_POINT_INVALID', message: 'time_point must be an integer PTS' })
    }
    let range = null
    if (f.time_range != null) {
      const raw = Array.isArray(f.time_range) ? f.time_range : null
      const from = integerOrNull(raw?.[0])
      const to = integerOrNull(raw?.[1])
      if (!raw || raw.length !== 2 || from === null || to === null) {
        filterErrors.push({ field: 'time_range', code: 'E_TIME_RANGE_INVALID', message: 'time_range must be [from_pts, to_pts] integers' })
      } else {
        range = [Math.min(from, to), Math.max(from, to)]
      }
    }
    for (const entry of this.claims.values()) {
      const c = entry.current
      if (!includeInvalid && c.usable_as_premise === false) continue
      if (f.subject != null && str(c.subject) !== str(f.subject)) continue
      if (f.predicate != null && str(c.predicate) !== str(f.predicate)) continue
      if (f.value != null && str(c.value) !== str(f.value)) continue
      if (f.status != null && str(c.status) !== str(f.status)) continue
      if (f.related_object != null) {
        const objects = (c.scope.objects || []).concat([str(c.subject)])
        if (!objects.some((o) => str(o) === str(f.related_object))) continue
      }
      if (timePoint !== null) {
        const spans = timeSpans(c)
        if (!spans.some(([a0, a1]) => a0 <= timePoint && timePoint <= a1)) continue
      }
      if (range) {
        const spans = timeSpans(c)
        if (!spans.some(([a0, a1]) => a0 <= range[1] && range[0] <= a1)) continue
      }
      matches.push({
        claim_id: c.claim_id,
        version: c.version,
        subject: c.subject,
        predicate: c.predicate,
        value: c.value,
        status: c.status,
        lifecycle: c.lifecycle,
        usable_as_premise: c.usable_as_premise,
        time: c.scope.time,
        space: c.scope.space,
      })
    }
    const result = {
      operation: 'claim_query',
      filter: f,
      match_count: matches.length,
      matches,
      empty_result: matches.length === 0,
      note: matches.length === 0
        ? 'No claim matches this filter. An empty result means no record exists; it is not evidence that the proposition is '
          + 'false and it does not confirm the negated proposition.'
        : null,
      filter_errors: filterErrors.length ? filterErrors : null,
      alias_merging: 'none — object identity and predicate aliases are never merged automatically',
      elapsed_ms: nowMs() - started,
    }
    await this.trace({
      op: 'query',
      filter: f,
      match_count: matches.length,
      elapsed_ms: result.elapsed_ms,
      response_chars: byteLength(JSON.stringify(result)),
    })
    return result
  }

  // ------------------------------------------------------------------ revise
  async revise({ claim_id, action, reason, patch } = {}) {
    const started = nowMs()
    const id = str(claim_id)
    const entry = this.claims.get(id)
    const fail = async (code, message, extra = {}) => {
      const result = {
        operation: 'claim_revise',
        claim_id: id || null,
        accepted: false,
        code,
        message,
        ...extra,
        elapsed_ms: nowMs() - started,
      }
      await this.trace({ op: 'revise', claim_id: id, accepted: false, code, elapsed_ms: result.elapsed_ms })
      return result
    }
    if (!entry) return fail('E_CLAIM_UNKNOWN', 'no claim with that id exists')
    const act = str(action)
    if (!['correct', 'narrow', 'retract'].includes(act)) {
      return fail('E_REVISE_ACTION_INVALID', 'action must be correct, narrow or retract')
    }
    const why = str(reason)
    if (!why) return fail('E_REVISE_REASON_REQUIRED', 'a revision must record why the previous version is changed or withdrawn')

    const previous = entry.current
    let next
    if (act === 'retract') {
      next = {
        ...previous,
        version: previous.version + 1,
        version_id: `${previous.claim_id}.v${previous.version + 1}`,
        lifecycle: 'retracted',
        usable_as_premise: false,
        revised_reason: why,
        supersedes: previous.version_id,
        revised_at: this.clock(),
      }
    } else {
      const merged = { ...previous, ...(isPlainObject(patch) ? patch : {}) }
      merged.empty_reasons = isPlainObject(patch?.empty_reasons) ? patch.empty_reasons : previous.empty_reasons
      let claim
      try {
        claim = this.#validateShape(merged, 0)
      } catch (err) {
        if (!(err instanceof ClaimStoreError)) throw err
        return fail(err.code, err.detail, err.extra)
      }
      const referenceError = this.#validateReferencesOnRevise(claim, previous.claim_id)
      if (referenceError) return fail(referenceError.code, referenceError.detail, referenceError.extra)
      if (act === 'narrow') {
        const widened = widenedScope(previous, claim)
        if (widened.length) {
          return fail(
            'E_NARROW_WIDENS_SCOPE',
            `action=narrow may only shrink scope, but these dimensions were widened or changed: ${widened.join(', ')}`,
            { widened_dimensions: widened },
          )
        }
      }
      next = {
        ...claim,
        claim_id: previous.claim_id,
        version: previous.version + 1,
        version_id: `${previous.claim_id}.v${previous.version + 1}`,
        lifecycle: 'active',
        usable_as_premise: true,
        supersedes: previous.version_id,
        revised_reason: why,
        revised_at: this.clock(),
      }
    }

    await this.#persist({ op: 'revise', at: this.clock(), action: act, reason: why, snapshot: next })

    const downstream = this.#downstreamOf(previous.claim_id)
    const invalidated = []
    const shouldInvalidate = act === 'retract' || act === 'narrow' || str(previous.value) !== str(next.value)
    if (shouldInvalidate && downstream.length) {
      await this.#persist({
        op: 'invalidate',
        at: this.clock(),
        claim_ids: downstream,
        invalidated_by: previous.version_id,
        reason: `${previous.claim_id} changed at v${next.version} (${act}): ${why}`,
      })
      invalidated.push(...downstream)
    }

    const result = {
      operation: 'claim_revise',
      claim_id: next.claim_id,
      accepted: true,
      action: act,
      from_version: previous.version,
      to_version: next.version,
      previous_version_retained: true,
      reason: why,
      history: (this.claims.get(next.claim_id)?.versions || []).map(summariseVersion),
      dependents_invalidated: invalidated,
      dependents_note: invalidated.length
        ? 'dependent claims are no longer usable as premises until they are re-validated against the revised upstream claim'
        : null,
      elapsed_ms: nowMs() - started,
    }
    await this.trace({
      op: 'revise',
      claim_id: next.claim_id,
      action: act,
      invalidated,
      elapsed_ms: result.elapsed_ms,
      response_chars: byteLength(JSON.stringify(result)),
    })
    return result
  }

  #validateReferencesOnRevise(claim, selfId) {
    const direct = this.#validateReferences(claim)
    if (direct) return direct
    for (const dep of claim.context_support) {
      if (dep.claim_id === selfId) {
        return new ClaimStoreError('E_DEPENDENCY_CYCLE', `claim ${selfId} cannot depend on itself`)
      }
      // The pending edit is not in the graph yet, so check whether the new edge
      // would close a loop: dependency must not already reach the revised claim.
      const path = this.#path(dep.claim_id, selfId)
      if (path) {
        return new ClaimStoreError(
          'E_DEPENDENCY_CYCLE',
          `dependency cycle would be created: ${[selfId].concat(path).join(' -> ')}`,
          { cycle: [selfId].concat(path) },
        )
      }
    }
    return null
  }

  /** Deterministic reachability over recorded context_support edges. */
  #path(from, target) {
    const queue = [[from]]
    const seen = new Set()
    while (queue.length) {
      const path = queue.shift()
      const node = path[path.length - 1]
      if (node === target) return path
      if (seen.has(node)) continue
      seen.add(node)
      const entry = this.claims.get(node)
      for (const dep of entry?.current.context_support || []) {
        queue.push(path.concat([dep.claim_id]))
      }
    }
    return null
  }

  #downstreamOf(id) {
    const out = []
    const seen = new Set([id])
    const queue = [id]
    while (queue.length) {
      const current = queue.shift()
      for (const child of this.dependents.get(current) || []) {
        if (seen.has(child)) continue
        seen.add(child)
        out.push(child)
        queue.push(child)
      }
    }
    return out.sort()
  }

  // ------------------------------------------------------------------ dependencies
  async dependencies(id) {
    const started = nowMs()
    const key = str(id)
    const entry = this.claims.get(key)
    if (!entry) {
      const result = {
        operation: 'claim_dependencies',
        claim_id: key || null,
        upstream: [],
        downstream: [],
        empty_result: true,
        code: 'E_CLAIM_UNKNOWN',
        message: 'no claim with that id exists',
        elapsed_ms: nowMs() - started,
      }
      await this.trace({ op: 'dependencies', claim_id: key, elapsed_ms: result.elapsed_ms })
      return result
    }
    const upstream = this.#upstreamOf(key)
    const downstream = this.#downstreamOf(key)
    const result = {
      operation: 'claim_dependencies',
      claim_id: key,
      version: entry.current.version,
      lifecycle: entry.current.lifecycle,
      usable_as_premise: entry.current.usable_as_premise,
      upstream,
      downstream,
      upstream_count: upstream.length,
      downstream_count: downstream.length,
      empty_result: upstream.length === 0 && downstream.length === 0,
      note: 'Traversal follows recorded context_support edges only. The store never generates new visual interpretations or '
        + 'unconfirmed derived conclusions.',
      elapsed_ms: nowMs() - started,
    }
    await this.trace({
      op: 'dependencies',
      claim_id: key,
      upstream: upstream.length,
      downstream: downstream.length,
      elapsed_ms: result.elapsed_ms,
      response_chars: byteLength(JSON.stringify(result)),
    })
    return result
  }

  #upstreamOf(id) {
    const out = []
    const seen = new Set([id])
    const queue = [id]
    while (queue.length) {
      const current = queue.shift()
      const entry = this.claims.get(current)
      for (const dep of entry?.current.context_support || []) {
        if (seen.has(dep.claim_id)) continue
        seen.add(dep.claim_id)
        out.push({ claim_id: dep.claim_id, relation: dep.relation })
        queue.push(dep.claim_id)
      }
    }
    return out.sort((a, b) => a.claim_id.localeCompare(b.claim_id))
  }

  // ------------------------------------------------------------------ inspection
  stats() {
    let versions = 0
    let active = 0
    for (const entry of this.claims.values()) {
      versions += entry.versions.length
      if (entry.current.lifecycle === 'active' && entry.current.usable_as_premise) active++
    }
    return {
      session_key: this.sessionKey,
      claim_ids: [...this.claims.keys()],
      claims: this.claims.size,
      versions,
      active_claims: active,
      non_usable_claims: this.claims.size - active,
      journal_bytes: this.journalBytes,
      journal_file: basename(this.journalFile),
      recovered_from_journal: this.recovered,
      events_replayed: this.events,
    }
  }

  exportAll() {
    return {
      session_key: this.sessionKey,
      time_base: this.config.timeBase,
      claims: [...this.claims.values()].map((entry) => ({
        claim_id: entry.claim_id,
        current: entry.current,
        versions: entry.versions.map(summariseVersion),
      })),
      dependency_edges: [...this.dependents.entries()]
        .map(([upstream, set]) => ({ upstream, downstream: [...set].sort() }))
        .sort((a, b) => a.upstream.localeCompare(b.upstream)),
      stats: this.stats(),
    }
  }
}

// ---------------------------------------------------------------------- helpers
function summariseVersion(record) {
  return {
    version: record.version,
    version_id: record.version_id,
    lifecycle: record.lifecycle,
    usable_as_premise: record.usable_as_premise,
    status: record.status,
    supersedes: record.supersedes ?? null,
    revised_reason: record.revised_reason ?? null,
    committed_at: record.committed_at ?? null,
    revised_at: record.revised_at ?? null,
    invalidated_by: record.invalidated_by ?? null,
    subject: record.subject,
    predicate: record.predicate,
    value: record.value,
  }
}

function normaliseLocator(value) {
  const raw = isPlainObject(value) ? value : {}
  const timeBase = raw.time_base == null ? null : str(raw.time_base)
  return {
    evidence_ids: arrayOfStrings(raw.evidence_ids ?? raw.evidence_id),
    derived_ids: arrayOfStrings(raw.derived_ids ?? raw.derived_id),
    pts: integerOrNull(raw.pts),
    time_base: timeBase,
    region: Array.isArray(raw.region) && raw.region.length === 4 ? raw.region.map((n) => Number(n)) : null,
    empty_reason: str(raw.empty_reason) || null,
  }
}

function dependencyRefs(value) {
  if (value == null) return []
  const list = Array.isArray(value) ? value : [value]
  return list
    .map((item) => {
      if (isPlainObject(item)) {
        return { claim_id: str(item.claim_id ?? item.id), relation: str(item.relation) || null }
      }
      return { claim_id: str(item), relation: null }
    })
    .filter((d) => d.claim_id)
}

function widenedScope(previous, next) {
  const widened = []
  const pt = previous.scope.time
  const nt = next.scope.time
  if (pt.kind === 'point' && pt.pts !== null) {
    if (nt.kind !== 'point' || nt.pts !== pt.pts) widened.push('scope.time')
  }
  if (pt.kind === 'interval') {
    if (nt.kind !== 'interval') widened.push('scope.time.kind')
    else if (nt.from_pts < pt.from_pts || nt.to_pts > pt.to_pts) widened.push('scope.time.bounds')
  }
  if ((next.scope.space || '') && (next.scope.space || '') !== (previous.scope.space || '')) widened.push('scope.space')
  if ((next.scope.conditions || '') && (next.scope.conditions || '') !== (previous.scope.conditions || '')) {
    widened.push('scope.conditions')
  }
  const prevObjects = new Set(previous.scope.objects || [])
  for (const object of next.scope.objects || []) {
    if (!prevObjects.has(object)) widened.push('scope.objects')
  }
  return widened
}

function arrayOfStrings(value) {
  if (value == null) return []
  const list = Array.isArray(value) ? value : [value]
  return list.map((v) => str(v)).filter(Boolean)
}

function integerOrNull(value) {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isInteger(n) ? n : null
}

function safeKey(key) {
  return String(key).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 96)
}

function basename(file) {
  return String(file).split(/[\\/]/).pop()
}

function joinPath(dir, name) {
  const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/'
  return dir.endsWith('/') || dir.endsWith('\\') ? dir + name : dir + sep + name
}

function byteLength(text) {
  return Buffer.byteLength(String(text), 'utf8')
}

function nowMs() {
  return Number(process.hrtime.bigint() / 1000000n)
}
