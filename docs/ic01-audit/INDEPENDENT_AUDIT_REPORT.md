# VisuReach IC‑01 独立审计结论

**现有候选具备开始限定范围的真实 Agent 观察预试验的工程条件。完整迁移验收尚未通过。** 可按已实测的 A/B/C 条件在标准 MCP 或已安装的 DSH SDK profile 上比较时间导航、当前视觉能力与可选需求检索。实验目标须与实际工具契约一致。完整对照仍依赖 Figure 1 空间侧车、真实 AMR 细化和 CR‑07 策略产品入口补齐后的重新验收。[实验协议](AGENT_EXPERIMENT_PROTOCOL.md) · [算法迁移](ALGORITHM_PARITY_REPORT.md)

## 已独立验收

- 四仓库冻结引用与指定远端提交相符。Archive 的 120 项声明 Git blob 均与冻结源码及归档文件相符。工作在独立审计分支，发布分支与正式 Release 保持冻结。[冻结及审计锁](RELEASE_CANDIDATE_LOCK.json) · [归档回执](results/archive.json)
- 实测五段、825 个真实源地址。D1–D6 正常提名和 CR‑06 原生属性判定逐项一致。在 micro 完成逐维关闭。另在实际出现五条 D4 提名的 parallax 证明关闭 D4 对其余五维无影响。两个 Stage 18 同源独立复跑共 823 个比较根，R0/R3/R4 实际测量与 E 的 178 个离散链一致。micro 和 flash 的稀疏顺序逐地址一致。[算法对照](ALGORITHM_PARITY_REPORT.md) · [D4 非空关闭](results/active-d4-shutdown.json)
- 动态权重修正了全局频率复用及缺失被当作失败的问题。A/B/C/D 各有实际执行路径，已验证三轮引用式采样和第四轮局部复查。可回退访问原结果，跨会话、源和版本引用被拒绝。原图依然允许独立读取。[动态权重](DYNAMIC_WEIGHT_AUDIT.md) · [再采样](CONTEXT_RESAMPLING_AUDIT.md)
- EvidenWeft 5 项，PrediLoom 39 项测试通过。新增的独立可能世界验证运行 4,344 份表单和 27 种能力状态，覆盖多条 AND/OR、否定、排除及两类无约束回答。渐进展开保留全部兼容能力，和完整选项逐字段对等。权重为可选的外部三值证据。[需求输出及真实调用](results/host-results.json)
- 干净 Python 环境、npm 打包解包、标准 MCP、真实 ToolRuntime 和完整 DSH 官方 SDK profile 安装、原图交付及卸载均有实测。标准 MCP 的 A/B/C 工具数量为 7/35/37。所有模式原片、原图质量和权限一致。[安装报告](CLEAN_INSTALL_REPORT.md) · [真实宿主状态](REAL_HOST_STATUS.md)

## 运行成本

对打包候选在 83 帧的 masked-return 上转发真实 FFmpeg 和 FFprobe 命令并记录启动次数。冷建索引包含完整源注册与关系，启动两次原始光栅解码。首次请求原生属性矩阵再启动一次原始光栅解码。第二次测相同权重、A 提名交叉、热 B 与带 ROI 的热 D 均没有启动 FFmpeg 或 FFprobe。C 仅输出需进入稀疏计算的选定 PTS，仍可能解码视频编码所依赖的前段。当前 `amr_scope` 枚举会探测全时钟；显式 DACF 建议还会进行一次全片光栅扫描。运行次数与实际解码像素总量分别解释。[进程计量](results/cost-results.json)

渐进需求输出、再采样和证据视图首屏只给摘要或有限预览，完整测量通过证据引用分页。一次测试的渐进与完整需求输出为 9,748 和 12,065 字节。限制作用于元数据页面，原片访问权限和取证次数独立于分页。[宿主字节与回源](results/host-results.json)

## 仍待完成的实际验收

Figure 1 的 Stage 18 空间侧车缺失，Figure 2 本轮同源局部关系匹配。正式 AMR 入口返回真实范围候选，尚未迁移 Stage 18 父子细化和子范围实际计算。CR‑05 目前是可运行的索引投影，旧排序及其覆盖率需要独立对照。CR‑07 核心策略五片同序，可调用的产品入口尚缺。私有实拍 B0、DSH 桌面、Windows 和真实模型渠道未执行。实际模型理解效果须由独立评审核验。[差异明细](ALGORITHM_PARITY_REPORT.md) · [实验记录规范](AGENT_EXPERIMENT_PROTOCOL.md)
