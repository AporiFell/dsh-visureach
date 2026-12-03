# VisuReach 实际工具清单（Tool Inventory）

本文档基于对 `dsh-visureach` 与 `EvidenWeft` 运行时及研究代码的逐一核对生成，机器可读单一事实源位于 [capability_catalog.json](../../video_observer_offline060/capability_catalog.json)。

## 1. 总览与统计口径

- 仓库内实际存在 **39 个不重复工具名称**：
  - 正式离线插件（[video_observer_offline060/index.js](../../video_observer_offline060/index.js) 及其扩展模块）：**32 个**（其中默认全量启用 32 个；Stage 18 Mode A 保留 22 个，Mode B 27 个，Mode C/D 32 个）。
  - AMR 研究扩展（[research/amr/index.mjs](../amr/index.mjs)）：**3 个**（`amr_query`、`amr_refine` 用于 `arm='A2'`/`amrEnabled: true`；`investigation_regions` 用于平铺对照 `arm='A1'`，与前两者互斥）。
  - 实时流插件（[video_observer_offline060/live_plugin.js](../../video_observer_offline060/live_plugin.js)）：**4 个**专用工具（`live_status`、`live_catalog`、`live_wave`、`live_read`）+ 复用 `observer_guide`。
- **会交付图片的工具仅 4 个**：
  - 原尺寸原图交付：`delivery_request`、`source_resample`、`live_read`。
  - 派生局部裁切：`evidence_crop`（不计入已看原图统计）。
- 其余 35 个工具均返回零图片（结构化元数据、计算根、`vo-*` 结果引用或台账回执）。
- 实验中存在但未作为独立工具暴露的算法通道（如 `R0`、`R3`、`R4`、`E`、`spatial`、`P2-17`、`P2-23`、`XB/XD`、`DACF`）均通过既有工具参数或通道承接（如 `evidence_routes`、`relation_figure2`、`change_triggers`、`compare_object_views`、`amr_query`/`amr_refine`），不虚构独立工具。

---

## 2. 离线核心与导航工具（`video_observer_offline060/index.js` & `guide.js`）

