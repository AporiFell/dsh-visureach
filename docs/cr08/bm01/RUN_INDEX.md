# VisuReach-BM01 运行索引 (RUN_INDEX)

- 基准版本: `1.0.0`
- 已记录真实观察轨迹: **20**
- 尚未启动任务槽位: **31**（等待用户批准下一轮付费计划后按批执行）

## 1. 历史已曝光诊断案例（非留出评测）

| Case | Source SHA-256 | 目录 | 说明 |
|---|---|---|---|
| IC01 `siphon-sequence` (`V02`, A/B/C) | `a0abdbdaf90fbf9763317e321f0d42bcb6cd4092134db6e452a9ed58c9063362` | `D:/ic01n` | 已在 IC-01 中曝光，仅作诊断参考，不计入独立留出成绩 |

## 2. 本基准真实 Agent 轨迹

| Run ID | Task | Condition | State | Tools (Fail) | Images (Unique) | Wall (s) | Proxy CNY | Receipt |
|---|---|---|---|---:|---:|---:|---:|---|
| `T03_micro_transient__A` | `T03_micro_transient` | `A` | `completed` | 23 (0) | 87 (79) | 434.556 | 0.4749 | `D:\vbm01\runs\T03_micro_transient__A\sdk-receipts.jsonl` |
| `T03_micro_transient__B` | `T03_micro_transient` | `B` | `completed` | 48 (0) | 68 (63) | 571.032 | 0.5973 | `D:\vbm01\runs\T03_micro_transient__B\sdk-receipts.jsonl` |
| `T03_micro_transient__C` | `T03_micro_transient` | `C` | `completed` | 59 (0) | 41 (32) | 352.67 | 0.4727 | `D:\vbm01\runs\T03_micro_transient__C\sdk-receipts.jsonl` |
| `T03_micro_transient__P1` | `T03_micro_transient` | `P1` | `completed` | 37 (2) | 34 (32) | 213.533 | 0.2977 | `D:\vbm01\runs\T03_micro_transient__P1\sdk-receipts.jsonl` |
| `T03_micro_transient__P2` | `T03_micro_transient` | `P2` | `completed` | 19 (0) | 25 (18) | 161.006 | 0.2845 | `D:\vbm01\runs\T03_micro_transient__P2\sdk-receipts.jsonl` |
| `T04_before_after_occlusion__A` | `T04_before_after_occlusion` | `A` | `completed` | 20 (1) | 75 (66) | 241.162 | 0.3780 | `D:\vbm01\runs\T04_before_after_occlusion__A\sdk-receipts.jsonl` |
| `T04_before_after_occlusion__B` | `T04_before_after_occlusion` | `B` | `completed` | 34 (1) | 71 (61) | 378.262 | 0.6593 | `D:\vbm01\runs\T04_before_after_occlusion__B\sdk-receipts.jsonl` |
| `T04_before_after_occlusion__C` | `T04_before_after_occlusion` | `C` | `completed` | 29 (0) | 54 (52) | 377.236 | 0.4594 | `D:\vbm01\runs\T04_before_after_occlusion__C\sdk-receipts.jsonl` |
| `T04_before_after_occlusion__P1` | `T04_before_after_occlusion` | `P1` | `completed` | 19 (0) | 16 (16) | 232.351 | 0.3932 | `D:\vbm01\runs\T04_before_after_occlusion__P1\sdk-receipts.jsonl` |
| `T04_before_after_occlusion__P2` | `T04_before_after_occlusion` | `P2` | `completed` | 16 (0) | 29 (21) | 224.969 | 0.2995 | `D:\vbm01\runs\T04_before_after_occlusion__P2\sdk-receipts.jsonl` |
| `T06_pan_vs_local__A` | `T06_pan_vs_local` | `A` | `incomplete` | 17 (1) | 66 (62) | 165.617 | 0.2195 | `D:\vbm01\runs\T06_pan_vs_local__A\sdk-receipts.jsonl` |
| `T06_pan_vs_local__B` | `T06_pan_vs_local` | `B` | `completed` | 52 (4) | 80 (70) | 433.023 | 0.7486 | `D:\vbm01\runs\T06_pan_vs_local__B\sdk-receipts.jsonl` |
| `T06_pan_vs_local__C` | `T06_pan_vs_local` | `C` | `completed` | 27 (0) | 76 (73) | 350.439 | 0.5253 | `D:\vbm01\runs\T06_pan_vs_local__C\sdk-receipts.jsonl` |
| `T06_pan_vs_local__P1` | `T06_pan_vs_local` | `P1` | `completed` | 35 (1) | 32 (32) | 335.269 | 0.5366 | `D:\vbm01\runs\T06_pan_vs_local__P1\sdk-receipts.jsonl` |
| `T06_pan_vs_local__P2` | `T06_pan_vs_local` | `P2` | `completed` | 19 (1) | 40 (20) | 315.332 | 0.3201 | `D:\vbm01\runs\T06_pan_vs_local__P2\sdk-receipts.jsonl` |
| `T08_long_localization__A` | `T08_long_localization` | `A` | `completed` | 27 (0) | 164 (154) | 602.637 | 0.5075 | `D:\vbm01\runs\T08_long_localization__A\sdk-receipts.jsonl` |
| `T08_long_localization__B` | `T08_long_localization` | `B` | `completed` | 69 (4) | 42 (42) | 892.613 | 0.6954 | `D:\vbm01\runs\T08_long_localization__B\sdk-receipts.jsonl` |
| `T08_long_localization__C` | `T08_long_localization` | `C` | `completed` | 47 (7) | 89 (79) | 758.201 | 0.4257 | `D:\vbm01\runs\T08_long_localization__C\sdk-receipts.jsonl` |
| `T08_long_localization__P1` | `T08_long_localization` | `P1` | `completed` | 15 (1) | 12 (12) | 134.73 | 0.1967 | `D:\vbm01\runs\T08_long_localization__P1\sdk-receipts.jsonl` |
| `T08_long_localization__P2` | `T08_long_localization` | `P2` | `completed` | 13 (0) | 25 (21) | 174.984 | 0.1849 | `D:\vbm01\runs\T08_long_localization__P2\sdk-receipts.jsonl` |

