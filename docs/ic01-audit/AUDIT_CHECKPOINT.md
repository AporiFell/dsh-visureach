# IC‑01 历史暂停点

审计已恢复并完成。本页保留暂停时的记录。[最终结论](INDEPENDENT_AUDIT_REPORT.md)

本目录保存已核验进度和报告草稿。正式审计仍待完成。四个冻结仓库的分支与 SHA 已逐一对照远端。可继续使用同一云端工作区的三个独立审计工作树，以及仓库外的打包、日志与合成素材缓存。[版本锁](RELEASE_CANDIDATE_LOCK.json)

- 动态属性矩阵与 A/B/C/D 再采样修复已经提交。实际 npm 包通过三轮链式引用和第四轮范围复查，以及跨会话、源和版本拒绝测试。EvidenWeft 5 项，PrediLoom 39 项自动测试通过。五段素材逐 PTS 对照确认 D1–D6 提名及原生谓词，micro 与 flash 的稀疏次序结果复现。[动态权重](DYNAMIC_WEIGHT_AUDIT.md) · [再采样](CONTEXT_RESAMPLING_AUDIT.md) · [算法对照](ALGORITHM_PARITY_REPORT.md)
- 已验证独立 Python wheel、实际 npm tarball 及 npm 卸载。A/B/C 共用源和原图权限，目录外原图在标准 MCP 与真实 DSH ToolRuntime 的哈希一致。完整 DSH CLI 0.2.0-rc.2 已安装候选，正式 SDK 配置已加载插件并确认正常退出。完整宿主的直接工具探针和 DSH 侧卸载结论尚未定稿，以保存的收据为准。[打包宿主回执](results/host-results.json) · [完整 DSH 加载回执](results/full-dsh.json)
- 已记录 Figure 1 空间侧车、真实 AMR 以及 CR‑07 正式入口的迁移缺口。私有 B0 没有原片和标注。真实模型轮数为零。A/B/C 真实观察协议已起草。[实验协议](AGENT_EXPERIMENT_PROTOCOL.md)

续作应完成完整 DSH 探针复核与插件卸载、独立复现脚本端到端校验、安装与宿主报告及综合审计结论。当前草稿不构成发布授权。
