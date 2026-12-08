# 离线算法绑定

已发布 VisuReach v0.6.0 固定在 2f17ed1264834245d5c634ecf30baaf47f4996d4。离线入口 plugin/python/index_video.py 优先载入随包的 plugin/vendor/P2_24，Git 子树为 6cf2bd78d3041df8eb15153549004419f46a9c88。从独立 tag 导出，结合 indexer 源码签名，构成 EvidenWeft B0 的已运行入口。当前 EvidenWeft 仓库 HEAD 不参与运行时选择。

B0 冻结了 5 FPS、30 秒窗口、D1–D6 全开和不限制目录帧数的模式。阶段八 P、阶段十 XD/XB/AMR 和阶段九 D1 区域修复继续作为研究对照。此轮更新开发文档和归档规则。安装包校验和和既有发布 ref 保持历史版本。

升级时先核验算法提交、依赖树、B0 全量结果、原图版本和真实交付，再更新对应绑定。宿主实际收到附件和算法库存记录分别验收。

仓库现归属 `AporiFell`。已签名 B0 中的旧 GitHub 所有者字段是冻结时的来源记录。绑定仍按 Git 提交、树和内容签名核验。

阶段十一的 [AMR 研究入口](../research/amr/README.md) 使用同一 0.6.0 核心计算后端及证据引用机制。空间与时间细化保存实际范围和计算引用，观察原图与派生裁切保持显式请求。AMR 研究入口没有导入正在开发的 EvidenWeft 配对提名。

阶段十一联合研究绑定以下已核验版本。

| 研究产物 | 固定标识 |
| --- | --- |
| EvidenWeft 证据端点及空间域实验 | 提交 `cf8643b4b22907f4cd4ec5d6c82abd48bbb0c7b4` |
| 配对提名测量入口 | Git blob `8211a172ae0ad680eda4ee107659c31d4bff831a` |
| 端点评测及合并目录运行入口 | Git blob `5eb1f4693d95c9b1b4c3b4a265345184910725da` |
| 不规则空间域评测入口 | Git blob `b60ef163d4bbf662e3a76ba46b5084b484703e66` |
| VisuReach 计算与交付分离研究实现 | 提交 `887a8f5bf6075485906c97641f801f3ea83aa98a`，缓存契约 `visureach-amr-computation-v3` |

EvidenWeft 配对研究臂只在专用评测入口生成研究目录。AMR 调用的仍是冻结发布插件的比较、原图及证据账本。评测回源与产品默认算法都可以按冻结绑定复现。

