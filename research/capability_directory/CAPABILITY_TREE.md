# VisuReach 树状能力目录与职责说明（Capability Tree）

机器可读单一事实源：[video_observer_offline060/capability_catalog.json](../../video_observer_offline060/capability_catalog.json)，运行时查询与可用性解析：[video_observer_offline060/capability_catalog.js](../../video_observer_offline060/capability_catalog.js)。

能力树仅用于**按需发现能力与理解判断依据**，不构成强制执行顺序。Agent 可从根逐级展开，也可直接查询任意分支、叶节点或工具名，或在绑定视频与目的后直接读取合法原图。

```
VisuReach 能力目录 (45 个能力节点 = 6 个一级分支 + 39 个二级能力)
├── 1. overview — 视频与观察能力概览
│   ├── overview.video_open              [video_open]
│   ├── overview.observation_goal        [observation_goal]
│   ├── overview.observation_coverage    [observation_coverage]
│   ├── overview.live_stream             [live_status, live_catalog, live_wave] (仅实时流)
│   └── overview.directory_help          [observer_guide]
├── 2. multidimensional_evidence — 多维视觉证据查询
│   ├── multidimensional_evidence.catalog            [catalog_search]
│   ├── multidimensional_evidence.wave               [wave_query]
│   ├── multidimensional_evidence.nomination_detail  [evidence_search]
│   ├── multidimensional_evidence.d1                 [catalog_search, evidence_search, observer_guide]
│   ├── multidimensional_evidence.d2                 [catalog_search, evidence_search, change_search, observer_guide]
│   ├── multidimensional_evidence.d3                 [catalog_search, evidence_search, change_search, observer_guide]
│   ├── multidimensional_evidence.d4                 [catalog_search, evidence_search, change_search, observer_guide]
│   ├── multidimensional_evidence.d5                 [catalog_search, evidence_search, change_search, observer_guide]
│   ├── multidimensional_evidence.d6                 [catalog_search, evidence_search, observer_guide]
│   ├── multidimensional_evidence.semantic_clip      [semantic_search] (可选 CLIP 资产)
│   └── multidimensional_evidence.text_tracks        [frame_ocr, video_text_search] (可选 OCR/ASR)
├── 3. spatial_relation_evidence — 空间、状态及关系证据
│   ├── spatial_relation_evidence.figure_graph                     [relation_figure2]
│   ├── spatial_relation_evidence.pair_measurement                 [visual_compare]
│   ├── spatial_relation_evidence.local_roi_comparison             [object_candidate, compare_object_views, appearance_search]
│   ├── spatial_relation_evidence.scoped_point_and_group_relations [evidence_routes, relation_figure2] (Stage 18 Mode C/D: R0/R3/R4)
│   ├── spatial_relation_evidence.discrete_relation_evolution      [evidence_routes] (Stage 18 Mode D: E)
│   ├── spatial_relation_evidence.evidence_graph_links             [evidence_graph, evidence_routes]
│   └── spatial_relation_evidence.state_timeline                   [state_chain]
├── 4. scope_refinement — 调查范围与尺度细化
│   ├── scope_refinement.change_brackets         [change_search, change_triggers]
│   ├── scope_refinement.trigger_recheck         [change_recheck]
│   ├── scope_refinement.amr_tree_query          [amr_query, investigation_regions] (AMR A2/A1)
│   ├── scope_refinement.amr_time_space_refine   [amr_refine] (AMR A2, DACF/AMR)
│   └── scope_refinement.stored_result_detail    [evidence_detail]
├── 5. original_access — 原片观察与回源
│   ├── original_access.direct_pts_delivery      [delivery_request] (交付原图)
│   ├── original_access.interval_resample        [source_resample] (交付原图)
│   ├── original_access.localized_crop           [evidence_crop] (交付派生裁切)
│   └── original_access.live_committed_read      [live_read] (交付实时流原图)
└── 6. observation_ledger — 观察记录与证据修订
    ├── observation_ledger.evidence_inventory      [evidence_list]
    ├── observation_ledger.citation_scope          [evidence_reference]
    ├── observation_ledger.source_integrity_verify [claim_verify]
    ├── observation_ledger.observation_revision    [observation_record]
    ├── observation_ledger.dispute_tracking        [observation_dispute]
    ├── observation_ledger.claim_audit             [observation_review]
    └── observation_ledger.external_provenance     [external_source]
```

## D1–D6 真实采样判断标准与局限（不绑定固定语义用途）

