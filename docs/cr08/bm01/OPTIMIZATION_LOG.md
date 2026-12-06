# VisuReach-BM01 定向优化台账 (OPTIMIZATION_LOG)

依据 `BENCHMARK_PROTOCOL.md` 第 5 节（原文第 12 节）防过拟合与优化优先级准则：
1. 先建立并冻结基线（Pilot Round 1 20 场已冻结：`total_peak_proxy_cny = 8.6767`）；
2. 优化顺序严格为：**工具契约 → 能力说明与发现 → 原图与测量引用 → 元数据组织 → 冗余输出 → 采样/检索缺陷 → 缓存与性能**；
3. **禁止针对封存测试集答案作任何特化**，不得修改竞争插件 `P1` / `P2` 算法，每次修复保留“修复前 vs 修复后”同源对照。

---

## 1. 基线冻结记录（Baseline V0 — Commit `c5e5ea8` / `f00a4b3` / `9e21208`）

- **时间**：2026-12-05
- **冻结依据**：第一层全 5 条件 `passed` + 第二层 Round 1（`T03, T04, T06, T08` × 5 条件 = 20 场，总计 `CNY 8.6767`）。
- **冻结期内禁止混改源码**：Round 1 全部轨迹均在未改动的锁定基线 `@local/dsh-video-observer@0.7.0-rc.1 (c5e5ea8)` 上产出。

---

## 2. 从 Round 1 可复现失败提炼的定向优化候选清单（尚未修改基线，待确认后实施与前后对照回归）

| 优先级 | 影响位置 | 可复现失败事实（来自 Round 1 回执） | 拟定通用修复（非任务特化） | 对应目标组件 |
|---|---|---|---|---|
| **P0-1** | `video_text_search` 工具返回值 | `T08__B`、`T08__C`（×2）共 3 次在无字幕/无音轨视频上抛出 **`value is not lossless JSON`** | `integration.js:392` 在 `result.items` 缺失时不输出 `unfiltered_items: undefined`（改用条件展开或 `...(result.items !== undefined ? { unfiltered_items: result.items } : {})`）。 | VisuReach (`dsh-visureach`) |
| **P0-2** | `evidence_crop` 越界错误处理 | `T04__B` 裁剪 `[80,430,1120,300]` 超出 `720px` 高时，Python 抛出未捕获 `ValueError` **exit-1 Traceback** | 在 `integration.js`（已知 `native_width × native_height`）前置校验裁剪范围并给出精确像素上限恢复提示，同时在 `evidence.py:212` 捕获 `ValueError` 返回结构化 `{"status": "failed", "reason": ...}`。 | VisuReach (`dsh-visureach`) |
| **P0-3** | `observation_record` 混合引用契约与报错 | `T06__B`（×3）、`T08__B`（×1）在 `claim_scope="visual"` 混引 `ev-*`+`derived-*`、或在 `measurement` 引 `ev-*` 时被拒且报错不指明违规 ID | 报错明确列出不允许该 scope 的具体 `evidence_id` 及其 `allowed_scopes`（如区分 `derived-* -> visual_region`、`vo-* -> measurement`），并评估 `visual_region` 子裁切跟随已交付父原图语义的契约合理性。 | VisuReach (`dsh-visureach`) |
| **P0-4** | `requirement_query`（PrediLoom）零启用率 | Condition C 在 4 场全自主测试共 162 次调用中 **`requirement_query` / `requirement_expand` 调用均为 0 次** | 检查并改进 `ic01_tools.js` 工具描述与 `observer_guide` / `catalog_search` 返回的能力路由指引，使需求-权重检索与高维工具分工清晰可发现，再做 `B vs C` 修复前后对照。 | VisuReach / PrediLoom（仅当实测需要） |
| **P1-1** | `frame_ocr` Windows 语言码兼容性 | `T03__B`（×2）传入常见 `"eng"` 后 `ocr_windows.ps1` 报错 `No matching Windows OCR language is installed` | 在 `evidence.py:139` 调用 `Windows.Media.Ocr` 前增加通用 ISO-639-2/Tesseract 标签到 BCP-47 映射（如 `"eng" -> "en-US"`, `"chi_sim" -> "zh-CN"`）。 | VisuReach (`dsh-visureach`) |
| **P1-2** | `amr_scope` 边界报错诊断 | `T08__B`、`T08__C` 传入 `[0, 240000]`（实际末帧 PTS `239800`/`239900`）时失败 | 在 `amr_scope` 越界报错的 Recovery 中直接附带该视频精确 `[first_pts, last_pts]`，避免试错。 | VisuReach (`dsh-visureach`) |
| **P2** | `video_open` 长片冷启动耗时 | 240s（2400 帧）视频在 `B/C` 冷开耗 `327–338s`、缓存 `~767 MB` | 在不降低多维命中精度前提下，剖分全源时钟冷建索耗时热点并独立留出对照。 | VisuReach / EvidenWeft |

