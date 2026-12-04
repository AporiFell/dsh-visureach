# 回归测试报告（REGRESSION_REPORT）

本报告汇总 **IC-01** 各仓库实测回归结果与日志路径。所有运行均于本地无付费模型环境下完成；需要私有真实视频或 POSIX 专有接口的历史脚本按实记录，未伪造缺失数据。

## 1. 跨仓库回归汇总表

| 仓库与检查项 | 命令 | 结果 | 实测关键指标 / 说明 | 日志链接 |
|---|---|---|---|---|
| **PrediLoom** 单元测试 | `py -3 -m unittest discover -s tests -v` | **通过（38/38）** | `Ran 38 tests in 0.712s OK`，含新增 `test_joint_unsatisfiability_over_unknown_attributes_is_rejected` 与 PL-01..04 全套测试 | [prediloom_unittest.log](logs/prediloom_unittest.log) |
| **PrediLoom** 独立示例 | `examples/{minimal_identification,requirement_retrieval,cr06_cr07_adapter}.py` | **通过（3/3）** | `CR-06/CR-07 adapter parity verified: 12 tasks, 62 compatible, compact=22965B vs full=49151B`；`n=0` 保留 `None` | — |
| **EvidenWeft** 统一运行时测试 | `py -3 -m unittest discover -s tests -v` | **通过（3/3）** | `Ran 3 tests in 7.831s OK`，覆盖 `stable` vs `experimental` 区分、全源真时钟与关闭 `D1`、`R0/R3/R4/E`、只读多视图、`DACF`/`AMR`、稀疏 `context_resample`、`compute_attribute_weight(n=0)->None` | [evidenweft_unittest.log](logs/evidenweft_unittest.log) |
| **EvidenWeft** 能力清单 CLI | `py -3 -m evidenweft_runtime capabilities` | **通过（exit 0）** | 精确输出 13 项运行时能力（10 项 `stable`，3 项 `experimental`） | [evidenweft_capabilities.json](logs/evidenweft_capabilities.json) |
| **EvidenWeft** B0 全集基准 | `py -3 benchmark/verify.py` | **未运行（缺少私有视频）** | CLI 参数 `--root/--repeated/--ablations/--checkpoint` 指向本地未公开的 17 片 BWI-01/B0 私有视频与基线文件 | [evidenweft_b0_verify.log](logs/evidenweft_b0_verify.log) |
| **EvidenWeft-Archive** 归档校验 | CR-01 `protocol.py verify` + `test_fixture.py`；CR-03 `protocol.py verify`；CR-06 `test_protocol.py` | **通过** | CR-01 协议锁通过、`test_fixture.py` 4/4；CR-03 校验哈希 `3fddce...`；CR-06 4/4；`PROVENANCE.json` 120/120 blob 哈希核验通过 | [ewa_checks.log](logs/ewa_checks.log) |
| **VisuReach** 能力目录综合回归 | `node research/capability_directory/check.mjs` | **通过（exit 0）** | `formal_tools: 32`, `stage18_d_amr_tools: 34`, `directory_static_d_tools: 34`, `directory_dynamic_initial_tools: 8`, `capabilities_in_manifest: 45`, `tools_in_manifest: 39`, `metadata_image_attachments: 0`, `explicit_image_attachments: 5`, `real_dsh_tools_verified: false` | [visureach_directory_regression.log](logs/visureach_directory_regression.log) |
| **VisuReach** AMR 历史回归 | `node research/amr/check.mjs <synthetic.mp4>` | **通过（exit 0）** | 在合成视频上验证时空嵌套 `amr_refine`、作用域隔离、缓存恢复、零自动附图及 `A0` 无 AMR 控件原图一致性 | [visureach_amr_regression.json](logs/visureach_amr_regression.json) |
| **VisuReach** Stage 18 宿主回归 | `node research/stage18/check.mjs <stage18-bundle>` | **通过（exit 0）** | 验证模式 `A/B/C/D` 及发布版 `v0.6.0` 对同一真源地址返回一致原生图像、`bundle binding changed` 拒绝、`metadata_images: 0` | [visureach_stage18_regression.json](logs/visureach_stage18_regression.json) |
| **VisuReach** IC-01 E2E 闭环 | `node video_observer_offline060/verify_ic01.mjs` | **通过（exit 0）** | 验证动态/静态/MCP stdio 全流程（见 `END_TO_END_REPORT.md`） | [visureach_e2e.log](logs/visureach_e2e.log) |
| **VisuReach** 最小可复现示例 | `node docs/ic01/examples/minimal_observation_example.mjs` | **通过（exit 0）** | 端到端完整观察 37 工具流程、零自动附图与 `source_integrity: verified` | [minimal_example.log](logs/minimal_example.log) |

## 2. 未通过、不适用与缺失私有资产清单（严格如实记录）

1. **`research/core/check_temporal.mjs`**：以目录回归产物 `amr-plan.json` 直接传入时在 `assert.ok(gap)` 退出 `1`（因其期待事先写入了特定空白区段的测试夹具，未造假跳过）。
2. **`research/core/check_revision.mjs`、`research/stage19/check_profiles.mjs`、`research/dimensions/check*.mjs`、`research/roi/check.mjs`**：绑定私有实拍视频（如 `robot` PTS `114176/114688`、`led` PTS `579/666`、`pour` 冻结 SHA）与离线研究包，仓库中不包含这些私有原片，**未予伪造，标为待持片环境补跑**。
3. **`EvidenWeft-Archive` 内 `cr02`/`cr03` `runner.py` 与 `cr07` `test_protocol.py`**：`cr02`/`cr03` `runner.py` 依赖 POSIX `resource` 模块（Windows 宿主机不适用）；`cr07` `test_protocol.py` 读取归档中依隐私规则排除的 `.json.gz` 行数据目录，在仓库根目录独立环境下无法直接读取。
4. **真机 DSH Host（`@deepseek-ai/dsh-tools`）验证**：本地环境通过内存作用域模拟宿主 `ScopedLayers` 与独立 `mcp_stdio.js` JSON-RPC 实测，**未在商业/线上真实 DSH 二进制宿主内实连模型运行**（`real_dsh_tools_verified: false`）。
