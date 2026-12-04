# 仓库整理报告（REPOSITORY_ORGANIZATION_REPORT）

本报告总结 IC-01 阶段 A 对 **EvidenWeft**、**EvidenWeft-Archive**、**PrediLoom** 与 **dsh-visureach** 的整理工作、归档边界与历史追溯保障。

## 1. 整理原则与结果概览

1. **完整清单先行**：逐项登记全库研究阶段、实现位置与版本、研究用途、已验证能力、已知限制、实际测试、运行依赖、正式运行时归属、可选实验归属及历史归档归属，汇总于 [RESEARCH_INVENTORY.md](../../RESEARCH_INVENTORY.md)（同时存放于 `EvidenWeft`、`EvidenWeft-Archive` 与 `dsh-visureach`）。
2. **禁止粗暴合并全部研究分支**：保留各仓库已有 `main`、Tag 与历史研究分支，仅在各自独立候选分支 `integration/visureach-ic01` 上完成整理与集成，避免未审计代码进入正式主干。
3. **正式运行时与历史归档清晰分离**：
   - 将 `EvidenWeft` 工作区内的历史 `research/` 目录（`cloud-cr02` 至 `cloud-cr07`、`stage18`、`stage19` 工具脚本、协议锁与脱敏统计 `results/holdout-aggregate.json` / `cloud-cr07/results/regression.json`）迁移至 `EvidenWeft-Archive/research/`（`579735f`）。
   - 同时保留 `EvidenWeft` 根目录既有正式模块 `p1/`、`vendor/`、`benchmark/`、`p224_research/`（`mcp_server.py` 轻量 MCP）、Stage 18 正式基础能力（全源扫描、D1–D6、R0/R3/R4、E、图 1/2），并在新包 `evidenweft_runtime/` 下组织正式统一运行时。
   - **所有 120 项 `git_blob` 溯源哈希**：`EvidenWeft-Archive` 中以 `PROVENANCE.json` 记录原文件来自 `EvidenWeft` 提交 `0d82df2` 与 `c92da96` 的精确 Git blob SHA-1，已全部核对 120/120 一致。
4. **隐私与二进制清理边界**：
   - 归档迁移过程通过工具检查排除 `.png` 原图、`.json.gz` 大结果集、`.csv`、真实私有视频及原始模型/测试日志，确保 `EvidenWeft-Archive` 中仅保留测试工具、协议校验脚本与脱敏 aggregate JSON。
   - `.gitattributes` 统一 `*.py`/`*.sh`/`*.mjs`/`*.md`/`*.json`/`LICENSE` 等文本为 LF，`video_observer_offline060/.npmignore` 排除 `__pycache__` 与 `*.pyc`。
5. **许可证与版权声明**：
   - `EvidenWeft`、`EvidenWeft-Archive`、`dsh-visureach` 均保留既有 `Apache-2.0` 许可证及版权说明。
   - `PrediLoom` 已按先期清理补充并保留标准 `MIT` 许可证（[LICENSE](https://github.com/AporiFell/PrediLoom/blob/integration/visureach-ic01/LICENSE)）。

## 2. 各仓库文档更新清单

- **`EvidenWeft-Archive`（`579735f`）**：更新 `README.md`、`INDEX.md`、`research/README.md`，新增根目录 `RESEARCH_INVENTORY.md`、`.gitattributes`、`.gitignore`。
- **`PrediLoom`（`f55faec`）**：更新 `README.md`、`RESEARCH_STATUS.md`、`docs/pl04/PL04_REPORT.md`、`docs/pl04/REQUIREMENT_FORM_GUIDE.md`（修正所有数学符号与表格显示，补充阶段 B 联合可满足性修复说明）；既有 `PL-01..PL-03` 协议锁与冻结数据保持原样。
- **`EvidenWeft`（`04ba762`）**：移除已迁移的冗余 `research/` 副本，新增 `pyproject.toml`、`evidenweft_runtime/`、`tests/test_unified_runtime.py`、`RESEARCH_INVENTORY.md`，更新 `README.md` 与 `ARCHITECTURE_STATUS.md`。
- **`dsh-visureach`（`integration/visureach-ic01`）**：更新根 `README.md`、`video_observer_offline060/README.md`、`docs/ALGORITHM_BINDING.md`，新增 `RESEARCH_INVENTORY.md` 与 `docs/ic01/` 全套集成交付文档。