*(注：第一批基础设施外围对 `P2 watch-skill` 所做的环境变量收窄、`RapidOCR` 随包权重预拷贝与 Python 3.14 主线程预热导入均位于实验协调器 [bm01_runner.py](file:///d:/agy/visureach-bm01/scripts/bm01_runner.py)，未改动任何竞争插件源码或采样/排序逻辑。)*


---

## 3. Round 1 后已落地定向工程修复与零付费验收汇总（Candidate V2 — Commit `20e586f`）

所有修改严格实施于独立克隆工作树 [dsh-visureach](file:///D:/vbm01/opt_src/dsh-visureach) 分支 `bm01/post-r1-opt`（基线 `c5e5ea8` 及 `D:\vbm01\runs\*`、`P1`、`P2` 与 `PrediLoom`/`EvidenWeft` 数学核零改动），打包安装至 `D:\vbm01\install\visureach-opt`。

| 编号 | 修改位置 | 修复措施 | 零付费 DSH 前后对照验证结果 | 详情报告 |
|---|---|---|---|---|
| **P0-1** | `integration.js` (`video_text_search`) | `result.items === undefined` 时省略 `unfiltered_items` 键（不输出 `undefined`） | 无音轨/字幕片不再抛出 `value is not lossless JSON`；正常返回 `status="unavailable"` 与 `result_ref` | [CONTRACT_FIX_REGRESSION_REPORT.md](file:///d:/agy/visureach-bm01/CONTRACT_FIX_REGRESSION_REPORT.md) |
| **P0-2** | `integration.js` (`evidence_crop`) + `python/evidence.py` | 调用 Python 前按 `probe.width × probe.height` 校验 `native_xywh` 边界并禁止静默裁框；Python 端优雅捕获 `ValueError` | 修复 `T04__B` 样式的 exit-1 Traceback；越界时给出精确边界与禁止静默裁剪声明 | 同上 |
| **P0-3** | `integration.js` (`observation_record`) | 在拒绝不匹配 `claim_scope` 时明确列出违规 `evidence_id`、`type` 及各自 `allowed_scopes` | 未放宽证据类型，清晰区分 `ev-*` (`visual`/`visual_region`)、`derived-*` (`visual_region`) 与 `vo-*` (`measurement`) | 同上 |
| **P1-1** | `python/ocr_windows.ps1` + `python/evidence.py` | 规范化 ISO-639-2/Tesseract 语言码（`eng→en-US`, `chi_sim→zh-Hans-CN` 等）并对 `[Windows.Media.Ocr]` 已安装语言生成结构化成功/失败载荷 | `language="eng"` 与 `"chi_sim"` 均成功在主机已安装 `en-US`/`zh-Hans-CN` 上返回识别框；未知语言 `zzz` 结构化返回 `installed_languages` | 同上 |
| **P1-2** | `amr_runtime.js` (`amr_scope` / `amr_refine`) | 越界错误与 `INVALID_PTS` 恢复提示附带真实 `[first_pts, last_pts]` 与节点 `(lo < pts < hi)` 界限 | `M02` 越界准确提示 `[0, 29960], 750 frames` 与 `0 < pts < 29960` | 同上 |
| **P0-4** | `ic01_plugin.js`, `capability_catalog.js/json`, `ic01_tools.js` | 落地会话级动态工具披露（`B_dynamic`: `38→8`, `C_dynamic`: `40→10`, Schema `-71%/-76%`）；`capability_catalog` 区分 `on_demand` 与不可用；`requirement_query` 返回 29 属性与 `capability_ids` + `TOOL_CAPABILITY` 精准 `activate_via` 桥接，保留强制性=false 与不支持动态注册时的 `static_fallback` (`40`) | `verify_ic01.mjs` 单测 (`20e586f`) 与真实 DSH `C_dynamic` 会话均全通：`requirement_query → observer_guide` 逐级解锁 `wave_query` 与 `amr_query`/`amr_scope` 且实际执行 `amr_scope` 成功 | [CAPABILITY_DISCOVERY_REPORT.md](file:///d:/agy/visureach-bm01/CAPABILITY_DISCOVERY_REPORT.md) |

---

## 4. 冷启动性能剖析与待决架构决策（无改动冻结核）

- 已完成 `M02`（`87.196s` / Peak RSS `1153.59 MB` / Disk `87.83 MB`）与 `M08`（`318.095s` / Peak RSS `3063.66 MB` / Disk `607.40 MB`）的逐阶段计时剖析（见 [COLD_START_PROFILE_REPORT.md](file:///d:/agy/visureach-bm01/COLD_START_PROFILE_REPORT.md)）。
- 最大三项热点集中在：`Figure 1 SpatialStudy` + 配准（`M08` 占 **`107.458s` / `33.8%`** 且生成 **`453.22 MiB`** `routes.json`）、`D1–D6 nominate`（`64.786s` / `20.4%`）以及全量点群 relation 拟合（`94.12s` / `29.6%`）；另存在 2 次重复 `probe_source` 与 1 次重复整片 `raster_stream` 解码。
- 原型等价性实测确认：**快速源绑定 (`1.339s`)** 保留全部 `2400/2400` 帧原片访问权；**按需范围计算 (`14.098s`)** 在 `M02` (`140/140` Spatial、`57/57` Relation) 与 `M08` (`109/109` Spatial、`311/311` Relation) 上实现 **100% 数值与来源等价**，加速 **`22.6×–237.5×`** 且未把未算区误标为不存在。

---

## 5. Round 2 独立留出测试与隔离实验预算建议（需用户批准后执行，当前额外付费 `0.0000`）

1. **已曝光回归集 vs 独立留出集界限**：`T03, T04, T06, T08` 已在 Round 1 完整复盘归因，[RUN_INDEX.md](file:///d:/agy/visureach-bm01/RUN_INDEX.md) 与 [bm01-lock-v2.json](file:///d:/agy/visureach-bm01/bm01-lock-v2.json) 已永久将其标为**已曝光回归集**，不计入独立留出。
2. **第一批建议执行方案（仅需审批额度内小规模启动）**：
   - **子批 A — 模型单变量隔离套件（14 个单轮短上下文臂，`I1 + I2 + I3 + V02 虹吸 I4a/I4b`）**：预估 **`CNY 0.50 – 0.90`**（硬上限 `CNY 1.20`，使用 [run_model_isolation.py](file:///d:/agy/visureach-bm01/scripts/run_model_isolation.py)）。
   - **子批 B — 优先独立留出 Round 2（`T05_relation_evolution`、`T07a_endpoints_active`、`T07b_endpoints_control`、`T09_real_bottle_flip`）**：
     - 先行最小对照（`4 题 × B-dynamic / C-dynamic / P1` = `12` 场）：按 Round 1 单场均值 `~CNY 0.43` 估算，约 **`CNY 4.50 – 6.20`**（可在 Round 1 已批额度尚余 `CNY 5.8233` 内跑完 10–12 场核心对比，或在补足 `~CNY 10.00` 额度后按需跑齐 `A/B-dyn/C-dyn/P1/P2` 全 20 场）。

---

## 6. CR-08 按需架构集成与无付费验收汇总（Candidate V3 — `bm01/cr08-integrated@4257d80`）

将上游 CR-08（`dsh-visureach@9a071da` / `1764586`，`EvidenWeft@f58ffda`，`PrediLoom@9e21208`）与本地 `bm01/post-r1-opt@20e586f` 合并至隔离分支 `bm01/cr08-integrated`（最终提交 `4257d80`），`EvidenWeft` 单独建立 Windows 修复分支 `bm01/cr08-win-fix@3661b42`，锁定信息见 [RELEASE_CANDIDATE_LOCK.json](file:///d:/agy/visureach-bm01/RELEASE_CANDIDATE_LOCK.json)：

| 编号 | 集成与新发现修复 | 根因与措施 | 报告链接 |
|---|---|---|---|
| **CR08-INT** | 合并 `9a071da` + `20e586f` (`4d2577a`) | 保留 P0-1..P0-4、P1-1..P1-2 与 PrediLoom↔动态能力桥，启用 `demand.js` 与共享根按需计算 | [CR08_INTEGRATION_REPORT.md](file:///d:/agy/visureach-bm01/CR08_INTEGRATION_REPORT.md) |
| **WIN-FSYNC** | `EvidenWeft` `demand.py:25` (`3661b42`) | Windows NTFS 上 `"rb"` 句柄调 `os.fsync` 报 `EBADF`，改为 `pending.open("r+b")` | [CR08_WINDOWS_REGRESSION_REPORT.md](file:///d:/agy/visureach-bm01/CR08_WINDOWS_REGRESSION_REPORT.md) |
| **DSH-JSON** | `navigation_links.js` (`bfeb5dc`) | 真实 `@deepseek-ai/dsh` 宿主中 `evidence_routes` 未传 `compare_to_pts` 时泄露 `nomination_comparison: undefined`，改为条件展开 | [CR08_WINDOWS_REGRESSION_REPORT.md](file:///d:/agy/visureach-bm01/CR08_WINDOWS_REGRESSION_REPORT.md) |
| **WIN-PIPE** | `index.js` `run()` (`c9268d3`) | 为 `child.stdout`/`child.stderr` 挂 `error` 监听，防止 Windows Node v24 pipe `ENOTCONN` 崩进程 | [CR08_INTEGRATION_REPORT.md](file:///d:/agy/visureach-bm01/CR08_INTEGRATION_REPORT.md) |
| **WIN-PATH** | `demand.js` + `index.js` (`4257d80`) | `resolveDemand` 保留 `native_cache_dir` 复用 `source/native`，且 `ffmpeg spawn` 使用短工作目录 `HERE` 避免 Windows >260 字符 `MAX_PATH` `ENOENT`（修复 `appearance_search` / `change_recheck`） | [CR08_REQUEST_REPLAY_REPORT.md](file:///d:/agy/visureach-bm01/CR08_REQUEST_REPLAY_REPORT.md) |
| **BENCH-PARITY** | `M02` (750f) & `M08` (2400f) A/B/C | `M08/C` 首原图延迟 `326.11s -> 2.07s`、`pre_full` `419.34s -> 156.56s`，全集合（含跨 30s 窗口 `E`、4 种再采样与动态权重）`missing=0, extra=0`；Round 1 8 场回放 `0/64,400` relation/wave 无需执行，CPU `-44.7%`、`M08` 峰值内存 `-50%~56%`、PNG 100% 一致 | [CR08_PERFORMANCE_COMPARISON.md](file:///d:/agy/visureach-bm01/CR08_PERFORMANCE_COMPARISON.md), [CR08_PARITY_REPORT.md](file:///d:/agy/visureach-bm01/CR08_PARITY_REPORT.md) |
