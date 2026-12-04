# 渐进式能力披露与说明负担报告（Capability Discovery Report）

## 1. 实现结构

- **单一事实源**：[capability_catalog.json](../../video_observer_offline060/capability_catalog.json) 收录全部 45 个能力节点（6 个一级分支 + 39 个二级能力）、D1–D6 测量与边界定义、7 个可选专题及全部 39 个实际工具元数据。
- **动态可用性解析引擎**：[capability_catalog.js](../../video_observer_offline060/capability_catalog.js) 结合会话中实际注册的工具 `Map`（含实时参数 schema，例如 `evidence_routes.channel.enum` 与 `evidence_search.nomination_pts`）及配置项，在运行时实时计算每个能力的 `available` / `conditional` / `partial` / `unavailable` 状态。
- **统一入口复用 `observer_guide`**：[guide.js](../../video_observer_offline060/guide.js) 将既有 `observer_guide` 升级为渐进式能力树发现入口，并保留对既有调用方式（`{}`、`{tool}`、`{topic}`、`{dimension}`）的完全兼容：
  - `observer_guide({})`：仅返回 6 个一级分支概览、工具数与可用状态，不返回任何工具完整参数 schema 或长篇子说明。
  - `observer_guide({capability: "<id>"})`：仅展开目标分支（返回该分支详情 + 直接子节点摘要 + 横向 `related` 链接）或目标叶节点（返回详细依据、局限 + 实时 `tool_specs`），不重复返回无关分支。
  - `observer_guide({tool: "<name>"})` / `observer_guide({dimension: "D1".."D6"})`：支持直接跳查已知工具或维度，无需强制从根节点逐级访问。
  - `observer_guide({manifest: true, availability?: "all"|"available"|"unavailable"})`：保留完整机器可读能力清单的按需导出。
- **研究候选配置**：[research/capability_directory/index.mjs](index.mjs) 提供静态树发现默认模式（`disclosureMode: 'static'`）与独立可回退动态披露候选（`disclosureMode: 'dynamic'`），并移除工具描述中与 `GUIDE` 重复的文本冗余。
- **去重整理**：[research/dimensions/guide.mjs](../dimensions/guide.mjs) 改为直接复用 `capability_catalog.js` 中的 D1–D6 单一事实源；[research/amr/index.mjs](../amr/index.mjs) 与 [research/dimensions/index.mjs](../dimensions/index.mjs) 通过共享 `_toolRegistry` 使 `observer_guide` 准确感知附加的研究工具与参数扩展。

---

## 2. 修改前后说明负担与工具 Schema 负担对照

通过可复现脚本 [measure_burden.mjs](measure_burden.mjs) 在同一阶段十八 Mode D + AMR（34 个工具）配置下实测得到以下结果（注意：**静态模式不减少实际注册工具数量**，以下明确区分“初始说明/引导负担”与“工具 schema 负担”）：

| 测量指标 | 修改前（Stage 18 Mode D + AMR 基线） | 修改后（静态能力目录 `disclosureMode: 'static'`） | 修改后（动态按需披露候选 `disclosureMode: 'dynamic'`） |
|---|---|---|---|
| **初始实际注册工具数量** | **34** | **34**（静态注册未减少工具数） | **8**（仅核心自主工具，其余 26 个按需注册） |
| **初始工具 Schema 总字符 / 字节** | `28,036` chars / `28,038` bytes | `24,797` chars / `24,799` bytes（**-3,239 chars / -11.55%**，仅去除描述重复） | `6,882` chars / `6,884` bytes（**-21,154 chars / -75.45%**） |
| **初始工具 `description` 总字符** | `12,101` chars | `8,862` chars（**-26.77%**） | `2,457` chars（**-79.70%**） |
| **工具 Schema 内重复说明数量** | **32 处**（`registerGuided` 将 `GUIDE[tool][0]` 重复拼接到所有已引导工具的 `description`） | **0 处**（D1–D6 与工具指南统一单源） | **0 处** |
| **初始概览文本字符数 (`overview`)** | `512` chars | `593` chars（含 6 分支入口索引，满足 `<650`） | `593` chars |
| **初始 `observer_guide({})` 返回大小** | `1,237` chars（仅扁平 34 工具名列表，无分组/依据/可用性） | `3,512` chars（含 6 个一级分支摘要、工具计数、可用状态与查询提示） | `3,512` chars |
| **单个分支展开大小 (`observer_guide({capability})`)** | 无分支展开（需逐个查询工具） | `3,097`–`5,544` chars（按分支隔离返回，显著小于全量清单 `150,721` chars） | 同左，且同步为当前会话注册该分支工具 |
| **单个叶节点含实时 Schema 大小** | — | 约 `3,694` chars（以 `discrete_relation_evolution` 为例） | 同左 |
| **完整能力覆盖** | 初始仅扁平工具名，无 Stage 18 通道（R0/R3/R4/E）或 AMR 职责树与局限索引 | **45 个能力节点、39 个真实工具 100% 覆盖** | **45 个能力节点、39 个真实工具 100% 覆盖** |
| **取得具体工具说明所需查询步骤** | 已知工具名 1 次；未知领域需先列全名再逐个试探多轮 | **1 次**（直接查 `{tool}`/`{capability}`/`{dimension}`）或 **2 次**（根概览 → 分支展开/叶节点） | **1–2 次**（展开分支/叶节点同时完成会话级工具激活） |

### 关键工程区分

1. **静态模式下**：由于 DSH 默认每轮请求发送全部已注册工具的 schema，实际注册工具数保持 `34` 不变；工具 schema 负荷下降的 `-11.55%` 来自消除 `guide.js` 中对 32 个工具 `description` 的重复拼接。真正的**发现负担改善**在于：Agent 不再需要在 34 个平铺工具名中盲目猜测，而是通过 6 个一级分支（~3.5 KB）在 1–2 步内按需展开目标分支（~3.1–5.5 KB）或直达叶节点，避免一次性加载全量详细清单（~150.7 KB）。
2. **动态按需披露模式下**：初始注册工具从 `34` 降至 `8`（保留 `video_open`、`observation_goal`、`observation_coverage`、`catalog_search`、`delivery_request`、`source_resample`、`evidence_list`、`observer_guide`），初始工具 schema 字节数下降 `75.45%`；但受制于当前 DSH SDK 与 LLM 路由的动态工具更新边界（见 [DYNAMIC_TOOL_FEASIBILITY.md](DYNAMIC_TOOL_FEASIBILITY.md)），目前作为独立可回退候选提供。
3. **不从文档长度外推模型理解**：本报告仅记录实际测得的字节、字符、重复计数与工程调用行为，不声称或冒充付费模型的理解提升效果。
