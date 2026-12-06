# VisuReach-BM01 · Round 2 实验准备与预算方案 (ROUND2_EXPERIMENT_PLAN)

- **方案状态**: **待用户批准后执行付费调用**（`authorized = false`，当前准备阶段 `paid_model_calls = 0`）
- **冻结约束**: CR-08 架构研究与 Windows 集成阶段已结束；除实测出现可复现缺陷外，不再修改 `EvidenWeft`（EW）、`PrediLoom`（PL）或 `VisuReach`（VR）源码与核心架构；不合并 `main`，不发布 Release，不修改 `D:\vbm01\runs\*` 20 场 Round 1 历史轨迹与评分。

---

## 1. 候选与对比插件精确版本锁 ([RELEASE_CANDIDATE_LOCK.json](file:///d:/agy/visureach-bm01/RELEASE_CANDIDATE_LOCK.json))

| 条件 | 插件 / 运行时 | 仓库 / 来源 | 精确版本 / Commit | 关键配置与约束 |
|---|---|---|---|---|
| **A** | `@local/dsh-video-observer@0.7.0-rc.1` (`timeCondition`) | `AporiFell/dsh-visureach` (`bm01/cr08-integrated`) | **`4257d808714e967de5c4f2e3b1bd01cc1ba5908b`** | `demandScope="scope"`, `disclosureMode="static"`（7 工具：`video_open`, `observation_goal`, `catalog_search`, `delivery_request`, `source_resample`, `evidence_list`, `evidence_reference`），`frameLimit=0` |
| **B** | VisuReach + `EvidenWeft` (`CR-08 scope`) | 同上 + `AporiFell/EvidenWeft` (`bm01/cr08-win-fix`) | `4257d80` + **`3661b42377c85ae2eda134d25758ced35620fd3c`** | `demandScope="scope"`（禁止未经请求后台全量计算），`disclosureMode="dynamic"`（初始 **8 工具**，按需注册至 38），`frameLimit=0` |
| **C** | VisuReach + `EvidenWeft` + `PrediLoom` | 同上 + `AporiFell/PrediLoom`（冻结） | `4257d80` + `3661b42` + **`9e212088c930bce2e02d24ef74dbc337ab0a0726`** | **与 B 完全相同的动态披露机制**（`disclosureMode="dynamic"`），额外开放 `requirement_query` / `requirement_expand`（初始 **10 工具**），**不强迫调用 PL**，`frameLimit=0` |
| **P1** | `dsh-video-storyboard` | `SAOS-3624/dsh-video-storyboard`（冻结原生包） | **`0.8.3`** / **`7fa3d7be93bbadda1699b602486e55bb7a9414eb`** (`sha256: 1f0c1a48...`) | 保留原生 8 工具与默认宫格/zoom 策略；已更正此前 `bm01-lock-v2.json` 中误写的 `0.3.0` |
| **P2** | `watch-skill` | `oxbshw/watch-skill`（冻结原生 MCP `watch-skill serve`） | **`1.4.3`** / **`f1317c8fe64744a606c31867b05fbbe3144268c6`** | 保留原生 39+3 MCP 工具、512px/100帧/`max_fps=2.0`/`response_frame_cap=12` 等原生限制 |

- **统一模型路由**: `provider = "deepseek-account"`, `model = "deepseek-flash"`, `reasoningEffort = "max"`, `maxTokens = 32768`。

---

## 2. 历史台账、统计口径与无付费预检区分