[阶段十一证据回归报告](https://github.com/AporiFell/EvidenWeft/blob/cf8643b4b22907f4cd4ec5d6c82abd48bbb0c7b4/research/stage11/REPORT.md)

## 阶段十二 ROI 研究绑定

EvidenWeft 提交 `66140e2787bdcce3c188c7fb8f63caabaf840c13` 的 `benchmark/stage12.py` 为 Git blob `5307ad7e63e04bdf6a8b397efd4989a16bcdacd2`。它从相同签名粗池和原图生成四种局部或全图对照。VisuReach DSH 自主对照冻结在宿主提交 `3416aebf7209d38001590c7a52a3f866d74827f8`，采用发布版 `042988e533dbb4a3c4afd947ab16d9fc857bc922` 运行时树。研究候选 C 目录与关闭空间提示的 D 目录、粗池、源像素和基础工具一致。宿主的可选精确支持读取另经工程实测，自主对照使用冻结的原始工具配置。

[ROI 实测参考](https://github.com/AporiFell/EvidenWeft/blob/66140e2787bdcce3c188c7fb8f63caabaf840c13/research/stage12/ROI_ABLATION_REPORT.md) · [VisuReach 研究配置](../research/roi/README.md)

## 阶段十三初始目录对照

EvidenWeft 比较与时间细化计划固定在提交 `47763f7f17fc563d47021296815332ffc2447b7b`。U、B0、C 取同一真实粗池八个地址。原图交付及共同工具仍由 `042988e533dbb4a3c4afd947ab16d9fc857bc922` 提供。现有 AMR 与观察修订后端直接重用。研究配置将目录工具投影成仅地址与时间。候选 C 的局部证据表达独立保留，阶段十三的 Agent 目录对照不注入该类导航提示。

[阶段十三独立研究入口](../research/core/README.md)

## 阶段十四多维证据研究绑定

EvidenWeft 源帧密度、实际原图及选择研究固定在提交 `5574ccdae650d66c6c9a3977960c28120fcae67d`。运行时继续验证 B0 的源码树 SHA-256 `57a43c1385b87ff06a864ae25d5ecf05afc7dc36017b5bf77480329f6d332996`。VisuReach 实际宿主载入独立入口 `research/dimensions/index.mjs`，验收实现提交 `0ec659829370a44ee8237108615bec5c306d295e`。基础目录源 SHA 由实际开片验证，阶段十二 C 研究目录另核对签名。没有更换正式安装包。

工具使用同一目录和证明存储。新说明只按需展开。完整理由、根、真实参照与局部测量可分别读取。扫描提出的范围交由已有 AMR 细化，细化本身零图，精确或时间回查仍从原片独立读取。本轮验收为宿主功能，未测试付费模型观察。

[阶段十四多维入口与复现](../research/dimensions/README.md) · [算法实验](https://github.com/AporiFell/EvidenWeft/blob/5574ccdae650d66c6c9a3977960c28120fcae67d/benchmark/STAGE14.md)

## 阶段十八统一研究候选

研究入口只绑定 EvidenWeft `cc08873b7108f37a46fb9a107ce6d7932553a358` 产生的经签名目录和证据包，本地读取校验源 SHA、运行时钟、实际算法字节及受消费文件哈希。允许该提交的 LF 与 CRLF 导出。AMR 的缓存也绑定算法提交和签名研究计划，保留正式 VisuReach 0.6.0 独立入口。研究模式 A–D 复用同源、同目录及合法原片访问。已有 Figure 1/2 结果保留，实际研究证据作为带计算根的可查附层。

[VisuReach 研究入口](../research/stage18/README.md) · [EvidenWeft 复现](https://github.com/AporiFell/EvidenWeft/tree/cc08873b7108f37a46fb9a107ce6d7932553a358/research/stage18)

## Integrated Candidate 01（IC-01 / `@local/dsh-video-observer@0.7.0-rc.1`）

`integration/visureach-ic01` 分支在保留 `v0.6.0`（`index.js`、`vendor/P2_24`、`frameLimit: 0`）全部经典回归与工具契约的同时，以 `ic01_plugin.js` + `ic01_tools.js` + `python/ic01_bridge.py` 集成以下冻结组件：

| 依赖仓库 | 分支 / 基线提交 | 冻结来源 | 在 IC-01 中的角色 |
|---|---|---|---|
| `AporiFell/EvidenWeft` | `integration/visureach-ic01` (`04ba762e67653d9f7c240976332a364eb6fc52ba`) | Stage 18 `6966b19`、Stage 19 `0d82df2`、CR-07 `c92da96` | `evidenweft_runtime`：全源真实时钟索引、`R0/R3/R4/E`、只读多视图、`context_resample`、AMR 作用域、DACF 实验标定与动态权重 |
| `AporiFell/PrediLoom` | `integration/visureach-ic01` (`f55faec198cc1e58db686ce9d16d8aae61c3f1a3`) | PL-04 `a69d0c2` + 联合可满足性修复 | 纯标准库结构化观察需求检索与三值动态权重摘要（`requirement_query`、`requirement_expand`，完全可选） |
| `AporiFell/EvidenWeft-Archive` | `integration/visureach-ic01` (`579735fbd1f5771f0db49a7485795496cb085043`) | Archive PR #1/#2 + Stage 18/19/CR-02..07 工具与脱敏结果 | 历史研究实验工具、协议锁、脱敏汇总与可追溯归档 |
| `AporiFell/dsh-visureach` | 基线 `4b600cc0aa31244098024da4d2c570424f2acfec` | Stage 18 `b049a43`、Stage 19 `b2b67c0`、目录 `4b600cc` | DSH Cordis / MCP 宿主接入、动态披露与静态回退、原图交付、修订台账与独立重解码校验 |

[EvidenWeft B0 配置](https://github.com/AporiFell/EvidenWeft/blob/research/bwi-01/benchmark/B0.json) · [独立开发流程](https://github.com/AporiFell/EvidenWeft/blob/research/bwi-01/WORKFLOW.md) · [IC-01 集成清单](ic01/INTEGRATION_MANIFEST.md)

## CR-08 候选

独立分支 `research/cloud-cr08` 仅在 IC-01 入口默认执行源绑定。
显式调用 `video_open({path, analysis:"full"})` 运行完整参考流程。
CR-08 冻结、依赖及工程验收见 [docs/cr08](cr08/)。

## ISI-01/02 集成候选

该候选在独立集成分支上使用完整合同原型（包含 ISI-01 的触发器投影与
ISI-02 的按需分析 PNG），绑定 EvidenWeft 集成提交
`323df669bb806984e18c25b3a75756504d646491`（从 `99541c4699c34150ff4d02961aa16874b44f88a3` 继承共享全局窗特征）
及未修改的 PrediLoom `9e212088c930bce2e02d24ef74dbc337ab0a0726`。
IC-01 入口默认启用 `isi02FeatureStorage: "zlib"` 与
`isi02LazyTriggerRasters: true`；显式关闭开关仅用于兼容诊断。此候选需要配套的
EvidenWeft `0.7.0rc3`，不能用 CP03 的 `0.7.0rc2` 代替。

运行时以实际 Python 安装内容、VisuReach 桥接与算法内容、解码器及依赖版本生成缓存
身份；为适应 Windows 路径长度，完整源及运行时身份被哈希到较短的缓存目录名，载入时
仍逐项核对完整身份。新目录不会直接复用旧目录。部署与实验须使用候选版本锁中的具体
安装包哈希和配置，不能隐式依赖其他源码目录。
`video_open` 仍仅绑定真实源时钟，不自动计算视觉测量或交付图片。