| 实际工具名 | 所属模块 | 注册条件 | 实际输入参数 | 实际返回内容 | 交付图片 | 前置依赖/证据/范围/根 | 可关联后续能力 | 已知局限 | 性质 |
|---|---|---|---|---|---|---|---|---|---|
| `video_open` | `core_session` (`index.js`) | 离线入口恒定注册；研究入口限制为 `authorizedSource` | `path` (string, 必填) | `video_sha256`, `duration_seconds`, `source_frames`, `sampled_frames`, `catalog_frames`, `width`, `height`, `time_base`, `reused_index`, `sampling`, `nominations_by_dimension` (Mode A 剔除) | 否 | 无 | `observation_goal`, `catalog_search`, `source_resample`, `delivery_request` | 默认 5 FPS 单线程索引；无语义标签与图像 | 正式能力 |
| `observation_goal` | `core_session` (`index.js`) | `config.purposeGate !== false` | `goal` (string, 可选；省略则读台账) | `goal`, `recorded`, `note` | 否 | 需已 `video_open` | `delivery_request`, `source_resample`, `observation_coverage` | 设置目的需 >=8 字符；只开新任务，不限制可读帧也不证明结论 | 正式能力 |
| `observation_coverage` | `core_session` (`index.js`) | `config.unobservedAxis !== false` | `start`, `end`, `zoom` (`frames`/`windows`/`summary`), `window_seconds` | `range`, `goal`, `scanned`, `nominated`, `watched`, `watched_detail`, `note` | 否 | 需已 `video_open` | `wave_query`, `source_resample`, `evidence_list` | 仅统计收据，不要求 100% 覆盖；裁切不计入 watched | 正式能力 |
| `observer_guide` | `capability_discovery` (`guide.js`, `dimensions/index.mjs`) | `config.guide !== false` (Stage 18 Mode A 不注册) | `capability`, `tool`, `topic`, `manifest`, `availability`, `include_schemas`；研究维度入口附加 `dimension` (`D1`–`D6`) | 树概览 / 单分支展开 / 叶节点与实时 schema / 工具示例 / 维度判断与局限 / 按需完整清单 | 否 | 无（开片前可调） | 全部六个一级能力分支 | 仅返回目录与说明；未注册工具返回名称不授予调用权限 | 正式能力（`dimension` 为研究扩展） |
| `catalog_search` | `catalogue_navigation` (`index.js`) | 离线入口恒定注册（`research/core` 与 Mode A 移除 `dimension`） | `start`, `end`, `mode` (`overview`/`earliest`/`latest`), `dimension` (`D1`–`D6`), `cursor`, `page_size` | `resolved_range`, `clamped`, `matched`, `next_cursor`, `frames`, `source_version`, `note` | 否 | 需已 `video_open` | `evidence_search`, `delivery_request`, `source_resample` | 每页最多 30 帧；未提名帧仍可通过原片工具读取 | 正式能力 |
| `wave_query` | `catalogue_navigation` (`index.js`) | 离线入口默认注册（Stage 18 Mode A 关闭） | `start`, `end`, `signal` (`all`/`rise`/`fall`/`plateau`/`equal_height_change`/`peak`/`gap`/`transition`), `cursor`, `page_size` | `resolved_range`, `signal`, `matched`, `next_cursor`, `cues`, `unknown_intervals`, `note` | 否 | 需已 `video_open` | `source_resample`, `change_triggers` | 仅基于相邻目录帧计数；`transition` 为兼容空信号；不能阻断原片读取 | 正式能力 |
| `evidence_list` | `ledger_and_verification` (`index.js`) | 离线入口恒定注册 | `start`, `end` | `total`, `listed`, `rows`, `note` | 否 | 需已 `video_open` | `observation_record`, `claim_verify` | 仅列 `ev-*` 原图收据，不含裁切与计算 | 正式能力 |
| `external_source` | `ledger_and_verification` (`index.js`) | 离线入口恒定注册 | `tool` (必填), `purpose` (必填), `supports` (必填) | `recorded`, `note` (`ext-*`) | 否 | 需已 `video_open` | `evidence_reference` | 仅记录 Agent 声明，不复算也不验证 | 正式能力 |
| `delivery_request` | `original_access` (`index.js`) | 离线入口恒定注册 | `frame_ids` (string[]), `pts` (integer[]), `reason` (string, 必填) | `delivered`, `envelope`, `images[]` (`ev-*` 与原生 RGB PNG) | **是（原图）** | `video_open` + `observation_goal` (启用时) + 图像路由 + 真实整数 PTS/帧号 | `evidence_crop`, `source_resample`, `observation_record` | 单次最多 8 帧；`reason` >=8 字符；帧间仍未观测 | 正式能力 |
| `source_resample` | `original_access` (`index.js`) | 离线入口恒定注册（`fps`/`cursor`/`page_size` 需 `integration!==false && denseResample!==false`） | `start` (必填), `end` (必填), `count`, `fps`, `cursor`, `page_size`, `reason` (必填) | `delivered`, `envelope`, `images[]` (`ev-*` 与原生 RGB PNG) | **是（原图）** | `video_open` + `observation_goal` (启用时) + 图像路由 | `observation_coverage`, `relation_figure2`, `delivery_request` | 每页最多 8 帧；按 `next_cursor` 翻页且无累计配额；只取最近真实源 PTS | 正式能力 |

---

## 3. 离线扩展工具（`integration.js` / `observation_tools.js` / `navigation_links.js`）

全部受 `config.integration !== false` 控制。

