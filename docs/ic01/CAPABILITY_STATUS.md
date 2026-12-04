# 能力状态与工具目录（CAPABILITY_STATUS）

本清单以真实代码实现、`host.mjs` 与 `mcp_stdio.js` (`tools/list`) 实测结果为依据，区分 **稳定正式能力（`stable`）** 与 **可选实验能力（`experimental`，尚待真实 Agent 长程理解验证）**，并列出全部 40 个集成工具（A 臂 7、B 臂 38、C 臂 40）及其适用条件。

## 1. `evidenweft_runtime` 核心算法能力状态（来自 `evidenweft_runtime capabilities`）

| 能力 ID | 状态 | 是否待真机 Agent 验证 | 摘要与边界说明 |
|---|---|---|---|
| `full_source_clock` | `stable` | 否 | `ffprobe`/`ffmpeg` 真时钟探测、SHA-256 绑定与原片直通解码；依赖单调源 PTS 与有效容器时长。 |
| `d1_d6_nomination` | `stable` | 否 | 全源或采样池 D1–D6 独立提名与单维度关闭开关；关闭某维不影响其他维结果。 |
| `r0_local_pair` | `stable` | 否 | CR-01 近跨度两点距离变化测量（扣除静态中位数平移）；仅度量图像平面两点，不证明物理身份。 |
| `r3_coherent_group` | `stable` | 否 | CR-02 LK/SIFT 运动连贯分组聚类与图像平面相对运动；物理对象身份保持 `unknown`。 |
| `r4_validated_reference` | `stable` | 否 | CR-02 留出验证背景参照补偿；不满足覆/误门槛时保持未解并保留图像平面回退。 |
| `e_discrete_evolution` | `stable` | 否 | CR-03 共享真实 PTS 下由中间帧像素/点见证的离散关系演化；未观测中间连续性保留 `unknown`。 |
| `figure1_figure2_links` | `stable` | 否 | 绑定同源时钟的 Figure 1 Stage 18 空间侧车（`SpatialStudy`/`domains_by_pts`）与 Figure 2 测量联系，元数据绝不自动附图。 |
| `context_resampling` | `stable` | 否 | CR-06 跨维、`max_gap_s` 稀疏重算及原片范围重测，保留 A 上下文、`None` 未知态与回退入口。 |
| `multi_view_projection` | `stable` | 否 | CR-05 只读多视图索引投影（含 `default` 及显式可选 `strategy='cr05_*'` 历史排序），零图像成本。 |
| `amr_scope_refinement` | `stable` | 否 | 完整 Stage 18 AMR 层次树（`amr_query` / `amr_refine` / `amr_scope` / `evidence_routes(amr_node_id)`），含时间/空间/嵌套细化、子范围实测、SQLite WAL 持久化、作用域隔离与内存回退，零自动附图。 |
| `dacf_gap_advisor` | **`experimental`** | **是** | DACF 累积 MAD 盲区间建议，易受显著干扰物影响或漏掉极短瞬变；仅作可选建议，不得强制执行。 |
| `dynamic_weight_ranking` | **`experimental`** | **是** | CR-06/CR-07 去重独立根动态权重与强 Kleene 三值合成（`n=0 -> None`）；不修改理论匹配真值。 |
| `separated_reference_mix` | **`experimental`** | **是** | CR-07 围绕变化中心的分离前后对照取样（已接入可选 `reference_sample` 入口）；尚待真实 Agent 长程理解验证。 |

## 2. 全部 40 个实际工具清单与适用条件（实测于 `mcp_stdio.js` `tools/list` & `host.mjs`）

动态模式下初始注册 10 个核心自主工具（标 `*`），其余 30 个经 `observer_guide` 按需解锁；静态回退与 `mcp_stdio.js` (Condition C) 直接注册全部 40 个（Condition B 注册 38 个，仅不含 `requirement_query` 与 `requirement_expand`；Condition A 注册 7 个）。

