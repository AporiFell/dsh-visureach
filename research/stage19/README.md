# Stage 19 native observation

Stage 19 consumes the unchanged frozen Stage 18 study profile. The launcher works from the local BWI-01 workspace. The frozen plugin head is b049a43312c9ee799ba8263cfb1cd8ba1767e9db, the frozen EvidenWeft head is 6966b1980f04a566a1e9aa407c7de8a61a8b273a, and the executed bundle recipe is cc08873b7108f37a46fb9a107ce6d7932553a358. It provisionally compares the address-only profile with the full architecture including optional AMR. B, C and separation of individual factors require further data.

```powershell
# Run in the local BWI-01 workspace. All output directories must be new.
python -B -X utf8 bwi01/git/dsh-visureach/research/stage19/run_native.py preflight --out <new-native-output>
# Run only after the separate native preflight finishes with the verified route.
python -B -X utf8 bwi01/git/dsh-visureach/research/stage19/run_native.py observe --out <same-native-output>
node bwi01/git/dsh-visureach/research/stage19/check_profiles.mjs <stage18-root> <native-output/lock.json> <new-engineering-directory> <python>
```

The preflight uses an independent session with a generic capability task and no initial image. The two tasks are scheduled with one independent A/D pair each, using a fixed random seed. The same sources, image dimensions, legal source addresses and candidate directory are pinned in both modes. AMR is available in the full mode with a neutral source-clock root. There are no seeded investigation timestamps or platform image quotas. The four complete navigation sessions are the initial experiment scale, with no automatic retries.

The actual DSH route returned ACCOUNT_QUOTA HTTP 402 during the preflight. The coordinator stopped without starting any A/D observation session. No provider token usage, billing or model attachment receipt was reported. Engineering checks still exercised the four source/profile combinations and returned identical off-catalogue native attachments per source. All provider traces, original video and detailed evaluation stay local.

## Quota recovery study

An independent capability session and the four originally scheduled observation sessions subsequently completed over the frozen native route. The earlier quota refusal is a separate retained run. Host checks confirmed shared native-frame bytes for the two profiles. Full navigation did not establish an understanding gain in this minimal pilot. No changes were made to the runtime or registered tool implementation; this entry records the already executed study and the verification boundary.

The frozen runtime remains the stage18 plugin and EvidenWeft recipe above. The analysis and attachment lineage tools are maintained in EvidenWeft research/stage19. Native conversation records and images remain in the private local archive.
