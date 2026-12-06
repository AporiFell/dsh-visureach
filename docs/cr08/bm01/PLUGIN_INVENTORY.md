# VisuReach-BM01 插件与视觉工具清单 (PLUGIN_INVENTORY)

本清单严格依据本地实装代码、`package.json` / `pyproject.toml`、`recovery-lock.json` 与官方说明登记。

---

## 1. VisuReach (`@local/dsh-video-observer`) — 基线主系统（含条件 A / B / C）

- **仓库及精确版本**:
  - VisuReach: `https://github.com/AporiFell/dsh-visureach`，分支 `fix/ic01-observation-recovery`，Commit `c5e5ea8b6b999581538efa67d34dee9ebff805c0`（npm 包 `0.7.0-rc.1`，tarball `D:\codex\ic01r\pack\local-dsh-video-observer-0.7.0-rc.1.tgz`，SHA-256 `56db0b8a0ee03ca162ccd28e3e318ce1eaec3392ff163acfb95939e620365e2b`）。*(注：工作区 `d:\agy\dsh-visureach` 当前检出为 `9c8c993`；`D:\codex\ic01r\src` 与实装 tarball 对应 `c5e5ea8`。)*
  - EvidenWeft: `https://github.com/AporiFell/EvidenWeft`，Commit `f00a4b30e39160a1a323eaaa88dd73a52e2348af`（wheel `evidenweft_runtime-0.7.0rc1-py3-none-any.whl`，SHA-256 `b4588830d8856caa5259a02cb1fa0f1b4146835759243ff0c1b672c0de76894b`）。
  - PrediLoom: `https://github.com/AporiFell/PrediLoom`，Commit `9e212088c930bce2e02d24ef74dbc337ab0a0726`（wheel `prediloom-0.4.0rc1-py3-none-any.whl`，SHA-256 `4c94947e993976c902f5d042b2691cc2ff1fab55b47451f643fd401e37989c4c`）。
- **许可证**: 见各仓库 `LICENSE`（本地研究与审计复用冻结构建）。
- **安装方式及实际运行依赖**:
  - Node.js `v24.21.0` + DSH CLI `@deepseek-ai/dsh@0.2.0-rc.2` + Cordis 插件 `D:\codex\ic01r\install\node_modules\@local\dsh-video-observer\index.js`。
  - Python `3.14.5` 冻结虚拟环境 `D:\codex\p1-transition\ic01-agent-2026-12-04\frozen\venv\Scripts\python.exe`（`evidenweft-runtime 0.7.0rc1`, `prediloom 0.4.0rc1`, `numpy 2.5.5`, `opencv-python-headless 5.0.0.93`, `pillow 13.0.0`）。
  - FFmpeg / FFprobe `9.0.2-full_build`。
- **原生视觉工具**:
  - **条件 A（7 工具）**: `video_open`, `observation_goal`, `catalog_search`, `delivery_request`, `source_resample`, `evidence_list`, `evidence_reference`。
  - **条件 B（38 工具）**: A 的全部工具 + EvidenWeft 全源时钟、D1–D6 提名、`wave_query`、`visual_compare`、`evidence_crop`、`relation_figure2`、`change_triggers`/`change_recheck`、`appearance_search`、`evidence_search`/`evidence_graph`/`evidence_views`/`evidence_routes`、`context_resample`、`reference_sample`、`amr_query`/`amr_refine`/`amr_scope`、`observation_record`/`claim_verify`/`observation_dispute`/`observation_review`、`object_candidate`/`compare_object_views`/`state_chain`、`frame_ocr`/`video_text_search`/`semantic_search`/`external_source`/`observer_guide`/`observation_coverage`/`evidence_detail`。
  - **条件 C（40 工具）**: B 的全部 38 工具 + `requirement_query`, `requirement_expand`（PrediLoom PL-04）。
- **采样方式**:
  - IC-01 全源时钟模式（`fullSourceIndex: true`, `sampleFps: 5`, `all real source PTS`），对整条视频按真实原片 PTS 建立索引与 D1–D6 候选目录；元数据/搜索工具**零自动附图**。
- **视频回查能力**:
  - 支持任意整数原片 PTS 直接回取（`delivery_request({pts:[...]})`），以及任意 `[start, end]` 时间区间按 `fps` 或 `count` 重解码分页回查（`source_resample`），**不受初始目录是否提名限制**（`off-index` 帧同样可取）。