| 实际工具名 | 所属模块 | 注册条件 | 实际输入参数 | 实际返回内容 | 交付图片 | 前置依赖/证据/范围/根 | 可关联后续能力 | 已知局限 | 性质 |
|---|---|---|---|---|---|---|---|---|---|
| `evidence_detail` | `evidence_inspection` | `integration !== false` | `result_ref` (必填), `path`, `cursor`, `page_size` | `result_ref`, `source_sha256`, `channel`, `path`, `value`/`text`/`entries`, `next_cursor` | 否 | 需已 `video_open` 与当前会话同源 `vo-*` 引用 | `evidence_reference`, `observation_review` | 仅读取当前会话存储结果，跨会话不可见 | 正式能力 |
| `evidence_reference` | `ledger_and_verification` | `integration !== false` | `ids` (string[], 必填) | `items[]` (`type`, `allowed_scopes`, `integrity`, `parent_evidence_id`, `source_moments`) | 否 | 需已 `video_open` 与已有 `ev-*`/`derived-*`/`ext-*`/`vo-*` | `claim_verify`, `observation_record` | 仅检查类型与支持范围，不判定语义正确性 | 正式能力 |
| `relation_figure2` | `spatial_relation` | `researchNavigation !== false` (Mode A/B 不注册；Mode C/D 附带 Stage 18 局域层) | `pts` (integer, 必填), `incremental`, `context_pts`, `regions_native` | Figure 1/2 区域与 2D 投影关系；Stage 18 附加 `candidate_regions`, `candidate_relationships` | 否 | 目录路径需 `analysis_path`；增量/ROI 路径需目标 `pts` 已交付原图 | `evidence_routes`, `evidence_detail` | 仅限 2D 分析栅格投影与坐标；物理接触与身份未知 | 正式能力（Stage 18 附层为研究候选） |
| `change_triggers` | `scope_and_change` | `researchNavigation !== false` (Mode A/B 不注册) | `start`, `end`, `cursor`, `page_size` | P2-17 候选变化区间、`abstention` 标记及 `result_ref` | 否 | 需已 `video_open` 与 `analysis_path` | `change_recheck`, `source_resample` | 仅提出候选窗口与弃权，不断言事件 | 正式能力 |
| `change_recheck` | `scope_and_change` | `researchNavigation !== false` (Mode A/B 不注册) | `trigger_result_ref`, `trigger_id`, `start`, `end`, `fps` (均必填), `cursor`, `page_size` | 区间重采样帧局部度量 `recheck`, `actual_source_pts`, `next_cursor`, `result_ref` | 否 | `change_triggers` 返回的 `result_ref` 与 `trigger_id` | `source_resample`, `evidence_detail` | 排除首尾端点，在 320 宽分析尺度计算 | 正式能力 |
| `appearance_search` | `spatial_relation` | `researchNavigation !== false` (Mode A/B 不注册) | `pts` (必填), `start`, `end`, `cursor`, `page_size` | 全目录 SIFT 直接匹配结果与 `result_ref` | 否 | `analysis_path` 与有效源 `pts` | `compare_object_views`, `visual_compare` | 静态背景易主导全图 SIFT 匹配；无身份合并 | 正式能力 |
| `evidence_search` | `multidimensional_evidence` | `evidenceSearch !== false` (Mode A 不注册；`nominationDetails` 增 `nomination_pts`；`roi` 增 `measurement_pts`) | `start`, `end`, `cursor`, `page_size`, `dimension`, `root`, `region`, `relationship`, `role`, `xywh_analysis`, `nomination_pts`, `measurement_pts` | 提名元数据、D3 边坐标；精确模式返回提名理由、`comparison_frame_ids`、对照 PTS 或空间掩膜 | 否 | 需已 `video_open` (`measurement_pts` 需 `studyCatalogue`) | `evidence_detail`, `evidence_graph`, `delivery_request` | `nomination_pts` 不可与区间/ROI 条件混用；框坐标为分析像素 | 正式能力（`nomination_pts`/`measurement_pts` 为研究候选） |
| `evidence_graph` | `spatial_relation` | `graphNavigation !== false` (Mode A 不注册) | `frame_id` (必填), `cursor`, `page_size` | 直接比较边与共享根边及 `result_ref` | 否 | 需在 `catalog.frames` 中的 `frame_id` | `evidence_routes`, `delivery_request` | 仅覆盖目录内帧；目录外重读 PTS 须用 `evidence_routes` | 正式能力 |
| `change_search` | `scope_and_change` | `changeNavigation !== false` (Mode A 不注册) | `start`, `end`, `cursor`, `page_size`, `dimension` (`D2`–`D5`) | D2–D5 候选区间、`comparison_pts`、根与不确定性 | 否 | 需已 `video_open` | `visual_compare`, `source_resample` | 仅投影既有提名，不重扫未提名帧 | 正式能力 |
| `visual_compare` | `spatial_relation` | `visualCompare !== false` | `pts_a` (必填), `pts_b` (必填), `include_matches` | SIFT、相位配准、光度增益/偏置、对齐残差、HSV TV、边缘 XOR 与 `result_ref` | 否 | 两个不同真实整数源 `pts` | `compare_object_views`, `evidence_detail`, `delivery_request` | 缩放到 320px 宽分析尺度；无配准时局部残差不可评估 | 正式能力 |
| `semantic_search` | `multidimensional_evidence` | `semanticSearch !== false` | `start`, `end`, `cursor`, `page_size`, `query` (必填) | CLIP ViT-B/32 余弦相似度排序、区域框与 `result_ref` | 否 | `config.semanticAssets` 与 `analysis_path` | `delivery_request` | 未配置资产时返回 `dependency_missing`；仅作相似线索 | 正式能力 |
| `frame_ocr` | `multidimensional_evidence` | `ocr !== false` | `pts` (必填), `language`, `query` | 识别文本、`native_xywh`、置信度与 `result_ref` | 否 | 有效源 `pts` + Tesseract 或 Windows OCR | `evidence_crop`, `evidence_routes` | 受字体/清晰度/语言包限制；无引擎返回 `dependency_missing` | 正式能力 |
| `video_text_search` | `multidimensional_evidence` | `textTrack !== false` | `start`, `end`, `cursor`, `page_size`, `channel` (`subtitle`/`asr`, 必填), `query` | 字幕/ASR 片段、`track_ref`、`result_ref` | 否 | 字幕流或 `whisperModel` + FFmpeg whisper | `evidence_routes` | ASR 时间戳为估算值；无流返回 `unavailable` | 正式能力 |
| `observation_record` | `ledger_and_verification` | `observationRecords !== false` | `action` (`list`/`create`/`revise`, 必填), `observation_id`, `supersedes_revision`, `content`, `kind`, `evidence_ids`, `claim_scope`, `reason`, `depends_on_revisions`, `cursor`, `page_size` | 不可变修订记录或分页列表 | 否 | `direct` 声明需合法 `evidence_ids`；`revise` 需当前 `supersedes_revision` 与 `reason` | `observation_dispute`, `observation_review`, `claim_verify` | 仅记录和校验引用范围与并发修订，不裁决视觉真伪 | 正式能力 |
| `claim_verify` | `ledger_and_verification` | `claimVerification !== false` | `revision_id`, `evidence_ids` | 独立重解码 PNG SHA/尺寸核验回执与 `source_integrity` | 否 | 已有 `revision_id` 或 `evidence_ids` | `observation_review` | 仅核验原图字节与裁切父图，不复算裁切像素也不判定语义 | 正式能力 |
| `evidence_crop` | `original_access` | `derivedImages !== false` | `evidence_id` (必填), `native_xywh` (必填 4 整数), `scale`, `reason` (必填) | `description` (`derived-*` 回执), `images[]` (派生 PNG) | **是（裁切）** | 同会话已交付原图 `ev-*` + 图像路由 | `evidence_reference`, `claim_verify` | 最大输出 4096×4096 且 <=12M 像素；仅支持 `visual_region` 范围 | 正式能力 |
| `observation_dispute` | `ledger_and_verification` | `observationRecords !== false` | `revision_id` (必填), `evidence_ids`, `reason`, `cursor`, `page_size` | 反证记录 (`unresolved`) 或争议列表 | 否 | 已有 `revision_id` (新增需 `evidence_ids` 与 `reason`) | `observation_record`, `observation_review` | 不自动覆写原修订，需经核查后手动 `revise` | 正式能力 |
| `object_candidate` | `spatial_relation` | `objectObservation !== false` | `action` (`add`/`list`, 必填), `candidate_id`, `identity_id`, `label`, `view`, `evidence_ids`, `role`, `start`, `end`, `cursor`, `page_size` | 候选视图、IF14 分层 ID 或列表 | 否 | `add` 需 `view.pts` 对应的已交付 `ev-*` | `compare_object_views`, `state_chain` | 不合并物理实体；`physical_instance: 'unresolved'` | 正式能力 |
| `compare_object_views` | `spatial_relation` | `objectObservation !== false` | `mode` (`direct`/`ab`), `reference_a`, `reference_b`, `prototypes`, `candidate_id`, `reference_view_ids`, `samples` (必填), `ab_comparison` | 前景与排除背景拟合、8-bit 亮度 MAD、重投影中位数误差、XB/XD 标记 | 否 | 参照视图与独立 `samples`（整数原生 ROI） | `object_candidate`, `visual_compare` | 2D 拟合可能弃权；同色/同位或 XB/XD 不能证明连续经过 | 正式能力 |
| `state_chain` | `spatial_relation` | `stateMemory !== false` | `action` (`add`/`list`, 必填), `candidate_id`, `related_candidate_id`, `identity_id`, `relationship`, `phase`, `content`, `pts`, `root`, `evidence_ids`, `revision_ids`, `start`, `end`, `cursor`, `page_size` | 状态条目或按时间排序的状态链及 `unknown_between_observed_states` | 否 | `add` 需已有 `candidate_id`（非 `unknown` 需 `pts` 对应原图 `ev-*`） | `evidence_routes`, `observation_review` | `identity_id` 仅绑定其记录的原 PTS；帧间保持未知 | 正式能力 |
| `observation_review` | `ledger_and_verification` | `stateMemory !== false` | `observation_id`, `revision_id`, `query`, `evidence_ids`, `omitted_observation_ids`, `start`, `end`, `cursor`, `page_size`, `final_claims` | 修订依赖图、过期标记、争议链接与 `final_claim_checks` | 否 | 需已 `video_open` | `claim_verify`, `observation_record` | `stated_details` 为字面子串检查；不替代独立视觉审查 | 正式能力 |
| `evidence_routes` | `spatial_relation` | `linkedRetrieval !== false` (Mode A 不注册；Mode C/D 增 `local_measurement`/`local_relation`；Mode D 增 `relation_evolution`；AMR A2 增 `amr_node_id`) | `start`, `end`, `anchor_pts`, `hops`, `root`, `relation`, `query`, `candidate_id`, `revision_id`, `compare_to_pts`, `cursor`, `page_size`, `channel`, `amr_node_id` | 多通道关联行、`nomination_comparison`、`amr_node` 与 `result_ref` | 否 | `graph`/`compare_to_pts` 需已有 `anchor_pts`；Stage 18 通道需签名 `studyBundle` | `relation_figure2`, `evidence_detail`, `delivery_request` | 同角色或同根不代表语义冗余或物理同一 | 正式能力（Stage 18 通道与 `amr_node_id` 为研究候选） |

