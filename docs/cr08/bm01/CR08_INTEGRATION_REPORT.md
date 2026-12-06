# VisuReach-BM01 · CR-08 Integration Report

- **Integration Date**: 2026-12-06
- **Policy Compliance**: Zero paid model calls (`paid_model_requests = 0`); zero changes to frozen baseline repos/runs (`D:\codex\ic01r`, `D:\vbm01\runs\*`, `bm01/post-r1-opt` at `20e586f`), competitive plugins (`P1` `dsh-video-storyboard@0.8.3` at `7fa3d7b`, `P2` `watch-skill@1.4.3` at `f1317c8`), or `PrediLoom` math (`9e21208`); no merges into `main` or published Releases.

---

## 1. Upstream Deliverables Fetched & Verified

| Component | Upstream / Base Reference | Installed / Cloned Artifact | Role in Integration |
|---|---|---|---|
| **VisuReach CR-08 Report Ref** | `AporiFell/dsh-visureach@9a071daa878fca47536386e7f2506e80640acf52` | [D:\vbm01\cr08_src\dsh-visureach](file:///D:/vbm01/cr08_src/dsh-visureach) | Demand-driven architecture, docs, holdout parity & request-sequence scripts |
| **VisuReach CR-08 Cloud Pack Ref** | `1764586d1398dddbec3b35c68b266f86f78d8c1d` | Merged in ancestor history of `9a071da` (`74d3d33`..`9a071da`) | Packed host check (`check_host.mjs`), additional views (`check_additional_views.mjs`) |
| **EvidenWeft CR-08 Runtime** | `AporiFell/EvidenWeft@f58ffda28e6cf5aa61fd448e34b7538cb47837fd` | [D:\vbm01\cr08_src\EvidenWeft](file:///D:/vbm01/cr08_src/EvidenWeft) | Demand execution engine (`evidenweft_runtime/demand.py`), scope caching & shared roots |
| **PrediLoom (Frozen)** | `AporiFell/PrediLoom@9e212088c930bce2e02d24ef74dbc337ab0a0726` | Wheel installed in [D:\vbm01\cr08-venv](file:///D:/vbm01/cr08-venv) (`prediloom-0.4.0rc1`) | Theory & measurement weights (`requirement_query` / `requirement_expand`) |
| **Local Post-R1 Engineering Base** | `bm01/post-r1-opt@20e586f966971be111dcbfc87927fb1f09643d6f` | [D:\vbm01\opt_src\dsh-visureach](file:///D:/vbm01/opt_src/dsh-visureach) | Contract fixes, Windows OCR BCP-47 mapping, PrediLoom↔dynamic bridge |
| **Round 1 Frozen Baseline** | `c5e5ea8b6b999581538efa67d34dee9ebff805c0` + `f00a4b3` | [D:\codex\ic01r](file:///D:/codex/ic01r) & [D:\vbm01\runs](file:///D:/vbm01/runs) | Unmodified reference for Arm A and 20 frozen Round 1 runs |

---

## 2. Integrated Branch & Preserved Fixes (`bm01/cr08-integrated`)

Because upstream CR-08 branched from `c5e5ea8` without local commit `20e586f`, all post-R1 fixes were carefully integrated onto `9a071da` in an isolated branch `bm01/cr08-integrated` (never overwriting `bm01/post-r1-opt` or `c5e5ea8`):

| Commit | Change Summary | Files Touched | Status |
|---|---|---|---|
| `4d2577a` | Merged 6 non-overlapping BM01 files + disjoint hunks in `integration.js` and `ic01_tools.js` | `amr_runtime.js`, `ic01_plugin.js`, `capability_catalog.js`, `capability_catalog.json`, `python/evidence.py`, `python/ocr_windows.ps1`, `integration.js`, `ic01_tools.js` | Verified in DSH & offline suites |
| `bfeb5dc` | **New Windows DSH Host Fix**: prevented `@deepseek-ai/dsh` `isLosslessJson` rejection when `evidence_routes` omits `compare_to_pts` or `data.candidate_id` | [navigation_links.js](file:///D:/vbm01/cr08_src/dsh-visureach/video_observer_offline060/navigation_links.js) (`nomination_comparison` and `candidate_ids` emitted conditionally) | Verified across all 5 Windows DSH host modes |
| `c9268d3` | **New Windows Node v24 Fix**: attached `error` listeners to `child.stdout`/`child.stderr` in `run()` so transient pipe tear-down (`ENOTCONN`) cannot crash Node | [index.js](file:///D:/vbm01/cr08_src/dsh-visureach/video_observer_offline060/index.js) | Verified across post-fix replay & host suites |
| `4257d80` | **New Windows Demand Native Cache & `MAX_PATH` Fix**: preserved `native_cache_dir` when `resolveDemand` substitutes `requests/<hash>/catalog.json` and passed short `HERE` as `cwd` to `ffmpeg` `spawn` (fixing >260-char Windows `CreateProcessW` `ENOENT` in `appearance_search` / `change_recheck`) | [demand.js](file:///D:/vbm01/cr08_src/dsh-visureach/video_observer_offline060/demand.js), [index.js](file:///D:/vbm01/cr08_src/dsh-visureach/video_observer_offline060/index.js) | Verified in `T08__B/C` replay & post-fix DSH suite |

### Preserved BM01 Fixes Inside `4d2577a`
1. **`video_text_search` lossless JSON (`integration.js`)**: omits `unfiltered_items` when `undefined` on videos without audio/subtitle tracks.
2. **`evidence_crop` native bounds & no silent clamping (`integration.js` + `python/evidence.py`)**: validates `native_xywh` against `b.manifest.probe?.width ?? b.manifest.width` × height (working properly on CR-08's source-bound `manifest.json`), returning exact `1280x720` recovery guidance and structured failure on OOB rather than Python exit-1 traceback.
3. **`observation_record` strict reference typing (`integration.js`)**: rejects mismatched evidence citations (`ev-*` vs `derived-*` vs `vo-*`) with per-ID `allows=[...]` diagnostic messages without relaxing evidence types.
4. **Windows OCR language code mapping (`python/evidence.py` + `python/ocr_windows.ps1`)**: maps `eng -> en-US`, `chi_sim -> zh-Hans-CN`, etc., and returns `installed_languages` on unsupported tags.
5. **AMR source PTS boundary diagnostics (`amr_runtime.js`)**: returns exact `[first_pts, last_pts]` frame count hints and `(lo < pts < hi)` interior constraints for `amr_scope` and `amr_refine`.
6. **PrediLoom ↔ Dynamic Capability Tree Bridge (`ic01_plugin.js`, `capability_catalog.js/json`, `ic01_tools.js`)**: preserves `TOOL_CAPABILITY`, `PL_OPTION_CAPABILITIES`, `requirement_query` activation descriptions alongside CR-08's `prepare`, `measure_weights`, `weight_catalogue_ready`, and `source(exec, prepared)`.
7. **Revised Pilot Round 1 Statistics & ReceiptJournal (`summarize_results.py`, `EXECUTION_AND_COST.md`)**: untouched (`15,366,618` exact tokens, `CNY 8.6767` proxy cost).

---

## 3. Windows Runtime Compatibility Fix Found & Fixed in `EvidenWeft` (`bm01/cr08-win-fix@3661b42`)

During Windows installation of CR-08 `EvidenWeft@f58ffda`, `unittest discover` initially raised `OSError: [Errno 9] Bad file descriptor` inside `evidenweft_runtime/demand.py:25` (`os.fsync(handle.fileno())` on a staged file opened with mode `"rb"`). On Linux `fsync` on read-only file descriptors succeeds on most filesystems; on Windows NTFS/Win32 CRT `_commit()` requires write access.
- **Fix (`3661b42377c85ae2eda134d25758ced35620fd3c`)**: clean single-file commit opening `pending.open("r+b")` before `os.fsync(handle.fileno())` in `evidenweft_runtime/demand.py:25`, rebuilt wheel ([evidenweft_runtime-0.7.0rc1-py3-none-any.whl](file:///D:/vbm01/cr08-wheels/evidenweft_runtime-0.7.0rc1-py3-none-any.whl), SHA-256 `b2a94de14187ae7db05ab4a5fd2bf60fa46ae9c62c45601c64bdcb160408d60d`), and verified all 6 `EvidenWeft` `unittest` cases pass on Windows.

---

## 4. Packaging & Isolated Windows Environment

- **Node Package**: packed `@local/dsh-video-observer@0.7.0-rc.1` (`207` files, `474.7 kB` tarball including `demand.js`, SHA-256 `edd5579a3b46332112eb907a1a3c438454762e45dcbb06708de50f7923434598`) to [D:\vbm01\pack\cr08\local-dsh-video-observer-0.7.0-rc.1.tgz](file:///D:\vbm01\pack\cr08\local-dsh-video-observer-0.7.0-rc.1.tgz) and installed to [D:\vbm01\install\visureach-cr08](file:///D:/vbm01/install/visureach-cr08).
- **Python Environment**: isolated venv [D:\vbm01\cr08-venv](file:///D:/vbm01/cr08-venv) (`Python 3.14.5`, `numpy==2.5.5`, `opencv-python-headless==5.0.0.93`, `pillow==13.0.0`, frozen `prediloom-0.4.0rc1`, and `evidenweft-runtime-0.7.0rc1`).
