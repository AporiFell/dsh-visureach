# 离线算法绑定

已发布 VisuReach v0.6.0 固定在 2f17ed1264834245d5c634ecf30baaf47f4996d4。离线入口 plugin/python/index_video.py 优先载入随包的 plugin/vendor/P2_24，Git 子树为 6cf2bd78d3041df8eb15153549004419f46a9c88。从独立 tag 导出，结合 indexer 源码签名，构成 EvidenWeft B0 的已运行入口。当前 EvidenWeft 仓库 HEAD 不参与运行时选择。

B0 冻结了 5 FPS、30 秒窗口、D1–D6 全开和不限制目录帧数的模式。阶段八 P、阶段十 XD/XB/AMR 和阶段九 D1 区域修复继续作为研究对照。此轮更新开发文档和归档规则。安装包校验和和既有发布 ref 保持历史版本。

升级时先核验算法提交、依赖树、B0 全量结果、原图版本和真实交付，再更新对应绑定。宿主实际收到附件和算法库存记录分别验收。

仓库现归属 `AporiFell`。已签名 B0 中的旧 GitHub 所有者字段是冻结时的来源记录。绑定仍按 Git 提交、树和内容签名核验。

阶段十一的 [AMR 研究入口](../research/amr/README.md) 使用同一 0.6.0 核心计算后端及证据引用机制。空间与时间细化保存实际范围和计算引用，观察原图与派生裁切保持显式请求。AMR 研究入口没有导入正在开发的 EvidenWeft 配对提名。

[EvidenWeft B0 配置](https://github.com/AporiFell/EvidenWeft/blob/research/bwi-01/benchmark/B0.json) · [独立开发流程](https://github.com/AporiFell/EvidenWeft/blob/research/bwi-01/WORKFLOW.md)
