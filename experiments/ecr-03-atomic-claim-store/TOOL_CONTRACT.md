# TOOL_CONTRACT.md — ECR-03 atomic claim store

Status: implemented, frozen before the first paid run.
Module: `claimstore/claim_store.mjs` (deterministic store), `claimstore/evidence_registry.mjs`
(read-only evidence adapter), `claimstore/claim_tools.mjs` (Cordis tool row).
Mounting: a separate profile row next to the unmodified VisReach row; nothing in the
product's visual measurement, sampling, indexing or evidence-delivery code is imported
or modified.

## 1. Division of responsibility

| Actor | Owns |
|---|---|
| Model | visual understanding, semantic judgement, logical derivation, atomicity of what it writes |
| Store (deterministic program) | field presence, evidence-reference existence, frozen-PTS localisation, dependency existence, cycle detection, exact duplicates, version/lifecycle bookkeeping, downstream invalidation |
| Offline review (this study) | whether a stored proposition is *semantically* atomic, true, correctly scoped and correctly supported |

The store never rules on meaning. "Commit accepted" means "structurally admissible",
never "visually correct". Atomicity is never inferred from sentence length, connective
words or a regular expression anywhere in this module.

## 2. Five base operations → four tool entries

The task allows merging the five base operations into fewer tool entries to save
context. They are merged as follows, and every base semantic is preserved:

| Base operation (§5) | Tool entry | Notes |
|---|---|---|
| `claim_commit` | `claim_commit` | single or batch, one call |
| `claim_query` | `claim_query` | deterministic field / range / status filter |
| `claim_get` | `claim_get` | direct ID access, full record + version history |
| `claim_revise` | `claim_revise` | correct / narrow / retract, reason mandatory |
| `claim_dependencies` | `claim_dependencies` | upstream + downstream traversal |

`claim_query` and `claim_get` are deliberately kept separate: a search that matches
nothing and a read of a named non-existent id are different events in the audit trail
(`CLAIM_QUERY_TRACE.json`).

## 3. Claim record (all eleven fields required)

| Field | Type | Contract |
|---|---|---|
| `claim_id` | string | host-assigned, stable and unique within the session (`P01`, `P02`, …) |
| `subject` | string | non-empty object or event in this observation |
| `predicate` | string | one single attribute / state / relation |
| `value` | any JSON scalar | the judgement for that predicate |
| `source_locator` | object | `evidence_ids[]`, `derived_ids[]`, `pts`, `time_base`, `region[x,y,w,h]`, `empty_reason` |
| `in_image_support` | string | which visible features inside the cited image support it |
| `context_support` | array | `[{claim_id, relation}]`, existing ids only, relation stated |
| `scope` | object | `time{kind:point\|interval\|unspecified, pts, from_pts, to_pts}`, `space`, `objects[]`, `conditions` |
| `conflicting_evidence` | string | known contradictory evidence, or empty with a reason |
| `unknown_boundary` | string | what the claim must not be extended to support |
| `status` | enum | `established` \| `refuted` \| `unknown` |

A field may be empty only when `empty_reasons.<field>` gives a non-empty reason.
Filling a field with invented evidence is a protocol violation, not a store concern.

Derived claims (pure logical derivation from established upstream claims) may have an
empty `source_locator`, but then `context_support` must be non-empty: at least one
support path is required, and `E_NO_SUPPORT_PATH` rejects claims that have neither.

## 4. Time contract

* Frozen source clock only: integer PTS and `time_base = "1/1000"`. Display-time floats
  are rejected, not rounded.
* `scope.time.kind = point` requires integer `pts`; `interval` requires integer
  `from_pts`/`to_pts` with `from_pts <= to_pts`; both must lie inside the frozen source
  PTS range `[3, 6910]`.
* When `source_locator.pts` is set and original evidence is cited, `pts` must equal the
  frozen PTS of at least one cited frame, otherwise `E_TIME_LOCATOR_MISMATCH`. A claim
  cannot assert a time its own cited image does not show.
* A point fact and an interval fact are separate scope kinds; the store never converts
  one into the other. An interval claim citing more than one discrete sample raises the
  non-blocking warning `W_INTERVAL_FROM_DISCRETE_SAMPLES` as a structural hint only —
  it is not a semantic verdict and does not reject the claim.

## 5. Evidence contract

The adapter reads the product's own delivery journal
`<run_dir>/cache/active-journal-v3/<session>.jsonl` read-only, and builds:

* originals: `evidence_id` (`ev-<hex>`) → frozen `pts`, `seconds`, `time_base`,
  `png_sha256`, `source_frame`, `video_sha256`;
* derived: `derived_id` (`derived-…`) → `parent_evidence_id`, `native_xywh`, `scale`;
* view packs: `pack_id` → tile-derived ids and their parents.

Checks:

* an id that was never delivered in this session → `E_EVIDENCE_UNKNOWN`;
* a derived id with no traceable original parent → `E_DERIVED_PROVENANCE_MISSING`;
* no journal available for the session → `E_EVIDENCE_REGISTRY_UNAVAILABLE` and the
  commit is **rejected**. Unverifiable is never treated as verified.
* reading a claim never re-samples source images (`claim_get` returns
  `resampled_source_images: 0`); the model may request originals itself.

The adapter performs no measurement: it does not decode, crop, re-index or compare
images.