---

## 4. 研究专用工具（`research/amr/index.mjs`，经 `research/stage18/index.mjs` 消费）

| 实际工具名 | 所属模块 | 注册条件 | 实际输入参数 | 实际返回内容 | 交付图片 | 前置依赖/证据/范围/根 | 可关联后续能力 | 已知局限 | 性质 |
|---|---|---|---|---|---|---|---|---|---|
| `amr_query` | `research_amr` | `arm='A2'` (`stage18` 且 `amrEnabled: true`) | `start`, `end`, `cursor`, `page_size`, `node_id`, `detail` (`node`/`proof`/`wave`/`links`/`guide`) | 调查树节点、PTS 边界、`known_pts`、计算引用、`policy_hint` 及可选 `wave`/`links`/`proof`/`guide` | 否 | `detail='guide'` 无需开片；节点查询需 `video_open` + `planPath` | `amr_refine`, `evidence_routes`, `delivery_request` | 节点按会话隔离；正式 v0.6.0 不可用 | 研究候选 |
| `amr_refine` | `research_amr` | `arm='A2'` (`stage18` 且 `amrEnabled: true`) | `node_id` (必填), `mode` (`time`/`space`, 必填), `pts`, `native_xywh`, `reason` (必填) | `{ summary: { node, mode, pts, source_address_roots, scoped_calculations, children, version, faults, cache_hit, geometry, temporal, observation_images_delivered: 0 }, envelope, images: [] }` | 否（恒为 `[]`） | `video_open` + `planPath` + 合法 `node_id`（`space` 需 >=2 个节点内 PTS 与 >=2×2 父域内整数 ROI） | `evidence_detail`, `delivery_request`, `evidence_crop` | 内部像素计算不计入 Agent 观看收据；拒绝 `crop_pts`；正式 v0.6.0 不可用 | 研究候选 |
| `investigation_regions` | `research_amr` | `arm='A1'`（平铺对照臂） | 同 `amr_query` | 平铺调查区间与 PTS 列表 | 否 | `video_open` + `planPath` | `delivery_request`, `source_resample` | 仅在 A1 对照臂注册，与 `amr_query`/`amr_refine` 互斥 | 研究候选 |