- **局部观察能力**:
  - 时间局部：`source_resample`, `change_recheck`, `amr_refine`（二分细化）。
  - 空间局部：`evidence_crop`（对已收原图按原生 `[x,y,w,h]` 与 `scale` 派生局部放大图）、`compare_object_views`、`amr_scope`/`amr_refine`（空间四分）。
- **自主工具调用能力**:
  - 完全由 Agent 根据 `observation_goal` 自主选路；`purposeGate: true` 强制在首次取图前先声明观察目标；`frameLimit: 0` 不设累计看图上限。
- **实际图像交付方式**:
  - `delivery_request` 与 `source_resample` 直接交付**原片分辨率无损 PNG**（经 DSH `ctx.attachments.saveImage` 落盘，返回 `type: "image"` ContentBlock 与 `evidence_id=ev-...`）。
  - `evidence_crop` 交付派生裁切 PNG（标注 `parent_evidence_id`）。
- **已知限制**:
  - `c5e5ea8` 修复前 `visual_compare` 在无局部区域时序列化 `first_region: undefined` 会被 DSH 拒绝（当前锁版本已修复）。
  - 历史 `video_text_search` 在无音轨/字幕视频上的返回格式需关注；`semantic_search` 需额外 ONNX 资产；静态注册 40 工具的 schema token 常驻开销较高。

---

## 2. 候选 1：`dsh-video-storyboard` (`SAOS-3624/dsh-video-storyboard`) — 条件 P1

- **仓库及精确版本**:
  - `https://github.com/SAOS-3624/dsh-video-storyboard`
  - Commit `7fa3d7be93bbadda1699b602486e55bb7a9414eb`（Release `0.8.3`）。
- **许可证**: Apache-2.0（自 v0.5.0 起从 MIT 变更为 Apache-2.0）。
- **安装方式及实际运行依赖**:
  - 官方安装方式：`dsh plugin --profile web add dsh-video-storyboard`（桌面版使用 `node scripts/install-dev.mjs`）。本次按 `npm pack` -> `npm install` 官方包形式装入隔离目录 `D:\vbm01\install\storyboard`。
  - 运行依赖：Node.js >= 20（零第三方 npm 运行时依赖，可选 peer `@deepseek-ai/dsh-tools`）、`ffmpeg` + `ffprobe`（已就绪 `9.0.2`）；可选 `yt-dlp`（仅网络链接需要）与本地/云端 ASR（无 ASR 仍可出图）。`node bin/doctor.mjs` 与 `node scripts/check-syntax.mjs`（88 files ok）均通过。
- **原生视觉工具（8 个）**:
  - `video_probe`：只读容器头元数据（零图片 token）。
  - `video_storyboard`：按镜头切点与画面变化积分抽帧，生成按切点密度分档的宫格拼图 + 带时间戳/台词文本清单（支持 `dryRun`、`strategy`、`tierMap`、`from`/`to`/`segment`）。
  - `video_zoom`：针对短时间窗或 `cellId` 重看（默认最多 1 张图、大格 `full` 档）。
  - `video_locate`：纯文本搜索台词/字幕定位时间码。
  - `video_subtitles`：硬字幕区域裁剪拼接成竖长条图。
  - `video_index` / `video_danmaku`：B 站专用旁路接口（不适用本地文件）。
  - `video_help`：按需打印参数与费用手册（零图片 token）。
- **采样方式**:
  - 镜头切点检测（`cutFloor` 默认 80）+ 长镜头内按画面变化积分补帧（`integral: true`, `integralSeconds: 6`），每格大小按局部切点密度分 8 档（1/1 到 1/8），DP 按行打包并裁剪空白，默认总画布像素 `budget = 360000`（约 `798×449`）且 `auto` 策略按约 4 分钟/张控制总张数。
- **视频回查能力**:
  - 支持通过 `video_storyboard({from, to, segment})` 分段重扫或 `video_zoom({from, to})` / `video_zoom({cellId})` 回查指定窗口；无“按精确整数 PTS 单独取单张未压缩原帧”接口。
- **局部观察能力**:
  - 时间局部：`video_zoom` 收窄 `[from, to]`、默认 `maxFrames: 9`、`strategy: 'full'`、`zoomHeight: 1080`；若想看单帧，可设 `maxFrames: 1` 拼成 1×1 格（仍受单张画布 `budget` 默认 360000 像素缩放限制，非原片 `1920×1080` 原始像素直出，除非显式传更高 `budget`）。
  - 空间局部：仅 `video_subtitles` 支持底部字幕条裁切；通用区域无独立任意 `[x,y,w,h]` 空间裁切工具。
