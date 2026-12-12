/**
 * ECR-03 experimental tool row: atomic claim store mounted alongside the
 * unmodified VisuReach product.
 *
 * This module is a Cordis plugin loaded as its own profile row. It imports only
 * the deterministic store and the read-only evidence adapter. It does not import
 * and does not touch VisuReach's measurement, sampling, indexing or evidence
 * delivery code: those stay in the product row, which this row never modifies.
 *
 * Tools: claim_commit, claim_query, claim_get, claim_revise, claim_dependencies.
 * The store decides structure; the model decides meaning.
 */

import { ClaimStore } from './claim_store.mjs'
import { EvidenceRegistry } from './evidence_registry.mjs'

export const name = 'ecr03-claim-store'
export const inject = ['tools']

const RENDER = (_args, value) => [{ type: 'text', text: JSON.stringify(value) }]
const OUTPUT = { schema: { type: 'object', additionalProperties: true }, render: RENDER }

const TIME_SCHEMA = {
  type: 'object',
  description:
    'Frozen source time for the assertion. kind=point with integer pts for a single instant; '
    + 'kind=interval with integer from_pts/to_pts for a span. These are source PTS in time_base 1/1000.',
  properties: {
    kind: { type: 'string', enum: ['point', 'interval', 'unspecified'] },
    pts: { type: 'integer' },
    from_pts: { type: 'integer' },
    to_pts: { type: 'integer' },
  },
}

const SCOPE_SCHEMA = {
  type: 'object',
  description: 'Applicability boundary. A point fact does not become an interval fact; widen scope only with evidence.',
  properties: {
    time: TIME_SCHEMA,
    space: { type: 'string', description: 'Spatial limit, e.g. "upper half of frame" or "out of frame".' },
    objects: { type: 'array', items: { type: 'string' }, description: 'Objects the claim is about.' },
    conditions: { type: 'string', description: 'Necessary conditions for the claim to hold.' },
  },
}

const LOCATOR_SCHEMA = {
  type: 'object',
  description:
    'Original-image localisation. Cite evidence_ids actually delivered in this session plus the region; '
    + 'pts must equal the frozen source PTS of one cited frame. Derived crops/composites go in derived_ids and keep '
    + 'their original parent. Leave empty only for a purely derived claim, and give empty_reason.',
  properties: {
    evidence_ids: { type: 'array', items: { type: 'string' }, description: 'Delivered original evidence ids (ev-...).' },
    derived_ids: { type: 'array', items: { type: 'string' }, description: 'Derived crop/composite ids (derived-... / pack-...).' },
    pts: { type: 'integer', description: 'Frozen source PTS of the cited frame.' },
    time_base: { type: 'string', description: 'Must be 1/1000 (frozen source time base).' },
    region: { type: 'array', items: { type: 'number' }, description: '[x, y, w, h] in source pixels.' },
    empty_reason: { type: 'string' },
  },
}

const CLAIM_SCHEMA = {
  type: 'object',
  description: 'One atomic proposition. All eleven fields are required.',
  properties: {
    subject: { type: 'string' },
    predicate: { type: 'string', description: 'One single attribute, state or relation.' },
    value: {},
    source_locator: LOCATOR_SCHEMA,
    in_image_support: { type: 'string', description: 'Which visible features inside the cited image support it.' },
    context_support: {
      type: 'array',
      description: 'Existing claim ids plus the exact logical relation to this claim. Ids must already exist.',
      items: {
        type: 'object',
        properties: { claim_id: { type: 'string' }, relation: { type: 'string' } },
        required: ['claim_id'],
      },
    },
    scope: SCOPE_SCHEMA,
    conflicting_evidence: { type: 'string', description: 'Known contradicting evidence, or empty with a reason.' },
    unknown_boundary: { type: 'string', description: 'What this claim must not be extended to support.' },
    status: { type: 'string', enum: ['established', 'refuted', 'unknown'] },
    empty_reasons: {
      type: 'object',
      description:
        'Required for every empty field: field name -> why it is legitimately empty. '
        + 'Never invent evidence to fill a field.',
      additionalProperties: { type: 'string' },
    },
  },
  required: [
    'subject', 'predicate', 'value', 'source_locator', 'in_image_support',
    'context_support', 'scope', 'conflicting_evidence', 'unknown_boundary', 'status',
  ],
}

function sessionKeyOf(exec) {
  const candidates = [
    exec?.agent?.session?.id,
    exec?.agent?.sessionId,
    exec?.agent?.id,
    exec?.session?.id,
    exec?.sessionId,
  ]
  for (const candidate of candidates) {
    if (candidate != null && String(candidate).length) return String(candidate)
  }
  return 'session-unresolved'
}