---

## 5. 实时流工具（`video_observer_offline060/live_plugin.js`）

仅在配置 `config.streamDb` 且 Node 支持 `node:sqlite` 时注册；离线模式不存在。

| 实际工具名 | 所属模块 | 注册条件 | 实际输入参数 | 实际返回内容 | 交付图片 | 前置依赖 | 可关联后续能力 | 已知局限 | 性质 |
|---|---|---|---|---|---|---|---|---|---|
| `live_status` | `live_stream` | `live_plugin.js` (`streamDb`) | `after_sequence`, `page_size` | 已提交水位线、`time_base`、显式缺失 PTS 区间、事件与 `next_after_sequence` | 否 | 只读 `streamDb` | `live_catalog`, `live_read` | 仅暴露已提交进度，未来帧不可见 | 正式能力（实时模式） |
| `live_catalog` | `live_stream` | `live_plugin.js` (`streamDb`) | `pts`, `start_pts`, `end_pts`, `cursor`, `page_size` | 已提交原图 PTS、秒数、尺寸与 `png_sha256` | 否 | 只读 `streamDb` | `live_read`, `live_wave` | 不交付图像字节 | 正式能力（实时模式） |
| `live_wave` | `live_stream` | `live_plugin.js` (`streamDb`) | `pts`, `start_pts`, `end_pts`, `cursor`, `page_size` | 边缘密度 `information`、相邻残差 `delta_mad`、`exposure` | 否 | 只读 `streamDb` | `live_catalog`, `live_read` | 缺失前驱或间隔时 `delta_mad` 为 `null` | 正式能力（实时模式） |
| `live_read` | `live_stream` | `live_plugin.js` (`streamDb`) | `pts`, `start_pts`, `end_pts`, `cursor`, `page_size`, `pts_list`, `fps` | `envelope`（含 `live-*` 回执与缺失列表）及 `images[]` | **是（原图）** | 只读 `streamDb` + `attachments` 服务 | `live_status` | 每页最多 24 帧；间隔或未来 PTS 不返回图片 | 正式能力（实时模式） |
