# 实际宿主状态

| 项目 | 实际状态 |
|---|---|
| npm 安装及卸载 | 独立 npm 前缀实际安装审计 tarball，卸载后确认包路径消失。 |
| 标准 MCP stdio | 使用解包后的正式入口处理 JSON-RPC。A、B、C 实得 7、35、37 个工具，B/C 只差两个需求检索工具。C 实测打开源、元数据零自动出图及显式原图 PNG。 |
| 独立 DSH ToolRuntime | 实际加载官方 0.2.0-rc.2 SDK、Cordis 与 ScopedLayers。C 默认 10 个核心工具，按会话解锁。显式关闭动态注册后，真实 ToolRuntime 实际注册全部 37 个工具。 |
| 完整 DSH SDK profile | 官方 `@deepseek-ai/dsh@0.2.0-rc.2` CLI 及真实插件 Loader 在隔离 profile 安装审计 tarball。真实已登记的两套会话复核动态可见性。通过正式 ToolRuntime 及附件服务交付同一目录外原图，并收到正常 shutdown 回执。 |
| 跨接口原图 | 同源 time_base 1/1000，实际目录外 PTS 107 在 A/B/C、标准 MCP、独立 SDK 和完整 DSH 下的 PNG SHA‑256 一致。 |
| 模型与本地桌面 | 完整宿主探针只提供确定性的模型图像能力元数据，真实模型轮数为零。真实模型渠道、桌面与 Windows 安装未验证。 |
| 私有素材 | 17 段 B0 私有原片和标注未提供，固定实拍回归未执行。 |

完整宿主使用实际安装的包根 `index.js`。收据中的运行 PID 与 DSH 进程相同，包相对路径处于官方 profile node_modules。独立 ToolRuntime 测试和标准 MCP 测试使用不同的传输和生命周期。模型能力元数据替身没有替换真实 DSH 会话、工具注册、原片解码或附件服务。[标准 MCP 与 SDK 收据](results/host-results.json) · [真实 SDK 静态回退](results/sdk-fallback.json) · [完整 DSH 收据](results/full-dsh.json)
