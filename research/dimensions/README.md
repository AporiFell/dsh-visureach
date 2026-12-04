# 阶段十四多维证据查询

独立离线研究入口为 `research/dimensions/index.mjs`。继续使用既有 0.6.0 工具、已签名目录与合法源片。由研究入口开启 `nominationDetails`。正式安装入口和 tag 维持历史版本。

- `observer_guide({dimension:"D2"})` 查看计算判断、实际参照、适用条件和局限。省略参数可读短概览。
- `catalog_search({dimension:"D2",mode:"earliest",page_size:4})` 查找带该维提名的真实源地址。省略 dimension 时覆盖粗池，含未提名帧。
- `evidence_search({nomination_pts:<整数源PTS>,dimension:"D2",page_size:2})` 查精确地址的原始提名。返回简略理由、计算根及已索引的比较地址。省略 dimension 保留该帧多维理由。根可用于查询同源的多个理由。多个理由共享一个根时，解释范围仍分别保留。
- `evidence_detail({result_ref:<返回的值>,path:["nomination_details","0"]})` 查看同一页第一条完整记录。按需加字段，例如 `comparison_frame_ids` 或 `measurement`。在研究 C 目录中，点组、边缘变化掩膜及连通像素掩膜都可经同一途径分页读取。正式目录缺少这些计算时保留缺失。
- `evidence_graph` 导航同根或有实际比较记录的原图。合法原始 PTS 或时间区间可直接用 `delivery_request` 或 `source_resample`。无提名、未索引和未发生是三种不同状态。

带整数 PTS 的精确查询与时间范围查询分开。精确查询支持维度、根和角色过滤以及分页。大数组保存在现有来源隔离的结果仓库。未取图的查询返回零图片。实际原片回读保持原分辨率。所有工具组合由观察者自主选择。

```powershell
node research/dimensions/check.mjs <video> <catalog.json> <new-output> <python>
node research/dimensions/check.mjs <video> <candidate-c-catalog.json> <new-output> <python> <signed-stage12-plan>
node research/dimensions/check_scan_amr.mjs <video> <stage14-scan-case> <new-output> <python>
```

宿主实测使用真实视频、真实原片解码、已注册工具及 SDK 渲染合约。可查三份测量数据和同源理由。另用基础扫描自动提出的时间范围调用既有 AMR，显式请求原图与节点计算分别记录。本轮没有模型推理、付费会话或 Agent 理解评价。