| # | 工具名 | 必填参数 | 交付图像 | 适用条件与行为约束 |
|---|---|---|---|---|
| 1 | `observer_guide` * | `[]` | 否 | 渐进式发现能力树（6 分支）及按需解锁扩展工具；在支持 `ScopedLayers` 时按会话增量注册。 |
| 2 | `video_open` * | `path` | 否 | 按 `video_sha256` 打开并缓存本地视频（IC-01 自动建立全源时钟与 `routes.json`），绑定当前会话。 |
| 3 | `observation_goal` * | `[]` | 否 | 登记或读取会话观察目标；未设目标前 `delivery_request` / `source_resample` 拒绝出图。 |
| 4 | `catalog_search` * | `[]` | 否 | 查询目录中候选帧时间、PTS、维度及未观察间隙（IC-01 全源模式下可按源时钟枚举）。 |
| 5 | `observation_coverage` * | `[]` | 否 | 按时间与缩放维度汇报后台扫描、目录提名与本会话实际接收原图覆盖，不设上限、不计算全片未看比。 |
| 6 | `delivery_request` * | `reason` | **原生原图 PNG** | 必须传 `observation_goal` 后且模型路线支持 `image` 时方可执行；按目录 `frame_id` 或合法整数源 `pts` 送出原图并签发 `evidence_id`。 |
| 7 | `source_resample` * | `start, end, reason` | **原生原图 PNG** | 在索引过稀或需要中间区间时直接重解码真实源帧送图并支持游标分页，需先设 `observation_goal`。 |
| 8 | `evidence_list` * | `[]` | 否 | 列出本会话、本源视频已真实收到的 `evidence_id`、PTS 与来源事件。 |
| 9 | `requirement_query` * | `[]` | 否 | 可选调用 `PrediLoom` PL-04 结构化需求表检索（支持开片前理论检索及开片后实测权重）；绝不强制填写。 |
| 10 | `requirement_expand` * | `handle` | 否 | 展开 `requirement_query` 返回的作用域绑定句柄；自动校验 `scope_id`、`data_version` 与排除集合。 |
| 11 | `wave_query` | `[]` | 否 | 检索相邻帧信号上升/下降/平台、关系特征变化及未观察间隙线索，不作为结论依据。 |
| 12 | `evidence_detail` | `result_ref` | 否 | 分页无损读取已保存大结果的任意 JSON 字段路径，无累计次数限制。 |
| 13 | `evidence_reference` | `ids` | 否 | 查看任意 `evidence_id`（原图、派生裁切、外部测量）类型、父原图及合法支撑范围。 |
| 14 | `relation_figure2` | `pts` | 否 | 检查 Figure 1 区域信息与 Figure 2 图像平面测量关系；重读源帧须基于真实交付回执。 |
| 15 | `change_triggers` | `[]` | 否 | 查询 P2-17 比较链产生的时间变化触发点及弃权记录。 |
| 16 | `change_recheck` | `trigger_result_ref, trigger_id, start, end, fps` | 否 | 针对特定 P2-17 触发点对原片按自选密度重算局部测量（不自动出图）。 |
| 17 | `appearance_search` | `pts` | 否 | 在指定范围按空间外观对应关系匹配目录锚点，不做跨帧身份闭合。 |
| 18 | `evidence_search` | `[]` | 否 | 按根 `root`、维度、`region`、2D `relationship` 或 `role` 检索目录提名元数据。 |
| 19 | `evidence_graph` | `frame_id` | 否 | 沿图 1/图 2 邻接比较与共享根导航，所有边均保留局部作用域标签。 |
| 20 | `change_search` | `[]` | 否 | 按时间/维度搜索局部变化、2D 视角偏移及未决间隔。 |
| 21 | `visual_compare` | `pts_a, pts_b` | 否 | 计算两精确源 PTS 的 SIFT/配准残差/画质/光度对比；仅产出 2D 测量，不断言物体身份。 |
| 22 | `semantic_search` | `query` | 否 | 可选本地 CLIP 文本语义检索（需配置 `semanticAssets` 含 `text.onnx`/`vision.onnx`/`tokenizer.json`）。 |
| 23 | `frame_ocr` | `pts` | 否 | 对单帧原位调用 Tesseract / Windows OCR（定时文本元数据，不可替代原图视觉核验）。 |
| 24 | `video_text_search` | `channel` | 否 | 检索内嵌字幕或可选本地 Whisper ASR（与视觉证据严格隔离标注来源）。 |
| 25 | `observation_record` | `action` | 否 | 新增、列出或修订不可变观察记录；`kind='direct'` 必须引用本会话同源真实 `evidence_ids` 且通过范围检查。 |
| 26 | `claim_verify` | `[]` | 否 | 针对 `revision_id` 或 `evidence_ids` 重新解码原片并核对原图/父图字节 SHA-256、PTS 与宽高，`semantic_support` 保留 `requires_independent_review`。 |
| 27 | `evidence_crop` | `evidence_id, native_xywh, reason` | **派生裁切 PNG** | 仅可从本会话已交付原图派生产生局部放大图；标注 `parent_evidence_id`，不计入原片观看覆盖。 |
| 28 | `observation_dispute` | `revision_id` | 否 | 为不可变观察修订附加竞争性解释，不覆盖原修订。 |
| 29 | `object_candidate` | `action` | 否 | 记录或检索特定 PTS 与原生 ROI 下的对象候选视图及冲突假设，不强制合并物理身份。 |
| 30 | `compare_object_views` | `samples` | 否 | 直接或 A/B 对照比较多个原生像素 ROI 视图（2D 测量且允许弃权）。 |
| 31 | `state_chain` | `action` | 否 | 记录或检索分时段状态与关系链，未覆盖区间保持未知，不自动假设连续性。 |
| 32 | `observation_review` | `[]` | 否 | 审查修订历史、上游依赖链、下游受影响项及争议冲突；支持校验 `final_claims` 引用类型与同源根。 |
| 33 | `evidence_routes` | `[]` | 否 | 按时间、锚点 PTS、跳数、根、候选或渠道查询关联证据路由（包含 IC-01 `routes.json` 局部关系与演化路线）。 |
| 34 | `external_source` | `tool, purpose, supports` | 否 | 登记外部命令行/数值计算产物并明确其支撑边界（如像素哈希不能证明物理因果或动作）。 |
| 35 | `evidence_views` | `[]` | 否 | *(IC-01)* 投影只读证据视图，支持 `strategy='default'` 或显式可选 `cr05` / `cr05_time` / `cr05_temporal_domain` / `cr05_common_root` / `cr05_endpoints` 等排序策略。 |
| 36 | `reference_sample` | `[]` | 否 | *(IC-01 新增，CR-07 可选入口)* 选取峰变化中心及前后分离的非变化参照 PTS，返回 `generation_basis`、`parameters`、`limits` 与零自动附图。 |
| 37 | `context_resample` | `target_dimension` | 否 | *(IC-01)* 在观察 A（`context_pts`/`bounds_pts`/`source_dimension`/`previous_result_ref`）上对 `target_dimension` 做跨维或稀疏（`max_gap_s`）重测并保留回退。 |
| 38 | `amr_query` | `[]` | 否 | *(IC-01 新增，Stage 18 AMR)* 按时间范围或 `node_id` 查询会话隔离的 AMR 层次树节点、已知源地址、`stops` 及可选 `wave`/`links`/`proof`/`guide`。 |
| 39 | `amr_refine` | `node_id, mode, reason` | 否 | *(IC-01 新增，Stage 18 AMR)* 在节点下执行时间二分、空间四分或嵌套细化，真实调用 `visual_compare` / `compare_object_views` 产生 `result_ref` 与 SQLite 持久化记录（0 附图）。 |
| 40 | `amr_scope` | `bounds_pts` | 否 | *(IC-01)* 关联或创建 `[lo_pts, hi_pts]` 与可选 `roi` 的 AMR 节点，可附带 `experimental` DACF 盲区间建议及可选即时测量。 |

> 真实 ToolRuntime 静态回退 40 工具实测收据见 [sdk-fallback.json](../ic01-audit/results/sdk-fallback.json)，A/B/C（7/38/40）宿主实测收据见 [host-results.json](../ic01-audit/results/host-results.json)。
