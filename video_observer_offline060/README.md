# Video observer

A DeepSeek Harness bundle for offline observation of a local video. A session may
switch videos. Each video has separate source evidence and task history.

## What it does

One video is indexed once into a keyframe catalogue. The Agent then queries
candidate frames as metadata, reads the real original frames at native
resolution, and re-decodes the source video for intervals the index covers too
sparsely. A cited original can be traced to the source SHA-256, PTS, image SHA-256
and tool receipt. Semantic support for a claim can be checked from those images.

## Tools

| Tool | Purpose | Returns images |
|---|---|---|
| `video_open` | Index a local video (cached by content hash) and bind it to the session. | no |
| `observation_goal` | Record the observation purpose, or read the session ledger. | no |
| `catalog_search` | Query frame identifiers, source times and nomination dimensions. | no |
| `wave_query` | Query navigation cues: rises, falls, plateaus, structure changes, unobserved gaps. | no |
| `observation_coverage` | Report scanned vs nominated vs actually watched, from delivery receipts. | no |
| `delivery_request` | Deliver a catalogued frame or any valid original PTS at native resolution. | yes |
| `source_resample` | Re-decode a chosen interval at a chosen density or sample count, using a cursor for further transport pages. | yes |
| `evidence_list` | List original evidence already delivered in this session and source. | no |
| `evidence_search` / `evidence_graph` / `change_search` | Retrieve nominations by root/region/relation, traverse actual 2D evidence edges, find candidate time brackets. | no |
| `visual_compare` | Run optional independent SIFT, color, quality, phase, local residual and photometry checks for two exact PTS. | no |
| `semantic_search` | Search catalogue regions with local CLIP when assets are configured. | no |
| `frame_ocr` / `video_text_search` | Check OCR at an exact PTS and query timed embedded subtitles or optional local ASR. | no |
| `observation_record` / `claim_verify` | Append a finding or revision and validate cited images by fresh original-video decode. | no |
| `evidence_crop` | Produce a labelled crop/zoom derived from a previously delivered original. | derived only |
| `requirement_query` / `requirement_expand` | *(IC-01, optional)* Query structured PrediLoom observation requirements across attributes & dynamic evidence weights (`progressive` or `full`). | no |
| `evidence_views` | *(IC-01)* Read-only multi-view projection (`by_time`, `by_dimension`, `by_interval`, `by_space`, `common_root`, `by_endpoint`, `combined`). | no |
| `context_resample` | *(IC-01)* Sparse/cross-dimension resampling anchored to an observation context A while keeping fallback state. | no |
| `amr_scope` | *(IC-01)* Local temporal/spatial/nested AMR refinement with explicit DACF (`experimental`) advisory. | no |

The first image of a session requires a recorded purpose; both image tools
refuse until `observation_goal` has been set. When loaded via `./ic01` (`ic01_plugin.js`) or `mcp_stdio.js`, `ic01: true` and `frameLimit: 0` are active by default, `PrediLoom` requirement forms remain completely optional, and `disclosureMode: "dynamic"` falls back cleanly to static 37-tool registration whenever `ScopedLayers` is unavailable.

Install from this directory (or an `npm pack` `.tgz` bundle) with **Plugins** > **Add plugin**, or through `plugin_manager` `install_bundle`. Ensure `evidenweft_runtime` and `prediloom` are installed in the Python environment or reachable via `EVIDENWEFT_PATH` / `PREDILOOM_PATH` (or sibling checkouts). See `docs/DETAIL.md` and `../docs/ic01/AGENT_USER_GUIDE.md` for full behaviour and install/uninstall steps.

## Requirements

- `ffmpeg` and `ffprobe` on `PATH`, or an explicit `ffmpegPath` setting.
- A Python interpreter with `numpy`, `opencv-python-headless` and `Pillow`.
  Point `pythonPath` at it, or leave it empty to auto-detect.
- An image-capable model route; the tools refuse to send frames otherwise.
- Configure `semanticAssets` with a directory containing `assets/text.onnx`,
  `assets/vision.onnx` and `assets/tokenizer.json`. Use `semanticPythonPaths` if
  ONNX Runtime is installed outside the interpreter. For ASR configure
  `whisperModel` with a local whisper.cpp model and an FFmpeg build that has the
  `whisper` filter. OCR uses `tesseractPath`, Tesseract on `PATH`, or Windows OCR.

## Provenance

`vendor/P2_24/` carries the frozen P2-24 research source (IF-30) unchanged, which
supplies the D1–D6 nomination, merge and catalogue logic. `python/index_video.py`
feeds an arbitrary video through that chain instead of the historical frozen
batches, and `python/navigation.py` ports the frozen p223 timeline contract into
discrete navigation cues over that catalogue.

`integration: false` disables the extension group. Any extension can also be
turned off with its own setting. See [configuration and evidence contract](docs/INTEGRATION.md).
# Offline update 0.6.0

The offline workflow now connects figure measurements, candidate views, states, original and crop receipts, and observation revisions in `evidence_routes`. See [V060](docs/V060.md) for examples, evidence boundaries and migration. The existing file-simulated live module carries over from 0.5.0.

