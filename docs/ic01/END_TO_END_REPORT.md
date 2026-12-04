# 端到端工程验收报告（END_TO_END_REPORT）

本报告记录 Stage E 完整工程验收的执行路径、实测日志及阶段要求逐项核对结果。所有工具调用均为本地真实运行时（Node.js 24 + Python 3.14 + NumPy/OpenCV/Pillow + FFmpeg/FFprobe），**未使用任何付费大模型，亦不宣称任何模型理解指标提升**。

## 1. 实测端到端闭环日志

- **验收脚本**：[verify_ic01.mjs](../../video_observer_offline060/verify_ic01.mjs)
- **验收日志**：[visureach_e2e.log](logs/visureach_e2e.log)
- **最小示例**：[minimal_observation_example.mjs](examples/minimal_observation_example.mjs) -> [minimal_example.log](logs/minimal_example.log)

实测输出核心指标（[visureach_e2e.log](logs/visureach_e2e.log)）：
- `passed`: `true`
- `video_sha256`: `df7e1f835c5012dd71902016d849d7756c1f7ed29f17981263bfc35eaa8f25e8`
- `time_base`: `1/1000`
- `dynamic_initial_tools`: `10`（`static_fallback_tools`: `37`，`mcp_tools`: `37`）
- `local_relation_routes`: `4`
- `explicit_image_attachments`: `4`（仅来自显式 `delivery_request` 与 `source_resample`）
- `metadata_auto_attachments`: `0`
- `e2e_evidence_count`: `4`

## 2. Stage E 全项核对结果

| 验收项目 | 核验方式与实测证据 | 状态 |
|---|---|---|
| **1. 同源 SHA、PTS 与 `time_base`** | `video_open` 与 `manifest.json` 校验真实源视频 SHA-256、`time_base=1/1000` 及真实整数源 PTS。 | **通过** |
| **2. 原始图片真实交付** | `delivery_request`（按目录 PTS）与 `source_resample`（按时间区间 `0.2–1.2s, count=2`）解码原生 PNG，并通过 `attachments.saveImage` 核对真实字节大小与 PNG 宽高。 | **通过** |
| **3. 非目录原图合法访问** | 通过 `source_resample` 重解码目录稀疏区间的真实源帧并签发独立 `evidence_id`；支持任意合法源 PTS 访问。 | **通过** |
| **4. 独立维度关闭及回归** | 单独配置 `disabledDimensions: ['D1']` 启动新宿主实例，`video_open` 返回中 `nominations_by_dimension` 不再包含 `D1:`，其余维度正常运行；经典 `research/capability_directory/check.mjs` 全部通过。 | **通过** |
| **5. 理论属性与动态权重分离** | `requirement_query` 返回结构中独立保存 `theoretical_support`（理论支持）与 `weights`（外部实测计数），动态权重绝不改写理论匹配资格。 | **通过** |
| **6. 空结果和未知处理** | `requirement_query` 传入同一未知属性 `physical_identity` 同时要求 `yes` 与 `no` 返回 `options.length === 0`；允许 `unknown` 与 `not_needed` 并保留 `n=0 -> None`。 | **通过** |
| **7. 实际再采样上下文（A -> B）** | `context_resample` 在前序结果（`D2` 上下文 A）基础上重测 `D3`（`max_gap_s=0.15`），返回 `fallback_available: true`、同源 `source_sha256`，且保留原始证据不触发附图。 | **通过** |
| **8. 跨帧计算根与关系作用域** | `evidence_routes(channel='local_relation')` 与 `evidence_views(view='all')` 返回基于实际计算根与局部作用域的关系路线（`local_relation_routes=4`），`amr_scope` 返回作用域计算引用。 | **通过** |
| **9. PrediLoom 完整候选保留** | `requirement_query` 保留 `compatible.length >= 2`，排除项被精确剔除，不将排序变成强制单一推荐；渐进句柄拒绝跨会话 (`agentB`) 越权展开。 | **通过** |
| **10. 会话隔离** | 在同一动态宿主创建 `agentA` 与 `agentB`：在 `agentA` 调用 `observer_guide` 解锁 `evidence_views`/`context_resample`/`amr_scope` 后，`agentB` 可见集合保持仅初始 10 工具，`evidence_views` 等仍不可见，且 `agentB` 无法展开 `agentA` 的需求句柄。 | **通过** |
| **11. 缓存和版本一致性** | 以相同 `cacheDir` 第二次调用 `video_open` 返回 `reused_index: true`；`mcp_stdio.js` 返回锁定版本号 `0.7.0-ic01`。 | **通过** |
| **12. 静态与动态披露** | 支持 `ScopedLayers` 时初始暴露 10 个核心自主工具并随 `observer_guide` 动态增量注册；配置 `supportsDynamicRegistration: false` 或使用标准 `mcp_stdio.js` 时自动合法回退为 37 工具静态模式。 | **通过** |
| **13. 零自动附件** | 所有元数据工具（`video_open`、`catalog_search`、`wave_query`、`requirement_query`、`requirement_expand`、`evidence_views`、`context_resample`、`amr_scope`、`evidence_routes`、`observer_guide`、`observation_coverage`、`evidence_list`、`observation_record`、`claim_verify`）全程产出 **0 张**自动图像附件；仅 `delivery_request` / `source_resample` 增加显式附件计数（`4` 张）。 | **通过** |
| **14. 原有功能回归** | `claim_verify` 重解码引用帧核对原图并返回 `source_integrity: 'verified'` 与 `semantic_support: 'requires_independent_review'`；`research/{capability_directory,amr,stage18}/check.mjs` 与 `PrediLoom` 38 项、`EvidenWeft` 3 项测试全部通过。 | **通过** |

## 3. 未完成及受限项目说明

- **缺失私有真实视频**：`BWI-01`、`Stage 13/14` 冻结实拍视频及 `Stage 19` 真实模型会话原片与附件不公开且不在本地仓库中，上述基准未能在真实私有样本上复跑（不可且未伪造）。
- **真机 DSH Host 与真实多模态 Agent 评估**：`@deepseek-ai/dsh-tools` 宿主机外二进制不在本机；本轮严格遵守原则未调用付费大模型，因此真机多轮 Agent 理解收益仍标记为**待真实宿主审计验证**（`DACF`、动态权重排序及分离参照策略亦因此在 `CAPABILITY_STATUS.md` 中明确标为 `experimental`）。
