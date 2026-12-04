# 回归测试报告（REGRESSION_REPORT）

本报告汇总 **IC-01 功能等价补全后** 各仓库在清洁虚拟环境（Windows Python 3.14.5 + built `.whl` / unpacked `.tgz`、Node v24.19.0 与 Windows DSH 主运行时 Node v24.21.0、FFmpeg 9.0.2）上的实测回归结果。所有运行均未调用付费模型；缺失私有素材或外部环境按实记录，未伪造任何结果。

## 1. 跨仓库回归汇总表

| 仓库与检查项 | 命令 | 结果 | 实测关键指标 / 说明 | 收据 / 日志 |
|---|---|---|---|---|
| **PrediLoom** 单元测试 | `python -B -m unittest discover -s tests -v`（清洁 `venv` 安装 `prediloom-0.4.0rc1` wheel） | **通过（39/39）** | `Ran 39 tests in 1.185s OK`，并完成 `4344 forms x 27 profiles` 独立可能世界审计 | [RELEASE_CANDIDATE_LOCK.json](../ic01-audit/RELEASE_CANDIDATE_LOCK.json) |
| **EvidenWeft** 统一运行时测试 | `python -B -m unittest discover -s tests -v`（清洁 `venv` 安装 `evidenweft_runtime-0.7.0rc1` wheel + 解包 `package/`） | **通过（5/5）** | `Ran 5 tests in 9.650s OK`，覆盖 Stage 18 Figure 1 空间侧车 `domains_by_pts`、CR-05 可选排序策略、CR-06 上下文重采样与动态权重、FFmpeg 9 `-vf` 兼容性 | — |
| **EvidenWeft-Archive** 归档校验 | `archive.py`（核验 120 项声明 `PROVENANCE.json` Git blob 与冻结源提交） | **通过（120/120）** | `total: 120, matching: 120` | [archive.json](../ic01-audit/results/archive.json) |
| **5 片冻结对照全量验证** | CR-04 (`micro`, `flash`, `parallax`, `boundary`) + CR-06 (`flat-interruption`) | **通过（825 帧 / 4,950 谓词）** | D1–D6 提名 PTS 集 30/30 全等、4950/4950 谓词真值一致；5 片 CR-07 `reference_mix` 完全一致；`micro` Figure 1 空间侧车 `136` 地址 / `PTS 1000=16` / `PTS 3800=6`、`E=78`；`parallax` `E=100`、`R1=1460`、`R0=195`（`R3/R4` 因本地 FFmpeg 9 / OpenCV 5.1 重编码差异为 `1455` vs `1454`） | [parity-5clip-summary.json](../ic01-audit/results/parity-5clip-summary.json) |
| **CR-05 & Figure 1/2 实测** | `cr04-d-micro` 通过解包 `@local/dsh-video-observer` 调用 `evidence_views` & `relation_figure2` | **通过** | CR-05 全部 7 项策略（`time:117`, `dimension:117`, `temporal_ranges:117`, `spatial:112`, `common_root:109`, `endpoints:113`, `combined:117`）与 `views.mjs` 逐项同序；`default` 保持不变；Figure 1 `PTS 1000` (`I=2, scoped_observations=16`)、`PTS 3800` (`I=1, scoped_observations=6`) | [figure-view-audit.json](../ic01-audit/results/figure-view-audit.json) |
| **VisuReach + DSH SDK + MCP 宿主闭环** | `node docs/ic01-audit/scripts/host.mjs`（解包 `.tgz` + `@deepseek-ai/dsh-tools@0.2.0-rc.2`） | **通过** | `A=7`, `B=38`, `C=40`（B/C 仅差 2 个需求工具）；真实 `ToolRuntime` 动态披露 `10 -> session isolated`；静态回退 `40`；AMR 时间细化 + `evidence_routes(amr_node_id)`；CR-07 `reference_sample` 零自动附图；CR-05 排序通过；跨接口同源 PTS 107 PNG 一致 | [host-results.json](../ic01-audit/results/host-results.json) |
| **真实 DSH ToolRuntime 静态回退** | `node docs/ic01-audit/scripts/sdk_fallback.mjs` | **通过（40/40）** | 实测 `supportsDynamicRegistration: false` 下真实注册全部 40 个工具 | [sdk-fallback.json](../ic01-audit/results/sdk-fallback.json) |
| **VisuReach IC-01 全流程 E2E** | `node video_observer_offline060/verify_ic01.mjs` | **通过（exit 0）** | 覆盖 Figure 1 `local_measurement`、AMR `time`/`space`/`nested` 细化、SQLite 持久化恢复、跨会话隔离、并发去重、`amrJournal: false` 内存回退、CR-05 视图、CR-07 `reference_sample`、信息需求检索与 `mcp_stdio.js` 40 工具 | — |
| **非空 D4 独立关闭验证** | `cr04-d-parallax` 关闭 `D4` 对照 | **通过（5 -> 0）** | `D4` 由 5 条归零，其余 5 维逐项完全不变 | — |
| **清洁包安装 / 卸载闭环** | `npm install/uninstall` `.tgz` + `pip wheel/install` `.whl`（无源码路径环境变量） | **通过** | 独立 prefix 安装、运行通过并完整卸载验证目录消失 | — |

## 2. 未通过、不适用与缺失私有资产清单（严格如实记录）

1. **17 段私有 B0 实拍视频回归**：检查本机 `D:\LLM`（仅含合成测试 `D:\LLM\video-exp\p228\synth\clip_A.mp4`、`clip_B.mp4`）未见 17 段历史私有 B0 原片及 `benchmark/` 标注基准文件，**未执行历史实拍回归，严禁伪造**。
2. **完整 `@deepseek-ai/dsh@0.2.0-rc.2` CLI tarball 全量安装与 Electron 桌面 GUI 拉起**：`host.mjs` 与 `sdk_fallback.mjs` 已于 Windows（含 DSH 主运行时 `node v24.21.0`）直接加载官方 `@deepseek-ai/dsh-tools@0.2.0-rc.2` / `dsh-scope@0.2.0-rc.2` / `cordis@4.0.5` 验证通过；完整 `@deepseek-ai/dsh@0.2.0-rc.2` npm/pnpm 安装在当前网络环境下超时未完成，且桌面 `dsh-primary-runtime` 内置 Python 3.12.14 仅预装 `numpy`/`Pillow` 而未含 `opencv-python-headless`（须通过 `pythonPath` 指向已装 `evidenweft-runtime`/`prediloom` 的 venv）。详细见 [REAL_HOST_STATUS.md](../ic01-audit/REAL_HOST_STATUS.md)。
3. **`cost.py` Windows 解码器包装说明**：在 Windows `CreateProcess` 下解析 `ffmpeg.exe` 不经过 `.cmd` 包装脚本，`invocations` 计数字段在 Windows 记为空字典，壁钟耗时（冷索引含关系 14.011s，热权重 0.384s，热 B 0.369s，稀疏 C 0.679s）仍完整采集于 [cost-results.json](../ic01-audit/results/cost-results.json)。
4. **付费模型调用次数**：本轮共 **0** 次真实付费模型调用（按任务要求先不调用付费模型，待后续真实 Agent 实验阶段执行）。
