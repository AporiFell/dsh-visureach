# IC-01 集成交付清单（INTEGRATION_MANIFEST）

本清单定义 **VisuReach Integrated Candidate 01（IC-01）** 四个协作仓库的精确分支状态、冻结来源提交、可安装包组件及验证门禁。

> 重要策略：所有成果均保存在各自独立候选分支 `integration/visureach-ic01` 上。**未经独立审计，不合入 `main`/正式分支，不发布正式 GitHub Release。**

## 1. 仓库与精确版本锁

版本锁文件见 [IC01_LOCKS.json](IC01_LOCKS.json)。

| 仓库 | 目标候选分支 | 基准冻结提交 | 当前上游/基线状态 | 核心交付角色 | 许可证 |
|---|---|---|---|---|---|
| `AporiFell/EvidenWeft` | `integration/visureach-ic01` | Stage 18 `6966b1980f04a566a1e9aa407c7de8a61a8b273a`；Stage 19 `0d82df20b56cfb677b93774154954e7bf9ba3628`；CR-07 `c92da96facd76a4f8a5f84da3b3780960e2957f2` | `04ba762e67653d9f7c240976332a364eb6fc52ba`（已推送并核验） | 统一正式视觉观察算法库 `evidenweft_runtime==0.1.0` | `Apache-2.0` |
| `AporiFell/PrediLoom` | `integration/visureach-ic01` | PL-04 `a69d0c2bfbd36f292172577686cfd21017431b7a` | `f55faec198cc1e58db686ce9d16d8aae61c3f1a3`（已推送并核验） | 纯 Python 标准库可选需求检索与动态权重核心 `prediloom` | `MIT` |
| `AporiFell/dsh-visureach` | `integration/visureach-ic01` | Stage 18 `b049a43312c9ee799ba8263cfb1cd8ba1767e9db`；Stage 19 `b2b67c0a24263f37cc690bda3d4c479ade2ef77b`；能力目录 `4b600cc0aa31244098024da4d2c570424f2acfec`；v0.6.0 `2f17ed1264834245d5c634ecf30baaf47f4996d4` | Stage D 代码已提交并核验为 `3c8caebdbe743260cbc34e30b822dcfec5de9d41`；最新以 `origin/integration/visureach-ic01` `HEAD` 为准 | DSH / MCP 插件 `@local/dsh-video-observer@0.7.0-rc.1`、工具接口与交付文档 | `Apache-2.0` |
| `AporiFell/EvidenWeft-Archive` | `integration/visureach-ic01` | Archive PR #1 `f11c0b1`；Archive PR #2 `39e5d7b` | `579735fbd1f5771f0db49a7485795496cb085043`（已推送并核验） | 历史研究实验工具、协议锁、脱敏汇总与可追溯 `PROVENANCE.json` | `Apache-2.0` |

## 2. 可运行组件清单

1. **EvidenWeft 算法库**（`EvidenWeft/evidenweft_runtime/`）
   - 包含 `clock.py`、`indexing.py`、`relations.py`、`dacf_amr.py`、`resampling.py`、`views.py`、`weights.py`、`capabilities.py` 与 CLI（`py -3 -m evidenweft_runtime capabilities`）。
   - 安装方式：`pip install -e <EvidenWeft-path>`（或设置 `EVIDENWEFT_PATH`）。
2. **PrediLoom 纯标准库组件**（`PrediLoom/prediloom/`）
   - 纯 Python 3.12+ 标准库实现（`model.py`、`search.py`、`uncertainty.py`、`retrieval.py`、`weights.py`、`disclosure.py`），零视觉库与网络依赖。
   - 在 PL-04 `a69d0c2` 基础上修复未知属性联合可满足性漏洞（`_has_joint_completion`），保证如同一未知属性在多条子句中被同时要求真与假时不遗留不可满足解。
   - 安装方式：`pip install -e <PrediLoom-path>`（或设置 `PREDILOOM_PATH`）。
3. **VisuReach 插件包**（`dsh-visureach/video_observer_offline060/`，`@local/dsh-video-observer@0.7.0-rc.1`）
   - 导出入口：`.`（`./index.js`，兼容经典 v0.6.0 与 `config.ic01: true`）、`./ic01`（`./ic01_plugin.js`，默认启用动态披露 + 静态回退）、`./mcp_stdio.js`（默认启用 `applyIc01` 37 工具静态暴露）。
   - `npm pack --dry-run` 已核验打包清单含 204 个文件（`local-dsh-video-observer-0.7.0-rc.1.tgz`，压缩体积 447.7 kB / 解压体积 1.5 MB），通过 `.npmignore` 排除 `__pycache__`、`.pyc` 与测试临时脚本。

## 3. 安装与卸载概要

- **源码目录直接加载**：在 DSH 中通过 **Plugins -> Add plugin** 或 `plugin_manager.install_bundle` 选择 `dsh-visureach/video_observer_offline060/`，或在 `video_observer_offline060/` 下执行 `npm pack` 生成 `.tgz` 后解压安装包目录。
- **运行依赖**：Node.js 24（含 `node:sqlite`）、Python 3.12+（验证环境为 Python 3.14.5，含 `numpy`、`opencv-python-headless`、`Pillow`）、`ffmpeg` 与 `ffprobe`。若非全局安装 Python 包，请配置 `EVIDENWEFT_PATH` / `PREDILOOM_PATH` 或保持仓库同级目录布局。
- **卸载**：在 DSH 中移除 `@local/dsh-video-observer` 插件条目标记，删除解压目录及用户显式配置的 `cacheDir` 即可，不残留全局系统服务或修改历史版本锁。

详细命令与参数见 [AGENT_USER_GUIDE.md](AGENT_USER_GUIDE.md)。
