# VisuReach

<img align="right" src="assets/brand/logo.svg" width="104" alt="VisuReach logo" />

**Let AI agents decide what to look at, where to look next, and when to revisit visual evidence.**

[![Stable v0.6.0](https://img.shields.io/badge/stable-v0.6.0-2b7a4b)](https://github.com/AporiFell/dsh-visureach/releases/tag/v0.6.0)
[![License](https://img.shields.io/badge/license-Apache%202.0-blue)](LICENSE)
[![MCP](https://img.shields.io/badge/interface-MCP-5865F2)](#standalone-mcp)

[中文](README_zh.md) · [Quick start](#quick-start) · [Benchmark](#benchmark) · [Architecture](#architecture) · [Releases](https://github.com/AporiFell/dsh-visureach/releases)

VisuReach is an offline video observation toolkit for AI agents, available as a DeepSeek Harness (DSH) plugin and a standalone MCP server. Instead of treating a video as a fixed stack of sampled images, it lets agents navigate a searchable evidence catalog, retrieve original frames, compare local details and revisit uncertain intervals.

## How it works

```mermaid
flowchart LR
    V[Local video] --> I[Evidence catalog]
    I --> A[Agent selects a region or time range]
    A --> F[Retrieve original frames or resample]
    F --> E[Compare and record evidence]
    E --> Q{More evidence needed?}
    Q -->|Yes| A
    Q -->|No| R[Grounded observation]
```

This is a conceptual workflow, not a screenshot or recorded demonstration.

- **Search before inspecting:** navigate candidate frames, temporal cues and unobserved intervals instead of opening every frame.
- **Revisit the source:** retrieve native-resolution frames by source PTS, compare crops and request local resampling.
- **Trace evidence:** keep original images, derived images, measurements and text sources distinct; retain uncertainty and revise observations.
- **Extend when needed:** optional OCR, ASR and semantic retrieval; adaptive refinement is available in separate research configurations.

## Benchmark

**BM02 Preview 02** evaluates three complete observation products on seven frozen tasks, with four video sources and 63 formal observations.

**Comparison baselines.** [dsh-video-storyboard](https://github.com/SAOS-3624/dsh-video-storyboard) (P1, v0.8.3) is a native DSH plugin for scene-aware storyboard compression and targeted zoom; [watch-skill](https://github.com/oxbshw/watch-skill) (P2, v1.4.3) provides persistent video indexing, evidence retrieval and reinspection via MCP. Both support autonomous tool selection and follow-up observation, offer complementary approaches, and continue the frozen BM01 comparisons. P1 uses its default configuration; P2 uses the native MCP engine with 16 of 39 tools exposed under the recorded-video-only isolation policy, not the complete DeepWatch workspace. [Comparison products, selection rationale and fairness boundaries](https://github.com/AporiFell/EvidenWeft-Archive/blob/main/BASELINES.md).

| System | Mean supported fact coverage | Semantic CZ | CZ + zero observed tool errors | Proxy cost (CNY) |
| --- | ---: | ---: | ---: | ---: |
| VisuReach CP04 | 100.0% | 21/21 | 19/21 | ¥8.5630 |
| [Storyboard](https://github.com/SAOS-3624/dsh-video-storyboard) | 98.8% | 20/21 | 13/21 | ¥8.4690 |
| [Watch-skill](https://github.com/oxbshw/watch-skill) | 82.1% | 11/21 | 11/21 | ¥5.8563 |

![BM02 product Pareto frontiers](https://raw.githubusercontent.com/AporiFell/EvidenWeft-Archive/e78cdabf09af45101ff4cc1f4b5b4337db8edf12/bm02/benchmark/pareto_product.svg)

Each product has 21 runs. CZ is the full recorded fact-coverage condition without counted semantic errors or unresolved claims; the extra tool-error filter is separate. The benchmark compares complete research systems, not standalone algorithms. CP04 is **not** the v0.6.0 stable release. Only one source is short real footage; the preview covers 63 of 117 planned runs. No general accuracy or overall superiority claim is made.

[Full benchmark, methodology, limitations and reproduction](https://github.com/AporiFell/EvidenWeft-Archive/blob/e78cdabf09af45101ff4cc1f4b5b4337db8edf12/bm02/benchmark/BENCHMARK.md) · [Machine-readable diagnostics](https://github.com/AporiFell/EvidenWeft-Archive/blob/e78cdabf09af45101ff4cc1f4b5b4337db8edf12/bm02/benchmark/PARETO_DIAGNOSTICS.json)

**Cost interpretation:** The primary economic metric is estimated proxy cost (CNY), calculated from recorded token classes using the same frozen unit prices and exchange rate for all runs. [DeepSeek uses peak/off-peak API pricing](https://api-docs.deepseek.com/quick_start/pricing/); actual charges may vary by billing period, pricing policy and account route. These amounts are relative reference values only, not verified bills or current price quotes. [Supplementary token breakdown and token-based fronts](https://github.com/AporiFell/EvidenWeft-Archive/blob/main/TOKEN_USAGE.md).

**Timing and reproducibility:** Non-tool elapsed times (including model wait and total wall time) are reference-only due to network fluctuations and other provider/host effects. Tool time is measured separately but depends on workload and hardware. Performance and Pareto fronts describe relative results under the recorded conditions; neither absolute values nor relative ordering are guaranteed to transfer. Model-side and hardware-side reproducibility are not guaranteed; algorithm/tool replay is supported only within documented controlled cases. [Full reproducibility policy](https://github.com/AporiFell/EvidenWeft-Archive/blob/main/REPRODUCIBILITY.md).

<a id="快速开始"></a>

## Quick start

The default branch contains the stable **v0.6.0** plugin. CP04 and later integrated research remain separate from this installation path.

**Prerequisites:** DSH with an image-capable model route (or an MCP client), Node.js 24 with `node:sqlite` or a verified Electron host, Python 3.12, and matching FFmpeg/FFprobe binaries.

Windows PowerShell:

```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install numpy opencv-python-headless Pillow
ffmpeg -version
ffprobe -version
```

1. Download `local-dsh-video-observer-0.6.0.tgz` from [v0.6.0 Releases](https://github.com/AporiFell/dsh-visureach/releases/tag/v0.6.0). Extract it; the `package/` directory is the plugin root.
2. In DSH, select **Plugins → Add plugin**, or use the host's `plugin_manager` with `install_bundle`. For manual configuration, see the [Cordis template](video_observer_offline060/cordis.patch.yml).
3. If needed, set `pythonPath` and `ffmpegPath` in the plugin configuration, then reload it.

Try asking your agent:

> Open this video and locate the first time the panel lights up. Inspect the original frames before and after the change, and provide references I can revisit.

Illustrative tool sequence (use arguments returned by the active session):

```javascript
video_open({path: "D:/videos/panel.mp4"})
observation_goal({goal: "Verify the panel state before and after it lights up"})
catalog_search({start: 0, end: 5})
```

Time ranges are in seconds. Native frame retrieval uses the exact integer PTS returned by the index. See the [v0.6.0 guide](video_observer_offline060/docs/V060.md) or `observer_guide`.

### Standalone MCP

From the source repository root, with an explicitly authorized local video directory and configuration file:

```powershell
node video_observer_offline060/mcp_stdio.js config.json D:/videos
```

Example configuration:

```json
{
  "pythonPath": "D:/visureach/.venv/Scripts/python.exe",
  "ffmpegPath": "D:/ffmpeg/bin/ffmpeg.exe",
  "cacheDir": "D:/visureach/cache",
  "sampleFps": 5
}
```

See the [integration and configuration guide](video_observer_offline060/docs/INTEGRATION.md) and [Chinese documentation](README_zh.md) for optional assets, OCR/ASR, caching and tool controls. Local indexing does not imply that an external model provider receives no images: evidence delivery depends on the chosen model route.

## Architecture

| Repository | Responsibility |
| --- | --- |
| **VisuReach** | Installable plugin, MCP tools, observation session and evidence delivery |
| [EvidenWeft](https://github.com/AporiFell/EvidenWeft) | Video evidence nomination, catalog construction and source-grounded comparison |
| [PrediLoom](https://github.com/AporiFell/PrediLoom) | Finite-budget predicate querying and candidate identification research |
| [EvidenWeft-Archive](https://github.com/AporiFell/EvidenWeft-Archive) | Frozen experiments, evaluation protocols, reproducibility tooling and historical results |

The CP04 research system integrates the three software repositories at pinned versions; the stable plugin has its own vendored runtime. See the [architecture and evidence contracts](video_observer_offline060/docs/DETAIL.md).

## Project status and development

- Stable installable source: [video_observer_offline060/](video_observer_offline060/).
- Integrated research: refer to the version locks in the [BM02 report](https://github.com/AporiFell/EvidenWeft-Archive/blob/e78cdabf09af45101ff4cc1f4b5b4337db8edf12/bm02/benchmark/BENCHMARK.md); research snapshots are not release endorsements.
- Current priorities: engineering reliability, efficient evidence acquisition and clear, reproducible cross-model evaluation.
- Historical experiments and failures: [Archive index](https://github.com/AporiFell/EvidenWeft-Archive/blob/main/INDEX.md).

Report installation problems or reproducible evidence failures in [Issues](https://github.com/AporiFell/dsh-visureach/issues), including the version, host, platform and sanitized reproduction steps. Do not publish private video frames or credentials.

## License and citation

[Apache License 2.0](LICENSE). When citing results, identify the exact product version and frozen benchmark report, not merely the default branch.

[VisuReach](https://github.com/AporiFell/dsh-visureach) · [EvidenWeft](https://github.com/AporiFell/EvidenWeft) · [PrediLoom](https://github.com/AporiFell/PrediLoom) · [Research archive](https://github.com/AporiFell/EvidenWeft-Archive)

[Integrated release status](RELEASE_READINESS.md) · [Brand assets](assets/brand/)