- **自主工具调用能力**:
  - 原生注册于 DSH `ctx.tools`，模型可自主调用 `video_probe` -> `video_storyboard(dryRun)` -> `video_storyboard` -> `video_zoom` -> `video_locate` -> `video_help`。
- **实际图像交付方式**:
  - 将拼接后的宫格图编码为 **PNG**，通过 `ctx.attachments.saveImage` 提交 DSH 附件，在工具结果中以 `{ type: 'image', attachment }` 返回（附带格号水印 `burn: 'index'` 及文本清单）。长会话中在达到 300 张图时会自动触发 `image/offload` 省略早期图片。
- **已知限制**:
  - 以“镜头切点 + 积分变化”为核心设计：对于画面整体无切点且全局变化小、但极小区域出现短促瞬态变化（如 480ms 小徽章翻转）或大尺度背景运动掩盖微小前景变化的片段，初始采样可能不触发切点或落入小格（1/4–1/8），需依赖 Agent 主动调用 `video_zoom` 窄窗重读。
  - 无精确源 PTS 整数点位随机直取与任意 ROI 像素裁切；本地无音轨/无字幕视频上 `video_locate` 不可用。

---

## 3. 候选 2：`watch-skill` (`oxbshw/watch-skill`) — 条件 P2

- **仓库及精确版本**:
  - `https://github.com/oxbshw/watch-skill`
  - Commit `f1317c8fe64744a606c31867b05fbbe3144268c6`（Tag `core-v1.4.3` / `deepwatch-v0.1.4`），Python 包 `watch-skill==1.4.3`，DSH bundle `@deepwatch/dsh-bundle==0.1.4`。
- **许可证**: MIT。
- **安装方式及实际运行依赖**:
  - 存在两种官方接入形态：
    1. **原生 MCP 服务器形态（本次 P2 主测试形态）**：`pip install 'watch-skill[standard,ocr]'` + `watch-skill serve`（stdio MCP 服务器，39 工具），经 DSH 官方内置 `@deepseek-ai/dsh-mcp-client` 接入 DSH 会话。
    2. **DSH Bundle 形态（`@deepwatch/dsh-bundle` `0.1.4`）**：`dsh plugin --profile <p> add @deepwatch/dsh-bundle`，通过 `@deepwatch/dsh-core-bridge` 启动 `watch-skill bridge`。**兼容性与能力核查结论**：
       - 官方 README 明确标注兼容基线为 `@deepseek-ai/dsh@0.1.1-rc.2`（精确 pinned peer），而本机 DSH 为 `0.2.0-rc.2`；
       - `cordis.patch.yml` 会修改宿主 `agent-default-model` 并禁用 `llm-deepseek` 与 `ui-brand-official`；
       - `@deepwatch/dsh-tools` 仅暴露 `watch_capabilities` / `watch_list_sources` / `watch_ask_source` / `watch_get_evidence` / `watch_search_sources` / `watch_moment` / `watch_watch_live` / `watch_verify` 等工具，**不提供打开本地视频建库的 `watch_video` 工具**，且所有工具输出均为 `JSON_OUTPUT` 纯文本（不向 DSH 交付 `image` 附件块，`watch.source.moment` 亦会 scrub 掉本地路径）。
       - 因此，为公平评测 `watch-skill` 的完整原生视觉观察与图像交付能力，P2 采用其官方 **`watch-skill[standard,ocr]` + `watch-skill serve` MCP 路径**接入 DSH（`mcp__watch_skill__*`）。
  - 实际运行依赖：Python `3.14.5` 隔离环境 `D:\vbm01\watch-venv`（`scenedetect 0.7.3`, `opencv-python-headless 5.1.0.95`, `imagehash 4.3.2`, `Pillow 12.3.0`, `rapidocr 3.10.0`, `onnxruntime 1.32.0`, `fastembed 0.8.1`, `fastmcp 3.4.13`）、`ffmpeg` + `ffprobe`。
- **原生视觉工具（MCP 共 39 工具，核心视频观察工具如下）**:
  - `watch_video(source, question, start, end, budget, background)`：打开/下载、场景检测+去重抽帧、OCR、转录并入 SQLite+FTS5+向量索引，返回 markdown 报告 + 图像块。
  - `ask_video(video, question, max_frames, include_frames, verify)`：混合检索已有索引、信心评分、自动本地 CPU 重采样/2× 缩放重 OCR 升级、文本优先回答（可设 `include_frames=true` 返回图片）。
  - `get_moment(video, timestamp, window)`：在指定时间点前后 `window` 秒内抽取密集帧 + OCR + 转录并返回图片。
  - `search_videos`, `list_videos`, `get_status`, `cancel_job`, `stats`, `report_mistake`, 以及 `capture` / `loop_*` / `verify_*` 等扩展工具。