*(注：以上已完成之 `T03_micro_transient`, `T04_before_after_occlusion`, `T06_pan_vs_local`, `T08_long_localization` 四项任务已于 Round 1 完整复盘归因与缺陷定位，后续仅作**已曝光回归集**使用，不冒充独立留出评测。)*

## 3. 待执行任务槽位与 Round 2 留出计划

| Task | Set Role / Priority | Pending Conditions |
|---|---|---|
| `T01_static_readout` | 后续独立留出 (Held-Out Backlog) | A, B, C, P1, P2 |
| `T02_corner_indicator` | 后续独立留出 (Held-Out Backlog) | A, B, C, P1, P2 |
| `T05_relation_evolution` | **Round 2 优先独立留出 (Held-Out Priority)** | A, B, C, P1, P2 |
| `T06_pan_vs_local` | 已曝光回归集 (Exposed R1 Regression) | A |
| `T07a_endpoints_active` | **Round 2 优先独立留出 (Held-Out Priority)** | A, B, C, P1, P2 |
| `T07b_endpoints_control` | **Round 2 优先独立留出 (Held-Out Priority)** | A, B, C, P1, P2 |
| `T09_real_bottle_flip` | **Round 2 优先独立留出 (Held-Out Priority)** | A, B, C, P1, P2 |

## 4. 无付费 CR-08 集成验收、离线性能对照与 Round 1 重放索引 (`paid_model_calls = 0`)

- **候选锁定文件**：[RELEASE_CANDIDATE_LOCK.json](file:///d:/agy/visureach-bm01/RELEASE_CANDIDATE_LOCK.json)（VisuReach `bm01/cr08-integrated@4257d80`，EvidenWeft `bm01/cr08-win-fix@3661b42`，PrediLoom `9e21208`）
- **Windows DSH 5 模式离线验收**：[dsh_windows_verify.json](file:///D:/vbm01/cr08_accept/dsh_windows_verify.json)（`C_dynamic_full_accept`, `B_dynamic`, `C_static`, `C_dynamic_fallback`, `explicit_full`） → [CR08_WINDOWS_REGRESSION_REPORT.md](file:///d:/agy/visureach-bm01/CR08_WINDOWS_REGRESSION_REPORT.md)
- **`M02` / `M08` A/B/C 序列 Benchmark 与严格等价性**：[benchmark_and_parity.json](file:///D:/vbm01/cr08_benchmark/benchmark_and_parity.json)、[M02 parity](file:///D:/vbm01/cr08_benchmark/M02/parity.json)、[M08 parity](file:///D:/vbm01/cr08_benchmark/M08/parity.json) → [CR08_PERFORMANCE_COMPARISON.md](file:///d:/agy/visureach-bm01/CR08_PERFORMANCE_COMPARISON.md), [CR08_PARITY_REPORT.md](file:///d:/agy/visureach-bm01/CR08_PARITY_REPORT.md)
- **Round 1 B/C 8 场全轨迹离线重放**：[replay_summary.json](file:///D:/vbm01/cr08_replay/replay_summary.json)（`365` 工具调用，0 次付费模型请求） → [CR08_REQUEST_REPLAY_REPORT.md](file:///d:/agy/visureach-bm01/CR08_REQUEST_REPLAY_REPORT.md)
