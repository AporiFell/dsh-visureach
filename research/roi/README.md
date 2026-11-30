# 阶段十二 ROI 导航消融

此研究配置以已发布 VisuReach 0.6.0 为取证和交付后端。C 与 D 都将同一批冻结粗池和研究目录接入标准宿主，其工具、精确 PTS、原视频权限、原图大小、内部 ROI 测量和证据账本相同。C 在目录提示中仅附带实际测得的局部支持范围。D 关闭目录的新空间提示，并隐藏默认证据导航结果中的区域位置。主动的局部比较、裁切、按需计算和引用不受影响。

用两个独立缓存运行 `node research/roi/check.mjs <D-profile> <C-profile> <new-output>`。验收检查同一目录、同一工具、开关实际改变导航文本，以及真实原图附件逐字节一致。两臂均实际执行了同一个用户明确指定的 ROI 比较。研究库的局部支持使用分析栅格，其原生坐标映射与原 PTS 保留。目录提示是导航信息，分析栅格与裁切的原生像素单位在工具说明中分别指出。

原版、候选和导航消融在独立 DSH 会话中运行。共同试验只省略可选的 CLIP 依赖及历史研究导航开关，仍保留 DSH 基础离线工具、波形、图、比较、回源和裁切。作用域限于已有开发素材。算法基准与发布绑定见 [算法版本说明](../../docs/ALGORITHM_BINDING.md)。

可选 `studyCatalogue` 接入研究目录时，须在 `studyPlan` 给出实际文件的 `catalogue_sha256`。此时可用 `evidence_search({ measurement_pts: 110592, dimension: "D2", page_size: 10 })` 回查精确 PTS 的已测掩膜、边缘或点组和源根。示例 PTS 属于工程验收的指定实验视频，其他视频以目录返回的合法 PTS 为准。分页保存完整测量。属性为显式精确查询，开关不影响原图授权或自主观察试验。该能力另经宿主验收，付费对照仍冻结在原有目录导航条件。

[真实自主观察报告](AGENT_OBSERVATION_REPORT.md) · [去标识成本摘要](agent-summary.json)

在含冻结 BWI-01、原始 SDK 测试依赖和已经准备好阶段十二目录的共同工作区运行 `python bwi01/git/dsh-visureach/research/roi/run_native.py --out <new-run> --workers 3 --watchdog 220`。研究宿主配置会签名核对视频。要严格复现已测的宿主，可将 `index.mjs` 使用绑定文档中冻结提交的内容。`agent_receipts.py` 将本地附件与源证据账本联结。原视频、原始 DSH 对话和本地认证资料不随仓库分发。
