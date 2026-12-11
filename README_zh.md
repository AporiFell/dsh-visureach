# VisuReach

<img align="right" src="assets/brand/logo.svg" width="104" alt="VisuReach 标识" />

**让 AI Agent 自主决定看什么、接下来去哪里看，以及何时回查视觉证据。**

[![稳定版 v0.6.0](https://img.shields.io/badge/stable-v0.6.0-2b7a4b)](https://github.com/AporiFell/dsh-visureach/releases/tag/v0.6.0)
[![许可证](https://img.shields.io/badge/license-Apache%202.0-blue)](LICENSE)
[![MCP](https://img.shields.io/badge/interface-MCP-5865F2)](#独立-mcp)

[English](README.md) · [快速开始](#快速开始) · [基准评测](#基准评测) · [架构与目录](#架构与目录) · [版本发布](https://github.com/AporiFell/dsh-visureach/releases)

VisuReach 是面向 AI Agent 的离线视频观察工具，提供 DeepSeek Harness（DSH）插件与独立 MCP 服务。不同于向模型直接提交固定采样的图像序列，它允许 Agent 检索证据目录、读取原始帧、比较局部细节，并回查存在疑问的时间区间。

## 工作原理

```mermaid
flowchart LR
    V[本地视频] --> I[证据目录]
    I --> A[Agent 选择区域或时间区间]
    A --> F[回源读取原图或重采样]
    F --> E[比较并记录证据]
    E --> Q{是否需要更多证据?}
    Q -->|是| A
    Q -->|否| R[有证据支持的观察结论]
```

这是概念流程图，并非实际界面截图或录制的演示。

- **先检索再观察：** 建立证据目录，保留 D1–D6 独立提名、图 1／图 2、时序线索和未观察区间。
- **按需回源：** 通过真实源 PTS 读取原尺寸帧，比较裁切区域，或针对片段请求重采样。
- **证据可追溯：** 区分原图、派生图、测量和文字来源，保留裁切父链、对象候选、状态链和观察修订；几何结果与身份假设分别记录证据范围。
- **按需扩展：** 可选 OCR、ASR 和语义检索；独立研究配置提供 AMR 自适应局部细化。

## 基准评测

**BM02 Preview 02** 对 3 个完整观察产品进行评测，覆盖 7 项冻结任务、4 个视频来源和 63 次正式观察。

**对照产品与选择依据。** [dsh-video-storyboard](https://github.com/SAOS-3624/dsh-video-storyboard)（P1，v0.8.3）是采用镜头感知分镜压缩及局部放大的 DSH 原生插件；[watch-skill](https://github.com/oxbshw/watch-skill)（P2，v1.4.3）通过 MCP 提供持久化视频索引、证据检索与回查。两者均支持 Agent 自主选择工具和继续观察，技术路线互补，且延续 BM01 的冻结对照。P1 使用默认配置；P2 使用原生 MCP 引擎，在录像观察隔离规则下开放 39 个工具中的 16 个，并非完整 DeepWatch 工作区。[对照产品、选择依据与公平性边界](https://github.com/AporiFell/EvidenWeft-Archive/blob/main/BASELINES.md#中文)。

| 系统 | 平均受证据支持的事实覆盖率 | 语义 CZ | CZ 且无观测工具错误 | 代理费用（CNY） |
| --- | ---: | ---: | ---: | ---: |
| VisuReach CP04 | 100.0% | 21/21 | 19/21 | ¥8.5630 |
| [Storyboard](https://github.com/SAOS-3624/dsh-video-storyboard) | 98.8% | 20/21 | 13/21 | ¥8.4690 |
| [Watch-skill](https://github.com/oxbshw/watch-skill) | 82.1% | 11/21 | 11/21 | ¥5.8563 |

![BM02 产品帕累托前沿](https://raw.githubusercontent.com/AporiFell/EvidenWeft-Archive/e78cdabf09af45101ff4cc1f4b5b4337db8edf12/bm02/benchmark/pareto_product.svg)

每个产品各运行 21 次。CZ 指冻结事实完整覆盖、无计入的语义错误及未解决断言；无工具错误为独立附加条件。本基准评测的是完整研究系统，而非单独算法。CP04 **并非** v0.6.0 稳定版。当前仅有一段真实短视频，预览完成了计划中 63/117 次运行，不能据此宣称通用准确率或全面领先。

[完整基准报告、方法、局限性与复现](https://github.com/AporiFell/EvidenWeft-Archive/blob/e78cdabf09af45101ff4cc1f4b5b4337db8edf12/bm02/benchmark/BENCHMARK.md) · [机器可读诊断数据](https://github.com/AporiFell/EvidenWeft-Archive/blob/e78cdabf09af45101ff4cc1f4b5b4337db8edf12/bm02/benchmark/PARETO_DIAGNOSTICS.json)

**费用说明：** 以人民币代理费用为主要经济指标，所有场次按记录的各类 Token、统一冻结单价及汇率计算。[DeepSeek API 采用峰谷定价](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)，实际费用可能随计费时段、价格政策及账户路线而变化。因此该金额仅供相对成本比较参考，并非实际账单或现行报价。[补充 Token 分项及独立前沿](https://github.com/AporiFell/EvidenWeft-Archive/blob/main/TOKEN_USAGE.md)。

**耗时与复现边界：** 除工具耗时外的耗时（含模型等待与端到端总耗时）受网络波动及服务端、宿主等因素影响，仅供参考。工具耗时单独计量，但仍受负载和硬件影响。性能与帕累托前沿仅代表记录条件下的相对表现，不保证绝对指标或相对排序跨环境成立。不保证模型侧与硬件侧复现；算法和工具仅在已记录的受控范围内支持复跑验证。[完整复现与解读说明](https://github.com/AporiFell/EvidenWeft-Archive/blob/main/REPRODUCIBILITY.md#中文)。

## 快速开始

默认分支包含 **v0.6.0 稳定版**；CP04 和后续集成研究独立于下列安装路径。

准备 DSH 和图像输入能力的模型路线（或 MCP 客户端）。建议使用 Node.js 24（包含 `node:sqlite`）或已验证的 Electron 宿主、Python 3.12，以及同一发行包中的 FFmpeg 和 FFprobe。

~~~powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install numpy opencv-python-headless Pillow
ffmpeg -version
ffprobe -version
~~~

1. 从 [v0.6.0 Release](https://github.com/AporiFell/dsh-visureach/releases/tag/v0.6.0) 下载 `local-dsh-video-observer-0.6.0.tgz` 并解压到新目录。压缩包里的 `package/` 即插件根目录。
2. 在 DSH 的 **Plugins → Add plugin** 中选该目录，或用宿主的 `plugin_manager` 执行 `install_bundle`。手动配置时使用插件目录的 `index.js` 和 [Cordis 配置模板](video_observer_offline060/cordis.patch.yml)。
3. 若运行时没有自动找到依赖，在插件配置中填写 `pythonPath` 和 `ffmpegPath`，然后重新加载插件。

### 使用示例

可以告诉 Agent “打开这段视频，找出面板首次亮起的证据。对照发生前后原图，并给出可回查的引用”。工具的实际参数可按当前会话结果填写。

~~~javascript
video_open({path: "D:/videos/panel.mp4"})
observation_goal({goal: "核验面板亮起前后的状态变化"})
catalog_search({start: 0, end: 5})
~~~

`catalog_search` 的范围用秒。原图交付的 `pts` 要使用本次索引返回的真实整数 PTS。工具示例和证据解释见 [0.6.0 使用指南](video_observer_offline060/docs/V060.md)，也可通过 `observer_guide` 按需查看。

### 独立 MCP

需要在 DSH 之外使用时，stdio 入口可绑定一个或多个明确授权的本地视频目录。以下命令从源码仓库根运行，`config.json` 可按下一节填写。

~~~powershell
node video_observer_offline060/mcp_stdio.js config.json D:/videos
~~~

## 配置

| 项目 | 用途 |
|---|---|
| `pythonPath` · `ffmpegPath` | 可执行文件的绝对路径。配置 FFmpeg 时，FFprobe 应在同一目录。 |
| `cacheDir` | 索引与观察缓存目录。迁移或对照版本时可显式指定独立目录。 |
| `sampleFps` · `frameLimit` | 基础扫描默认 5 FPS，`frameLimit: 0` 表示基础扫描无配置帧数上限。原片回查有独立采样参数。 |
| `integration` | 设为 `false` 可关闭扩展工具组。 |
| `semanticAssets` · `semanticPythonPaths` | 可选语义模型资产目录和额外 Python 模块路径。 |
| `tesseractPath` · `whisperModel` | 可选 OCR 可执行文件及本地语音模型。ASR 还需要 FFmpeg 的 whisper 滤镜。 |

基本离线功能使用以上插件配置。可选能力的依赖、开关与完整数据契约见 [INTEGRATION.md](video_observer_offline060/docs/INTEGRATION.md)。

~~~json
{
  "pythonPath": "D:/visureach/.venv/Scripts/python.exe",
  "ffmpegPath": "D:/ffmpeg/bin/ffmpeg.exe",
  "cacheDir": "D:/visureach/cache",
  "sampleFps": 5
}
~~~

本地索引不意味着外部模型提供方不会接收图像；证据交付取决于所选择的模型路线。

## 架构与目录

| 仓库 | 职责 |
| --- | --- |
| **VisuReach** | 可安装插件、MCP 工具、观察会话和证据交付 |
| [EvidenWeft](https://github.com/AporiFell/EvidenWeft) | 视觉证据提名、目录构建及可回源比较 |
| [PrediLoom](https://github.com/AporiFell/PrediLoom) | 有限预算谓词查询与候选目标识别研究 |
| [EvidenWeft-Archive](https://github.com/AporiFell/EvidenWeft-Archive) | 冻结实验、评测协议、复现工具和历史结果 |

CP04 集成研究系统使用三个软件仓库的固定版本；稳定插件使用自身随附的运行时。详见[架构与证据契约](video_observer_offline060/docs/DETAIL.md)。

~~~mermaid
flowchart LR
    H["DSH / MCP 客户端"] --> T["Node.js 工具和会话"]
    V["本地视频"] --> P["Python / FFmpeg 索引和比较"]
    T --> P
    P --> C["候选目录、图和波形"]
    V --> O["真实 PTS 原图与裁切"]
    T --> O
    C --> R["证据查询与可修订台账"]
    O --> R
    R --> H
~~~

Node.js 负责工具接口、会话和证据收据，Python 与 FFmpeg 负责索引、回源和局部测量。原图、派生图、计算和文字各自保留来源，使用者可以按观察目的选择查看范围和精度。

| 路径 | 内容 |
|---|---|
| [video_observer_offline060/](video_observer_offline060/) | 稳定离线插件源码、配置模板和指南 |
| [python/](video_observer_offline060/python/) · [vendor/](video_observer_offline060/vendor/) | 视频索引、解码和随插件交付的算法 |

## 项目状态与开发

- 稳定版源码：[video_observer_offline060/](video_observer_offline060/)。
- 集成研究：参见 [BM02 版本锁](https://github.com/AporiFell/EvidenWeft-Archive/blob/e78cdabf09af45101ff4cc1f4b5b4337db8edf12/bm02/benchmark/BENCHMARK.md) 与 [集成发布状态](RELEASE_READINESS.md)，研究快照不等同于正式发布。
- 当前重点：工程可靠性、高效证据获取及可复现的跨模型评测。
- 历史实验与失败：[归档索引](https://github.com/AporiFell/EvidenWeft-Archive/blob/main/INDEX.md)。

请通过 [Issues](https://github.com/AporiFell/dsh-visureach/issues) 报告安装或可复现的证据问题，注明版本、宿主、平台和脱敏复现步骤，不要公开私有视频帧或凭据。

## 测试、引用与参考

安装、原图交付、历史回归及研究复跑的检查方法见 [Archive 测试与复现](https://github.com/AporiFell/EvidenWeft-Archive/blob/main/WORKFLOW.md)。引用插件时注明所用 [Release](https://github.com/AporiFell/dsh-visureach/releases) 及其证据归档，源码采用 [Apache 2.0](LICENSE)。

[架构和证据契约](video_observer_offline060/docs/DETAIL.md) · [算法仓库](https://github.com/AporiFell/EvidenWeft) · [实验档案](https://github.com/AporiFell/EvidenWeft-Archive)

[VisuReach](https://github.com/AporiFell/dsh-visureach) · [EvidenWeft](https://github.com/AporiFell/EvidenWeft) · [PrediLoom](https://github.com/AporiFell/PrediLoom) · [实验归档](https://github.com/AporiFell/EvidenWeft-Archive)

[集成发布状态](RELEASE_READINESS.md) · [品牌素材](assets/brand/)
