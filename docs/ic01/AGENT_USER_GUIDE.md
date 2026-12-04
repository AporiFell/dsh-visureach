# VisuReach IC-01 安装与 Agent 使用指南（AGENT_USER_GUIDE）

本文档说明 **@local/dsh-video-observer (`0.7.0-rc.1` / IC-01)** 的安装、配置、卸载方法，以及 AI Agent 如何自主、无强制限制地使用 VisuReach、EvidenWeft 与可选 PrediLoom 工具。

## 1. 环境准备

- **Node.js**：v24+（内含 `node:sqlite`）。
- **Python**：3.12+（当前已在 Python 3.14.5 验证），安装视觉栈：
  ```powershell
  py -3 -m pip install numpy opencv-python-headless Pillow
  ```
- **FFmpeg / FFprobe**：确保 `ffmpeg` 与 `ffprobe` 在 `PATH` 中，或在插件配置中填写绝对路径 `ffmpegPath`。
- **EvidenWeft & PrediLoom**：
  - 安装本地包（推荐）：
    ```powershell
    py -3 -m pip install -e D:\path\to\EvidenWeft
    py -3 -m pip install -e D:\path\to\PrediLoom
    ```
  - 或在环境变量设置 `EVIDENWEFT_PATH` / `PREDILOOM_PATH`（若 `EvidenWeft`、`PrediLoom` 与 `dsh-visureach` 处于同级目录，`python/ic01_bridge.py` 也会自动发现）。

## 2. 安装、配置与卸载

### 安装方式

1. **源码目录直装**：在 DSH 的 **Plugins -> Add plugin** 或 `plugin_manager.install_bundle` 选择 `dsh-visureach/video_observer_offline060/`。
2. **打包 `.tgz` 安装**：
   ```powershell
   cd dsh-visureach/video_observer_offline060
   npm pack
   ```
   将生成的 `local-dsh-video-observer-0.7.0-rc.1.tgz` 安装到独立 prefix 或解压至目标目录（`package/` 即完整插件根目录）：
   ```powershell
   npm install --prefix C:/path/to/consumer --ignore-scripts --no-audit --no-fund local-dsh-video-observer-0.7.0-rc.1.tgz
   ```
   Python 侧打包与清洁安装：
   ```powershell
   py -3 -m venv C:/path/to/ic01-venv
   C:/path/to/ic01-venv/Scripts/python.exe -m pip install numpy opencv-python-headless Pillow setuptools wheel
   C:/path/to/ic01-venv/Scripts/python.exe -m pip wheel --no-build-isolation --no-deps --wheel-dir C:/path/to/wheels D:/path/to/EvidenWeft D:/path/to/PrediLoom
   C:/path/to/ic01-venv/Scripts/python.exe -m pip install --no-index --no-deps C:/path/to/wheels/*.whl
   ```
3. **独立 MCP Stdio 启动**（默认激活 Condition C 全部 40 个工具；设置 `"experimentCondition": "B"` 为 38 工具对照臂，`"A"` 为 7 工具基线臂）：
   ```powershell
   node video_observer_offline060/mcp_stdio.js config.json D:/authorized_videos
   ```
   或直接对解包后的 `package/` 启动：
   ```powershell
   node C:/path/to/unpacked/package/mcp_stdio.js config.json D:/authorized_videos
   ```

### 推荐插件配置（参考 `video_observer_offline060/cordis.patch.yml`）

```yaml
id: '@local/dsh-video-observer'
entry: ./ic01_plugin.js
config:
  ic01: true
  disclosureMode: dynamic
  fallbackToStatic: true
  sampleFps: 5
  frameLimit: 0
```

> Windows 若系统默认 `python` 指向商店空壳，务必在 `config.json` 中显式设置 `"pythonPath": "C:/.../python.exe"`。

### 卸载方式

1. 在 DSH 插件管理中禁用或移除 `@local/dsh-video-observer`。
2. 删除插件安装/解压目录，以及用户自定义的 `cacheDir` 目录。IC-01 不写入系统注册表或全局后台守护进程。

## 3. Agent 自主观察工作流

### 重要使用原则

1. **PrediLoom 表单完全可选**：Agent 可以直接从 `video_open` -> `observation_goal` -> `catalog_search` -> `delivery_request` 开始看片，**绝不需要**每次先填写 `requirement_query`。
2. **没有累计看图限制**：IC-01 保持 `frameLimit: 0`，可按需要随时通过 `delivery_request`（目录 `frame_id` 或真实 `pts`）或 `source_resample`（指定时间范围 `[start, end]` 与密度）获取原尺寸原生 PNG。
3. **零自动附图**：一切目录、波形、视图、需求表、关系路线、AMR、再采样与台账查询**绝不自动附加图片**；每次看图都必须由 Agent 明确决定并陈述 `reason`。

### 典型自主循环

1. **打开视频并建标**：
   - 调用 `video_open({ path })` 获取同源 `video_sha256`、`time_base` 及 D1–D6 粗检目录（IC-01 同时建立全源时钟与 `routes.json`）。
   - 调用 `observation_goal({ goal })` 写明本次需要核验的观察问题。
2. **元数据检索与初始取样**：
   - 用 `catalog_search` 浏览时间段、PTS 与提名维度；发现候选后调用 `delivery_request({ pts: [...], reason })` 读取原生原图。
3. **（可选）表达进一步观察需求**：
   - 当想查清"当前问题有哪些可能合适的测量能力及在本片中真实有多少支撑"时，调用 `requirement_query`（支持 1–3 条 `any`/`all` 条件、`yes`/`no`/`unknown`/`not_needed`、`excluded` 及 `weights_for`）。系统返回**全部兼容候选**，绝不强迫单选；如需详情可调用 `requirement_expand({ handle, ... })`。
4. **选择再采样或局部作用域调查**：
   - 已有局部上下文 A 想切换观测维度 B 或缩紧稀疏间隔 `max_gap_s` 时，调用 `context_resample({ source_dimension, target_dimension, max_gap_s, previous_result })`（保留 A 与回退能力）。
   - 想按不同索引视图或可选 CR-05 排序策略查关联线索而不加图耗，先经 `observer_guide({ capability: 'multidimensional_evidence' })` 解锁后调用 `evidence_views({ view: 'all', strategy: 'cr05' })`；若希望按变化中心配对前后非变化参照帧，可调用可选的 `reference_sample({ dimension: 'D2' })`（不强制）。
   - 想进行完整的层次化范围细化与子范围计算，先经 `observer_guide({ capability: 'scope_refinement' })` 解锁后使用 `amr_query` / `amr_refine`（支持 `time` / `space` / 嵌套细化与 `evidence_routes({ amr_node_id })`），或使用 `amr_scope` 绑定作用域与可选实验性 DACF 盲区间参考。
   - 想查看 Stage 18 Figure 1 空间支持域、原图映射缩放与计算根，调用 `relation_figure2({ pts })` 或 `evidence_routes({ channel: 'local_measurement', root })`。
5. **获取新原片证据并记录核验**：
   - 使用 `source_resample({ start, end, count, reason })` 直接按需要重解码真实源片区间获得新 `evidence_id`。
   - 调用 `observation_record({ action: 'create', kind: 'direct', content, evidence_ids, claim_scope: 'visual', reason })` 记入不可变修订链，并可用 `claim_verify({ revision_id })` 对照真实源视频独立重解码核实字节 SHA-256 与 PTS。

可运行完整代码示例见 [minimal_observation_example.mjs](examples/minimal_observation_example.mjs)。
