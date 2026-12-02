# Stage 18 VisuReach offline development profile

Load `research/stage18/index.mjs` with an authorized source, `studyBundle: {directory,bindingSha}` from an EvidenWeft Stage 18 run, a private cache, and `navigationMode` A/B/C/D. The bundle digest is the SHA-256 of its binding.json. An unrelated video or a changed bundle fails closed. Original image caching stays separate from the index.

| Mode | Saved candidate evidence shown |
|---|---|
| A | Original PTS and addresses in the shared catalogue |
| B | Adds dimension guidance and stored nomination reasons |
| C | Adds local spatial supports and relations through Figures 1/2 and evidence_routes |
| D | Adds discrete evolution routes, queryable by source address and comparison root |

Every mode can request any legal original PTS or interval at native quality. A supplemental navigation setting does not change the catalogue itself. AMR may be enabled separately through `amrEnabled: true` with a signed-source `planPath`. Temporal and spatial refinement compute with actual pixels and return no automatic image attachments. AMR cache bindings include the plan and algorithm version.

```powershell
node research/stage18/check.mjs <candidate-case-directory> <new-check-directory> <python>
```

The check executes the tools and their renders on an actual source. It checks bundle rejection, identical original bytes, four navigation profiles, roots of local calculations, Figure 1/2 supplements and both AMR modes. Paid model sessions are outside this engineering check.
