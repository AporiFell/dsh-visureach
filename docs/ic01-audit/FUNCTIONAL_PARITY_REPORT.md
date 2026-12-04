# VisuReach IC-01 功能补全与等价验证报告（FUNCTIONAL_PARITY_REPORT）

本文档记录在独立审计结论之后，基于审计锁定基点（VisuReach `280e70b` + `docs/ic01-audit` `7cea14b`、EvidenWeft `693e7d2`、PrediLoom `9e21208`、Archive `579735f`）完成的 **IC-01 功能等价补全** 与逐项实测结果。所有代码变更均未引入新数学/视觉算法，未调用付费模型，亦未修改历史基线或发布正式 Release。

## 1. 四项核心功能补全与逐项对比

| 补全项目 | 复用的已验证实现 | 实际接入路径 | 冻结对照与核心回归结果 |
|---|---|---|---|
| **1. Figure 1 空间侧车** | Stage 18 (`candidate.py` / `stage12` `SpatialStudy` 与 `paired_endpoints`) | `evidenweft_runtime/spatial.py` + `relations.py` (`RELATION_OPTIONS` 默认启用 `"spatial"` 填充 `domains_by_pts`)；`video_observer_offline060/index.js` & `ic01_bridge.py` 默认传 `"spatial"`；`integration.js` (`relation_figure2`) & `navigation_links.js` (`evidence_routes(channel='local_measurement')`) | `cr04-d-micro`（165 帧）：`domains_by_pts` 覆盖 **136** 个空间支持地址、`spatial_records = 1772`；**PTS 1000** 返回 `figure1.I = 2` 且 `figure1.scoped_observations.count = 16`；**PTS 3800** 返回 `figure1.I = 1` 且 `figure1.scoped_observations.count = 6`；普通区域信息 `I` 未替代历史空间侧车；Figure 2（PTS 1000/3800 分别 210/15 项作用域关系）保持不变。 |
| **2. 完整 Stage 18 AMR** | Stage 18 (`research/amr/index.mjs` + `journal.mjs`) | `video_observer_offline060/amr_runtime.js` + `amr_journal.js` + `index.js` + `ic01_tools.js` | 注册完整 `amr_query`、`amr_refine`（`time` 二分、`space` 四分、`time <-> space` 嵌套细化），子范围真实调用 `visual_compare` 与 `compare_object_views` 产生 `vo-*` 计算引用，SQLite WAL (`amr-computation-v3.sqlite`) 持久化与重开 `cache_hit: true`、跨会话/跨 Agent 隔离、无 `node:sqlite` 时自动回退 `memory_fallback`，`evidence_routes` 支持 `amr_node_id`；`amr_scope` 自动关联活树节点 `amr_node_id` 并支持 `execute_measurement`。**0 张自动附图、0 自动裁切、原片自由访问不变。** |
| **3. CR-07 产品入口** | 五片对照通过的 `evidenweft_runtime.weights.sample_references` | `python/ic01_bridge.py` (`reference_sample`) + `ic01_tools.js` (`reference_sample` 工具) | 暴露变化中心 + 前/后分离非变化参照 PTS 选择器，明确披露 `generation_basis`、`parameters`、`limits` 与 `automatic_attachments: 0`；5 片冻结对照（`micro`, `flash`, `parallax`, `boundary`, `flat-interruption`）的 `change_centers` 与 `sequence` 与 CR-07 冻结方案完全一致；**不强制执行、保留其他全部采样方式、不宣称已证明真实 Agent 理解收益。** |
| **4. CR-05 可选排序策略** | `research/cloud-cr05/views.mjs` (`catalogueViews` / `evolutionOrders`) | `evidenweft_runtime/views.py` (`build_evidence_views(..., strategy=...)`) + `ic01_bridge.py` + `ic01_tools.js` (`evidence_views`) | 保留既有合法只读视图为 `strategy="default"`；新增显式可选 `strategy`（`cr05`, `cr05_time`, `cr05_dimension`, `cr05_temporal_domain`, `cr05_spatial`, `cr05_common_root`, `cr05_endpoints`, `cr05_combined`, `cr05_evolution_orders`）。在 `cr04-d-micro` 上逐项与 `views.mjs` 核对序列及长度完全一致：`time (117)`, `dimension (117)`, `temporal_ranges (117)`, `spatial (112)`, `common_root (109)`, `endpoints (113)`, `combined (117)`。 |

## 2. 审计修复保持与能力目录语义化更新

1. **保持全部 10 项审计修复不变**：
   - CR-06 真实载体交叉权重、`(n, pass, fail, unknown, source, scope)` 完整统计（`n=0 -> weight=None`）、A/B/C/D 四类再采样与 `previous_result_ref` 实际延续、多轮回退及跨会话/跨版本隔离。
   - PrediLoom 未知属性联合可满足性检查（同属性互斥断言返回 0 候选）、保留全部兼容候选、句柄作用域绑定与渐进披露。
   - 原片自由访问（`frameLimit: 0`）与零元数据自动附图（`metadata_auto_attachments: 0`）。
2. **能力目录与理论属性更新**：
   - `video_observer_offline060/python/ic01_bridge.py` 在保留原有属性 `D1..D6`/`R0..R4`/`E`/`amr` 等向后兼容的同时，增加按实际信息需求描述的属性（`local_change_detection`、`spatial_context_support`、`temporal_evolution_tracking`、`hierarchical_refinement`、`separated_reference_candidates`、`ordered_retrieval_views`、`pixel_level_verification`），并重写中文属性说明。
   - `video_observer_offline060/capability_catalog.json` 补齐 `multidimensional_evidence.views`、`multidimensional_evidence.reference_sample`、更新 Figure 1 空间侧车与 Live AMR (`amr_query`/`amr_refine`/`amr_scope`) 的适用条件，确保 Agent 可直接通过需求语义发现能力，而不必先记忆内部代号。
3. **B/C 严格控制单一变量**：
   - A 臂：**7** 个工具（时间导航、原图交付、重采样与引用）。
   - B 臂：**38** 个工具（含 Figure 1 空间侧车、完整 AMR、CR-07 `reference_sample`、CR-05 `evidence_views` 等全部视觉/证据工具）。
   - C 臂：**40** 个工具，集合与 B 臂严格只差 `requirement_query` 和 `requirement_expand`（`host.mjs` 与 `mcp_stdio.js` 实测确认）。

## 3. Windows / FFmpeg 9 工程兼容修复（无算法改变）

- `evidenweft_runtime/clock.py`：FFmpeg 9.0.2 移除了 `-filter_script:v` 选项，改为按有界批大小直接传递 `-vf select=...` 以兼容 FFmpeg 4..9+ 与 Windows 命令行长度限制。
- `video_observer_offline060/index.js`：Windows Node v24.19 上 `child_process.spawn` 默认管道在子进程快速退出时会在未写入的 `stdin` 抛出 `Socket ENOTCONN`，统一改为 `stdio: ['ignore', 'pipe', 'pipe']`。

> 复现数据与收据见 [parity-5clip-summary.json](results/parity-5clip-summary.json)、[figure-view-audit.json](results/figure-view-audit.json) 与 [host-results.json](results/host-results.json)。
