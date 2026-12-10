# Integrated release readiness

**Public stable:** [v0.6.0](https://github.com/AporiFell/dsh-visureach/releases/tag/v0.6.0). **Benchmarked integrated candidate:** CP04, VisuReach 0.7.0-rc.3. This document is not a release or a claim that newer engineering branches are stable.

| Component | Version | Frozen source | Acceptance package |
| --- | --- | --- | --- |
| VisuReach | 0.7.0-rc.3 | [6466eebe](https://github.com/AporiFell/dsh-visureach/tree/6466eebe6b618598b6e1a8c33a34f2d33ed62dbe) | Withheld; historical absolute paths |
| EvidenWeft | 0.7.0rc3 | [323df669](https://github.com/AporiFell/EvidenWeft/tree/323df669bb806984e18c25b3a75756504d646491) | Withheld; historical absolute paths |
| PrediLoom | 0.4.0rc1 | [9e212088](https://github.com/AporiFell/PrediLoom/tree/9e212088c930bce2e02d24ef74dbc337ab0a0726) | Passed public checks per archive |

[Version and package hash lock](https://github.com/AporiFell/EvidenWeft-Archive/blob/e7735762fd1abdf306a3c689bf4430e86d3575ee/bm01/research/isi-integration/ISI_RELEASE_CANDIDATE_LOCK.json) · [Windows SDK acceptance](https://github.com/AporiFell/EvidenWeft-Archive/blob/e7735762fd1abdf306a3c689bf4430e86d3575ee/bm01/research/isi-integration/ISI_HOST_ACCEPTANCE_REPORT.md) · [Package provenance and restrictions](https://github.com/AporiFell/EvidenWeft-Archive/blob/e7735762fd1abdf306a3c689bf4430e86d3575ee/bm01/research/isi-integration/artifacts/README.md) · [Integrated limitations](https://github.com/AporiFell/EvidenWeft-Archive/blob/e7735762fd1abdf306a3c689bf4430e86d3575ee/bm01/research/isi-integration/ISI_INTEGRATION_REPORT.md) · [BM02](https://github.com/AporiFell/EvidenWeft-Archive/blob/main/BENCHMARK.md)

## Recorded acceptance (CP04 only)

Windows DSH SDK 9/9 scenarios; static MCP/fallback 42 tools; EvidenWeft 9/9 deterministic regressions and 2/2 feature cache checks; PrediLoom 39/39; independent Node E2E passed. Acceptance intercepted the model provider and made zero paid model calls. BM02 recorded 21 formal CP04 observations. These records do not certify a newly rebuilt package or newer research branches.

## Public release gates

- [x] Locate frozen cross-repository commits and package hash lock.
- [x] Locate real host acceptance records.
- [ ] Coordinate the approved release target with ongoing research; do not silently promote an optimization branch.
- [ ] Audit package inputs for private paths, secrets, metadata and licenses; build fresh sanitized packages from clean sources. Never distribute the withheld originals or reuse their hash claims.
- [ ] Install and retest the exact new artifacts in supported isolated environments, including host/MCP, evidence delivery, regression, uninstall and reinstall. Do not call paid models without budget approval.
- [ ] Resolve or explicitly scope known limitations, including undetectable equal-length PAK corruption.
- [ ] Prepare version-consistent release notes, compatibility instructions, source and package hashes; review main integration preserving unrelated work.
- [ ] Create draft release, upload artifacts, verify downloads and hashes, then publish with the appropriate stable or prerelease status.

No new package was rebuilt or released in this documentation pass.