1. **Round 1 冻结声明**: `D:\vbm01\runs\*` 中的 20 场历史轨迹（`15,366,618` 精确互斥 token，`CNY 8.6767`）、评分与错因归因永久冻结；[CR08_REQUEST_REPLAY_REPORT.md](file:///d:/agy/visureach-bm01/CR08_REQUEST_REPLAY_REPORT.md) 中的 8 场离线重放仅登记作工程负载与确定性对照，**绝不作为新的真实 Agent 理解成绩**。
2. **`Evals Avoided` 口径澄清**: 已在 [CR08_REQUEST_REPLAY_REPORT.md](file:///d:/agy/visureach-bm01/CR08_REQUEST_REPLAY_REPORT.md#L25-L41) 中将加权无差异的理论评估单位（`64,400 / 119,600 = 53.8%`）与**实际函数调用减少**（`Figure 1 SpatialStudy` + `R0..R4/E` 由 8 场全算降至 **0 次**）、**FFmpeg 解码进程数**、以及**实测 OS CPU（`-44.7%`）与峰值内存（`M08` `-50.4%~-56.0%`）**严格拆表列示。
3. **Round 2 每场自动采集与断点续跑落盘**（由 [bm01_round2_runner.py](file:///d:/agy/visureach-bm01/scripts/bm01_round2_runner.py) 强制执行）：
   - 独立隔离目录 `D:\vbm01\runs_r2\<task_id>__<cond>\`；
   - **每完成 1 场立即原子落盘** `sdk-receipts.jsonl`、`result.json`、`auto_summary.json`、同步刷新 [ROUND2_SUMMARY.json](file:///d:/agy/visureach-bm01/ROUND2_SUMMARY.json) 与 [RUN_INDEX.md](file:///d:/agy/visureach-bm01/RUN_INDEX.md) 第 5 节；
   - 自动提取并记录：**首次原图延迟**、**实际计算覆盖**（仅开片未算 / 已算维度与关系及帧数 / cache 字节）、**模型等待时长 vs 工具执行时长**、**图像附件与去重数**、**互斥 token 与 proxy CNY**、**自主回查轨迹**，并预留独立评阅槽位（正确事实、错误主张、未知/归因）。

---

## 3. 待批准 Round 2 实验序列、调用量与预算计划

*(注：Round 1 获批额度 `CNY 14.50` 尚余理论额度 **`CNY 5.8233`**，实际执行请以账户钱包余额与您的批准为准。)*

| 批次 | 实验目标 | 任务与条件 | 场次（独立会话） | 估算单场均值（参考 R1） | 建议总上限 (`--cap-cny`) | 备注 |
|---|---|---|---:|---:|---:|---|
| **Batch 1（本轮优先）** | 实拍与多对象演化对比 (`5 条件匹配`) | `T09_real_bottle_flip` (`A, B, C, P1, P2`) + `T05_relation_evolution` (`A, B, C, P1, P2`) | **10 场** | ~CNY 0.43 （含预估模型 10–30 轮/场） | **CNY 5.50** | 可在 R1 剩余额度 `CNY 5.8233` 内启动 |
| **Batch 2（保留配对）** | 同首尾、不同中间过程配对验证 | `T07a_endpoints_active` (`A..P2`) + `T07b_endpoints_control` (`A..P2`) | **10 场** | ~CNY 0.43 | **CNY 5.50** | 与 Batch 1 共构成 4 核心留出题完整对照 |
| **Batch 3（保留隔离）** | 单变量模型视觉/布局/分辨率/OCR 隔离 | `I1(A/B/C/D) + I2(A/B/C) + I3(A/B/C) + V02 虹吸 I4a/I4b`（[run_model_isolation.py](file:///d:/agy/visureach-bm01/scripts/run_model_isolation.py)） | **14 个单轮短上下文调用** | ~CNY 0.04–0.06 | **CNY 1.20** | 总预估 **CNY 0.50 – 0.90** |
| **Backlog（后续按需）** | 静态读数与同片多目标对照 | `T01_static_readout` (`A..P2`) + `T02_corner_indicator` (`A..P2`) | **10 场** | ~CNY 0.35 | **CNY 4.50** | 等 Batch 1–3 完成再决定 |

- **执行前确定性零付费门禁**：已通过 [bm01_round2_runner.py](file:///d:/agy/visureach-bm01/scripts/bm01_round2_runner.py) `--preflight-only` 对 Batch 1 全部 **10 个任务×条件组合** 实机预检（`paid_model_requests = 0`，结果存于 `D:\vbm01\cr08_accept\round2_preflight.json`）。
