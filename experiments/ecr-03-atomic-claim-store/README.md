# ECR-03 experimental atomic claim store (research branch only)

This directory is an experimental integration living on the branch
`research/ecr-03-atomic-claim-store`. It is **not** wired into the product's default profile and it does not
modify any visual measurement, sampling, indexing or evidence-delivery algorithm.

* `claimstore/claim_store.mjs` — deterministic store (no model calls, no embeddings, no similarity search)
* `claimstore/evidence_registry.mjs` — read-only adapter over the product's own delivery journal
* `claimstore/claim_tools.mjs` — a separate Cordis plugin row exposing four claim tools
* `tools/ecr03_profile.py` — composes the overlay: the unchanged VisReach row plus, for condition B only, the
  claim-store row
* `tools/ecr03_preflight_probe.mjs` — zero-paid host-integration probe
* `tests/ecr03_store_tests.mjs` — 25 independent module tests

Mounting: add the claim-store plugin as one extra row in a profile overlay. The product row is produced by the
frozen profile composer and stays byte-identical between conditions.

Local absolute paths and session identifiers in these scripts were replaced with placeholders for publication;
the scripts therefore expect the study harness layout and are not runnable verbatim from this branch. The
deterministic store and tool modules themselves are complete and side-effect free.

The study archive (results, claim ledger, evaluation) lives in `AporiFell/EvidenWeft-Archive` under
`bm02/research/ecr-03/`.
