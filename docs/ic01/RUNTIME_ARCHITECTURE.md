# 运行时架构说明（RUNTIME_ARCHITECTURE）

VisuReach IC-01 将系统职责明确切分为三层：**EvidenWeft 提供实际视觉测量与原源索引**、**PrediLoom 提供纯标准库需求表达式检索**、**VisuReach 负责宿主集成、会话隔离、工具渐进披露、原图按需交付与修订审计台账**。

```mermaid
flowchart LR
    Agent["Agent / MCP 客户端 / DSH 宿主"] -->|"自主选路 · 可选需求 · 零自动附图"| Plugin["VisuReach IC-01 插件 (ic01_plugin.js / index.js / mcp_stdio.js)"]
    Plugin -->|"动态 ScopedLayers / 静态 37 工具回退"| Tools["基础 32 工具 + IC-01 扩展 5 工具"]
    Tools -->|"原图按需读取 (delivery_request / source_resample)"| FF["FFmpeg / FFprobe 真实 PTS 原片解码"]
    Tools -->|"可选需求表单 (requirement_query / requirement_expand)"| PL["PrediLoom PL-04 纯标准库核心 + 联合可满足性校验"]
    Tools -->|"全源时钟 · 关系 · 视图 · 跨维再采样 · AMR/DACF"| EW["EvidenWeft 统一运行时 (evidenweft_runtime)"]
    EW -->|"按需查询外部实测权重 n / pass / unknown"| PL
```

## 1. EvidenWeft 统一运行时（`evidenweft_runtime/`）

- **`clock.py`**：通过 `ffprobe` / `ffmpeg` 提取真时钟帧序号、`pts`、`seconds`、`time_base` 与 `video_sha256`（SHA-256 同源校验）。
- **`indexing.py`**：执行全源或采样扫描（兼容原 `vendor/P2_24` D1–D6 独立提名链路），支持 `disabled_dimensions` 独立关闭任一维度而不影响其他通道；区分 `catalog`、`full_source` 与未观察区间。
- **`relations.py`**：统一封装 CR-01 `R0` 局部点对分离测量、CR-02 `R3` 运动连贯分组与 `R4` 留出验证参照模型、CR-03 `E` 中间帧见证离散演化，以及 Figure 1/Figure 2 证据联系；物理对象身份始终保留 `unknown`。
- **`dacf_amr.py`**：提供 **AMR 时间/空间/嵌套范围细化**（`stable`，严格 `automatic_attachments: 0`）与 **DACF 累积 MAD 盲区间建议**（`experimental`，标明待真机 Agent 验证，绝不强制调用）。
- **`resampling.py`**：实现 `resample_with_context`，支持在观测上下文 A（显式 `context_pts`、`bounds_pts` 或 `source_dimension`）上选择目标维度 B 重算、按 `max_gap_s` 执行稀疏邻域过滤或原范围重测，并显式保留 `previous_result` 与 `fallback_available: true`。
- **`views.py`**：提供只读零图投影（`time`、`dimension`、`temporal_ranges`、`spatial`、`common_root`、`endpoints`、`evolution_orders`、`combined`）。
- **`weights.py`**：提供基于去重独立根的外部三值属性权重统计，强制 $n=0 \implies \text{weight}=\text{None}$（区分“尚无实测”与“实测为 0”）。

## 2. PrediLoom 正式候选（`prediloom/`）

- 保持**纯 Python 标准库与零视觉领域耦合**。
- **`retrieval.py`**：支持 1–3 项 `any`/`all` 子句、`yes`/`no`/`unknown`/`not_needed` 与明确排除列表，**保留全部兼容候选**，绝不把排序/权重变成强制单选。
- **阶段 B 联合可满足性修复**：`_has_joint_completion` 结合单元约束传播与 `prediloom.uncertainty.worlds` 验证多条条件在未知属性上的联合可满足性；若同一未知属性被一条子句要求为真且同时被另一条子句（或 `excluded`）要求为假，则不存在合法世界补全，该候选不会误留。
- **`weights.py` 与 `disclosure.py`**：严格分离理论支持（`theoretical_support`）与外部三值实测权重；渐进披露签发绑定 `(scope_id, data_version)` 的句柄，拦截跨会话、过期版本号及已排除项展开请求。

## 3. VisuReach 插件集成层（`dsh-visureach/video_observer_offline060/`）

- **入口与兼容性**：保留经典 `index.js`（默认 32 工具，保证 `research/capability_directory/check.mjs` 对 v0.6.0 基准的 100% 兼容）；通过 `config.ic01: true`、`ic01_plugin.js`（`./ic01`）、`cordis.patch.yml` 与 `mcp_stdio.js` 注册全套 **37 个 IC-01 工具**。
- **动态披露与合法静态回退**：`ic01_plugin.js` 在 `disclosureMode === 'dynamic'` 且宿主支持 `ScopedLayers` (`exec.agent.ctx.tools.register`) 时初始仅注册 `IC01_CORE_AUTONOMOUS_TOOLS` 的 **10 个核心自主工具**（含 `video_open`、`observation_goal`、`observation_coverage`、`catalog_search`、`delivery_request`、`source_resample`、`evidence_list`、`observer_guide`、`requirement_query`、`requirement_expand`），由 Agent 通过 `observer_guide` 按能力分支或单个工具动态按会话解锁其余 27 个工具；若宿主不支持动态注册（如标准 MCP `mcp_stdio.js` 或配置 `supportsDynamicRegistration: false`），则合法回退为 37 工具静态暴露。
- **隔离与核心不变量**：
  - 按 `exec.agent.session ?? exec.agent` 隔离每个会话动态可见的工具集合，不同 Agent 打开视频各自绑定独立目录、缓存键与台账边界。
  - **元数据零自动附图**：所有目录、视图、需求检索、关系、AMR、上下文再采样工具均不触发 `attachments.saveImage`，原图仅由 `delivery_request` 与 `source_resample` 按显式 PTS/范围交付。
  - **无累计观看数量限制**：IC-01 默认配置 `frameLimit: 0`。