- **采样方式**:
  - PySceneDetect `ContentDetector` 找切点（`scene-start` + `scene-mid`），不足时均匀补齐至时长分档预算（`full_budget`：<=30s 取 12..30 帧，<=60s 取 40，<=180s 取 60，<=600s 取 80，上限 `frame_cap=100`，`max_fps=2.0`）；提取宽度 `frame_width=512` px 的 JPEG，并用灰度 perceptual hash（`phash_distance <= 6`）去重。
- **视频回查能力**:
  - 支持 `get_moment(video, timestamp, window)`、再次调用 `watch_video(source, start, end)`（focused mode，窗口 <=5s 时按最多 6fps 算目标帧数但仍受 `max_fps=2.0` 封顶！），以及 `ask_video` 内部自动 dense resample (`1024px`)。
- **局部观察能力**:
  - 时间局部：`get_moment` 与 `watch_video(start, end)`；但因 `max_fps=2.0` 全局封顶，最小采样步长受限（约 0.5s 一帧），且 `phash` 灰度去重可能丢弃**仅小区域变化或仅颜色变化**的相邻帧（源码 `budget.py` 第 21 行注释亦自述 phash 为灰度、对局部/颜色变化不敏感）。
  - 空间局部：仅 `ask_video` 内部针对 OCR 失败触发 2× zoom-crop re-OCR，**不向 Agent 暴露通用空间 ROI 裁切工具**。
- **自主工具调用能力**:
  - 经 `@deepseek-ai/dsh-mcp-client` 暴露全部 39 个 MCP 工具，模型可自主调用 `watch_video` -> `ask_video` -> `get_moment` -> `list_videos`；但 39 工具包含大量浏览器/验证/循环/记忆工具，存在工具面噪声与 schema token 开销。
- **实际图像交付方式**:
  - MCP 返回 `fastmcp.utilities.types.Image(path=...)`（512px 宽 JPEG），单次工具响应受 `response_frame_cap = 12` 硬上限限制（超限按均匀抽样保留首尾至多 12 张）；`@deepseek-ai/dsh-mcp-client` 将其投影为 DSH `image` 附件块。
- **已知限制**:
  - 提取图像默认缩放到 **512px 宽 JPEG**（非原片分辨率）；在 Layer 1 实测中，512px 下对 `M02`/`M06` 小号等宽时间数字 `006.88s` / `006.68` / `008.60` 曾出现 RapidOCR 误识别为 `086.88s` / `086.68` / `088.60`；
  - 全片与局部窗口均受 **`max_fps = 2.0`** 与 **`response_frame_cap = 12`** 限制，`240s` 长视频 `M08` 初始 80 候选帧经灰度 `phash_distance=6` 去重后仅保留 **5 帧**；
  - 灰度 `phash_distance=6` 去重在静态大背景+极小区域瞬态变化或缓慢渐变场景下可能合并帧（`M02` 30 候选去重 22 帧保留 8 帧，`M06` 20 候选去重 17 帧保留 3 帧）；
  - `watch_video` 在无本地 Ollama / 云端视觉 Key 时不生成场景语义描述（退化为帧 + OCR + 转录，仍可用），`ask_video` 的模型 verify 步亦依赖自身内部视觉配置而非宿主会话模型（未配置则降级为 `verified: false`）；在无匹配图像交付时 `ask_video(..., include_frames=true)` 仍可能返回 0 张图片；
  - **实测环境部署缺陷（已在外部启动封装层绕过、未改动插件算法）**：
    1. `perceive/ocr.py` 将 `Global.model_root_dir` 指向 `<WATCHSKILL_DATA_DIR>/models/ocr`，在隔离新建的数据目录中会忽略包内随附的 RapidOCR ONNX 模型并尝试联网重下；隔离目录需预先拷入随附 `.onnx`（约 30.3 MiB）；
    2. `surfaces/mcp/server.py` 的 `_warm_native_imports()` 仅在主线程预热 `fastembed`/`numpy`/`onnxruntime`，未覆盖 `imagehash`/`scipy.linalg.blas`；在 Windows + Python 3.14.5 下，`watch-skill serve` 经 `jobs.start_job` 守护线程首次延迟导入 `scipy.linalg.blas` 会永久阻塞于 `importlib._bootstrap_external:create_module`（>120s 超时）；在启动命令行主线程预先 `import scipy.linalg.blas, imagehash, cv2, scenedetect, rapidocr` 后恢复为 ~9–13s 正常完成。