| 维度 | 真实采样判断依据 | 可取得的信息 | 已知采样局限与边界 |
|---|---|---|---|
| `D1` | 近邻（±4 采样点、位移 <=12px、相位响应 >=0.15、至少 3 帧成功配准、清晰度 >=8）YCrCb 平移对齐中值背景的通道最大残差 >= 0.115；紧致度 >=0.30，边界留空 3px，单区域 <=2.5% 画面，每帧最多取前 3 个。 | `localized_visible_residual` 提名、分析像素框、面积/中心/紧致度、局部强度、邻近重叠采样（<=0.8s）与 `registered_neighborhood` 根。 | 持续存在状态会被中值吸收；采样帧之间瞬态无测量；仅支持局部残差，不代表物体身份或成因。 |
| `D2` | 分析窗内相邻采样帧通过清晰度（>=8）、平移（<=12px）、有效重叠检查且非全局亮度偏移；双向灰度绝对残差分别取最强紧凑区域。 | `local_state_comparison_earlier/later` 端点、共享 `phase_motion` 根、目标区域框；Stage 12/18 研究包附带像素掩膜。 | 高帧率下相邻跨度变窄；渐变、被配准消去的变化、>2.5% 弥散变化或无法配准场景易漏检。 |
| `D3` | 已接受时序中值残差组件的中心 28 个分析像素内存在中值背景 Canny 边缘（48/124）且在框外 >=3px 处。 | `component_near_repeatable_edge`、边缘坐标 `context_edge_xy`、像素距离 `distance_px`、共享 `registered_neighborhood` 根；Stage 12/18 附带点组/边缘支撑。 | 依赖 D1 残差组件与稳定背景边缘；仅反映二维图像距离，不证明接触、深度或物理因果。 |
| `D4` | 相邻通过质量检查帧之间的相位相关平移满足运动支持准则（位移、响应、重叠与残差下降）。 | 前后源地址、`image_shift_xy`（分析像素）与 `phase_motion` 根。 | 仅平移模型，受旋转、视差、低纹理或大前景运动限制；不提供三维相机轨迹。 |
| `D5` | 间隔路线：1.3 秒内两个相似位置 D1 框（`dist_box < 0.35`）之间存在有效配准（>=3 帧）的中采样帧。大幅变化路线：无法配准且相邻原始灰度 MAD >= 0.065。 | `visible_before/after_candidate_gap`、`sampled_detection_gap`、`wide_change_unregistered`、`alternative_explanations` 与比较根。 | 仅作未解决比较线索；未命中不能证明消失、剪辑或连续性。 |
| `D6` | 每个分析窗内按样本序均匀取整（最多 8 个地址，必含首尾端点）。 | 精确源 PTS、`time_base`、`frame_id`、`endpoint`/`coverage_anchor`。 | 纯时间均匀锚点，无视觉度量；非恒定帧率下样本序与秒数分离。 |

## 按实际职责组织的阶段十八关系与 AMR 能力（不要求记忆内部代号）

1. **`spatial_relation_evidence.scoped_point_and_group_relations`**（内部对应 `R0`、`R3`、`R4`、`spatial`）：
   - **测量职责**：提供规划时距（5/10 FPS、相邻、~0.20s、~0.45s）上的局部点对相对距离变化（`R0`：LK 双向一致性 + 中值静态背景减除后的接近/分离）以及 24px 网格上的运动一致性点群关系（`R3`/`R4`：至少 3 个非共线点，可选相位/单应参照平面补偿）。
   - **调用入口**：`evidence_routes`（`channel='local_measurement'` 或 `'local_relation'`）与 `relation_figure2`（附带 `candidate_regions` / `candidate_relationships`）。
2. **`spatial_relation_evidence.discrete_relation_evolution`**（内部对应 `E`）：
   - **测量职责**：在公共真实 PTS 处将已测群体关系链逐跨度衔接（每组至少 2 个公共支撑点单射匹配），并在中间每一帧原生分析栅格上验证 LK 双向一致点路径，保留真实变化状态转移序列（如 `comotion → separating`）及未测间隔。
   - **调用入口**：`evidence_routes`（`channel='relation_evolution'`，可选 `anchor_pts`、`start`、`end`）。
3. **`scope_refinement.amr_tree_query` 与 `scope_refinement.amr_time_space_refine`**（内部对应 `DACF` / `AMR`）：
   - **测量职责**：在不触发自动图片交付（`images: []`、`observation_images_delivered: 0`）的前提下，按节点边界进行时间中点二分或原生像素 ROI 四分，复用 `visual_compare` 或 `compare_object_views` 写入版本化计算账本并返回计算 `result_ref` 与精确源地址根；后续看图仍由 `delivery_request` / `source_resample` / `evidence_crop` 自主决定。

## 横向关联能力（非强制提示）

- **提名理由 (`multidimensional_evidence.nomination_detail`)** ⇄ `scope_refinement.stored_result_detail`、`spatial_relation_evidence.evidence_graph_links`、`original_access.direct_pts_delivery`。
- **离散演化与关系 (`spatial_relation_evidence.discrete_relation_evolution`)** ⇄ `spatial_relation_evidence.scoped_point_and_group_relations`、`original_access.direct_pts_delivery`、`scope_refinement.amr_time_space_refine`。
- **调查范围细化 (`scope_refinement.amr_tree_query` / `amr_time_space_refine`)** ⇄ `spatial_relation_evidence.evidence_graph_links` (`amr_node_id`)、`original_access.direct_pts_delivery`、`original_access.interval_resample`、`original_access.localized_crop`。
- **观察记录与修订 (`observation_ledger.observation_revision`)** ⇄ `observation_ledger.evidence_inventory`、`observation_ledger.source_integrity_verify`、`observation_ledger.dispute_tracking`、`observation_ledger.claim_audit`。
