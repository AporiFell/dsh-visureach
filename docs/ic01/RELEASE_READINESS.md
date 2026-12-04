# 发布就绪评估与未决问题清单（RELEASE_READINESS）

本评估用于供独立审计员评审 **VisuReach Integrated Candidate 01（IC-01）** 是否可由独立候选分支合入主分支及发布正式 Release。

> **当前结论**：**完成工程集成与本地离线/合成全闭环验收（Ready for Independent Audit），尚未批准合入 `main` 或发布正式 Release。**

## 1. 工程集成就绪度矩阵

| 领域 | 状态 | 依据与验证范围 |
|---|---|---|
| **仓库整理与历史归档（阶段 A）** | **就绪** | 完整 9 字段研究成果清单；`EvidenWeft-Archive` 归档 120/120 blob 哈希核对一致；零 `.png`/`.json.gz`/`.csv` 泄漏；许可证 `Apache-2.0` / `MIT` 完好。 |
| **PrediLoom 正式候选（阶段 B）** | **就绪** | `PL-04` 未知属性联合可满足性已用约束传播 + `worlds` 修复并新增 6 组专项单测；38/38 测试全部通过；纯 Python 标准库无视觉依赖。 |
| **EvidenWeft 统一运行时（阶段 C）** | **就绪** | `evidenweft_runtime` 整合真时钟、全源/D1–D6 独立开关、`R0/R3/R4/E`、图 1/2、`context_resample`、AMR/DACF 与动态权重，`stable` vs `experimental` 边界清晰；3/3 单测通过。 |
| **VisuReach 插件与 MCP（阶段 D）** | **就绪** | 37 个完整工具、`ic01_plugin.js` 动态 `ScopedLayers` 披露 + 静态回退、`mcp_stdio.js`、`npm pack --dry-run` 204 文件包（已剔除 `__pycache__`）、经典 32 工具/目录回归 100% 保留。 |
| **工程端到端验收（阶段 E）** | **合成全通过 / 真实待补** | `verify_ic01.mjs`、`minimal_observation_example.mjs` 及 `capability_directory`/`amr`/`stage18` 检查全部通过；无付费 LLM 调用。 |

## 2. 合入主线前必须关闭的独立审计阻断项与公开已知问题

1. **[阻断合入] 真机 DSH Host 集成实测缺失**：本地缺少 `@deepseek-ai/dsh-tools` 宿主机外环境（`real_dsh_tools_verified: false`）。正式合并与发版前须在真实 DeepSeek Harness 安装该插件目录或 `.tgz` 包并验证动态 `ScopedLayers` 注册、原图渲染回传与安装/卸载流程。
2. **[阻断发版] 真实多模态大模型自主观察理解审计**：IC-01 的目标不是固定指标，而是“Agent 能否自主用系统看懂想看的事，并在不足时主动取得进一步真实证据”。须经真实 Agent 在持片真实视频上的独立评估后，才能评估 `experimental` 能力（`dacf_gap_advisor`、`dynamic_weight_ranking`、`separated_reference_mix`）的正式晋级或保留策略。
3. **[受限于私有素材] 历史实拍回归基准待持片机重跑**：`EvidenWeft` `benchmark/verify.py`（17 片 B0）、`dsh-visureach/research/{core/check_revision,stage19/check_profiles,dimensions/check*,roi/check}.mjs` 依赖私有持片样本；`EvidenWeft-Archive` 内 `cr02`/`cr03 runner.py` 仅适配 POSIX 宿主且 `cr07 test_protocol.py` 依赖脱敏外 `.json.gz`。
4. **[已知工作流边界] Windows CRLF/LF 与 Python 启动器**：Windows 检出默认自动转换为 CRLF；若本机同时存在 Microsoft Store 的空 `python` 存根，宿主配置须明确指向真实的 Python 3.12+ 可执行文件（`pythonPath`）。
5. **[非匹配夹具项] `research/core/check_temporal.mjs`**：需配合预先生成的含特定区间间隙的 `plan.json` 运行，不适用于通用合成 `amr-plan.json`。

## 3. 审计前冻结操作清单

- 所有更改仅存于四仓库的 `integration/visureach-ic01` 分支；`main` 与现有 Release 标签均原封不动。
- 请审计员以 [IC01_LOCKS.json](IC01_LOCKS.json) 与 `git ls-remote` 远端 SHA 为准复核交付物。