export function apply(ctx, config = {}) {
  const storeRoot = String(config.storeRoot || '')
  const journalRoot = String(config.journalRoot || '')
  const frozen = {
    timeBase: String(config.timeBase || '1/1000'),
    ptsMin: Number.isFinite(config.ptsMin) ? config.ptsMin : null,
    ptsMax: Number.isFinite(config.ptsMax) ? config.ptsMax : null,
    videoSha256: config.videoSha256 || null,
  }
  if (!storeRoot) throw new Error('ecr03-claim-store: storeRoot is required')

  const sessions = new Map()

  async function stateFor(exec) {
    const key = sessionKeyOf(exec)
    let state = sessions.get(key)
    if (!state) {
      const evidence = new EvidenceRegistry({
        journalRoot,
        sessionKey: key,
        sourceVideoSha256: frozen.videoSha256,
      })
      const store = new ClaimStore({
        dir: storeRoot,
        sessionKey: key,
        evidence,
        config: frozen,
      })
      await store.load()
      state = { key, store, evidence }
      sessions.set(key, state)
    }
    await state.evidence.refresh()
    return state
  }

  const register = (tool) => ctx.tools.register(tool)

  register({
    name: 'claim_commit',
    description:
      'Store one or more atomic propositions that you have already established. Submit as soon as the evidence supports a '
      + 'proposition, not at the end. Batch related propositions in one call. The store checks structure (all fields, evidence '
      + 'ids delivered in this session, frozen PTS, dependency existence, cycles, exact duplicates) and returns stable ids. '
      + 'Structural acceptance does not mean the proposition is true; you own the visual and semantic judgement.',
    parameters: {
      type: 'object',
      properties: {
        claims: { type: 'array', items: CLAIM_SCHEMA, description: 'One or more atomic propositions.' },
        note: { type: 'string', description: 'Optional short note about why this batch is being committed now.' },
      },
      required: ['claims'],
    },
    output: OUTPUT,
    async execute(args, exec) {
      const state = await stateFor(exec)
      const result = await state.store.commit(args?.claims ?? [], { batch_id: args?.note || null })
      return result
    },
  })

  register({
    name: 'claim_query',
    description:
      'Deterministically search stored propositions by exact subject / predicate / value / status / related object / time '
      + 'point / time range, with optional combination. Exact matching only: aliases are never merged. An empty result means '
      + 'no record exists; it is not a disproof. Use claim_get for full records by id.',
    parameters: {
      type: 'object',
      properties: {
        subject: { type: 'string' },
        predicate: { type: 'string' },
        value: {},
        status: { type: 'string', enum: ['established', 'refuted', 'unknown'] },
        related_object: { type: 'string' },
        time_point: { type: 'integer', description: 'Frozen source PTS; matches point scopes and intervals containing it.' },
        time_range: { type: 'array', items: { type: 'integer' }, description: '[from_pts, to_pts]; matches overlapping spans.' },
        include_invalid: { type: 'boolean', description: 'Also return retracted / superseded / pending-revalidation claims.' },
      },
    },
    output: OUTPUT,
    async execute(args, exec) {
      const state = await stateFor(exec)
      return state.store.query(args ?? {})
    },
  })

  register({
    name: 'claim_get',
    description:
      'Read one or more stored propositions in full by id: current version, support, scope, unknown boundary and version '
      + 'history. Reading never re-samples source images; request originals yourself if you decide you need them. A claim '
      + 'pending re-validation is returned but flagged not usable as a premise.',
    parameters: {
      type: 'object',
      properties: {
        ids: { type: 'array', items: { type: 'string' }, description: 'Claim ids, e.g. ["P01","P02"].' },
      },
      required: ['ids'],
    },
    output: OUTPUT,
    async execute(args, exec) {
      const state = await stateFor(exec)
      return state.store.get(args?.ids ?? [])
    },
  })

  register({
    name: 'claim_revise',
    description:
      'Correct, narrow or retract a stored proposition. A reason is mandatory. The old version and its evidence are kept in '
      + 'history. Retracting or narrowing a claim marks every dependent claim as needing re-validation, and those claims stop '
      + 'being returned as usable premises.',
    parameters: {
      type: 'object',
      properties: {
        claim_id: { type: 'string' },
        action: { type: 'string', enum: ['correct', 'narrow', 'retract'] },
        reason: { type: 'string', description: 'Why the previous version is being changed or withdrawn.' },
        patch: {
          type: 'object',
          description: 'For correct/narrow: the fields to replace (same shape as a claim). Narrowing may only shrink scope.',
        },
      },
      required: ['claim_id', 'action', 'reason'],
    },
    output: OUTPUT,
    async execute(args, exec) {
      const state = await stateFor(exec)
      return state.store.revise(args ?? {})
    },
  })

  register({
    name: 'claim_dependencies',
    description:
      'List the upstream support claims and downstream dependents of one claim, with lifecycle and premise usability. Purely '
      + 'deterministic traversal of recorded support edges: it never invents new visual interpretations.',
    parameters: {
      type: 'object',
      properties: { claim_id: { type: 'string' } },
      required: ['claim_id'],
    },
    output: OUTPUT,
    async execute(args, exec) {
      const state = await stateFor(exec)
      return state.store.dependencies(args?.claim_id ?? '')
    },
  })
}