## 6. Retrieval contract

* Matching is exact after trimming. Case, aliases and object identity are **never**
  merged automatically; `"SECOND"` does not match `"second"`, and two different subject
  strings are two different subjects.
* Filters: `subject`, `predicate`, `value`, `status`, `related_object`, `time_point`,
  `time_range[from,to]`, `include_invalid`. Combination is conjunctive.
* `time_point` matches point scopes equal to it and interval scopes containing it.
  `time_range` matches any overlapping span (inclusive).
* No embedding, no similarity model, no LLM retrieval, no generated compound questions,
  no extra model calls. PrediLoom does not participate.
* Empty result is explicit: `empty_result: true` plus a note that no record exists and
  that this is not evidence the proposition is false and does not confirm its negation.
* By default, claims that are not usable premises (retracted, superseded,
  `needs_revalidation`) are excluded from query results; `include_invalid: true`
  returns them for audit.

## 7. Versioning and dependency contract

* Every commit creates `claim_id` v1; every revision creates vN+1, records the **reason**,
  and keeps every earlier version (`version_history`) and its evidence.
* `action: narrow` may only shrink scope; widening any scope dimension is rejected with
  `E_NARROW_WIDENS_SCOPE`.
* `context_support` records the upstream claim versions the derivation actually used.
* When an upstream claim is retracted, narrowed or has its value corrected, every
  transitive dependent becomes `lifecycle: needs_revalidation`,
  `usable_as_premise: false`, carrying `invalidated_by` (the exact upstream
  `version_id`) and the reason. Such claims are no longer returned as valid premises,
  and a new claim cannot depend on them (`E_DEPENDENCY_NOT_USABLE`).
* A dependent is **not** deleted and **not** rewritten: it keeps its own history and
  stays readable for audit, explicitly flagged as not usable.
* Dependency cycles are rejected. A revision whose new edge would close a loop is
  rejected with `E_DEPENDENCY_CYCLE` before anything is written.
* Intra-batch dependency is deliberately not supported: a derived claim must be
  committed in a later call than its upstream, because ids are host-assigned and
  cannot be guessed by the model. This keeps ids stable and unguessable.

## 8. Session isolation and persistence

* One store directory per run (`<run_dir>/claim-store/`), one journal per session
  (`claims-<session>.jsonl`), one trace per session (`trace-<session>.jsonl`).
* A second session in the same process cannot see the first session's claims.
* The journal is append-only JSONL and is replayed on load, so a fresh instance over the
  same directory recovers the identical claim set, versions and invalidation state.
* Every operation appends one trace row (op, session key, elapsed ms, response chars)
  used for the §10.4 overhead measurement. Trace rows are audit only; they never affect
  claim state.

## 9. Error and warning codes

| Code | Meaning |
|---|---|
| `E_CLAIM_NOT_OBJECT` | batch element is not an object |
| `E_FIELD_MISSING` | one of the eleven fields is absent |
| `E_FIELD_EMPTY_WITHOUT_REASON` | a field is empty and `empty_reasons.<field>` is missing |
| `E_STATUS_INVALID` | status outside `established\|refuted\|unknown` |
| `E_SCOPE_SHAPE` / `E_TIME_SHAPE` / `E_TIME_KIND_INVALID` | malformed scope/time |
| `E_TIME_POINT_INVALID` / `E_TIME_BOUNDS_INVALID` | non-integer or inverted PTS |
| `E_TIME_PTS_OUT_OF_SOURCE` | PTS outside the frozen source range |
| `E_TIME_BASE_MISMATCH` | time base is not `1/1000` |
| `E_EVIDENCE_REGISTRY_UNAVAILABLE` | no delivered-evidence record → fail closed |
| `E_EVIDENCE_UNKNOWN` | evidence id never delivered in this session |
| `E_DERIVED_PROVENANCE_MISSING` | derived id has no traceable original parent |
| `E_TIME_LOCATOR_MISMATCH` | asserted PTS contradicts every cited original frame |
| `E_NO_SUPPORT_PATH` | neither evidence nor upstream claims |
| `E_DEPENDENCY_UNKNOWN` | cited upstream claim id does not exist |
| `E_DEPENDENCY_NOT_USABLE` | upstream claim is not a valid premise |
| `E_DEPENDENCY_CYCLE` | cycle in the support graph |
| `E_DUPLICATE_CLAIM` | exact duplicate of an active claim (returns `duplicate_of`) |
| `E_REVISE_ACTION_INVALID` / `E_REVISE_REASON_REQUIRED` | malformed revision |
| `E_CLAIM_UNKNOWN` | revise/dependencies target does not exist |
| `E_NARROW_WIDENS_SCOPE` | `narrow` attempted to widen scope |
| `W_CONFLICT_SAME_SCOPE` | same subject+predicate, overlapping time, different value (both stored, conflict surfaced) |
| `W_INTERVAL_FROM_DISCRETE_SAMPLES` | interval claim cites several discrete samples (structural hint only) |

## 10. What the contract does not do

* It does not decide whether a claim is atomic; that is reviewed offline per claim.
* It does not decide whether a claim is true, well supported or correctly scoped beyond
  the structural checks above.
* It does not fill in, generate or infer any visual content.
* It does not resolve conflicts; it stores both claims and surfaces the conflict.
* It does not replace the product's own observation ledger or evaluation.
