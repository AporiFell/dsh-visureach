# 实际宿主状态

| 项目 | 实际状态 |
|---|---|
| npm / wheel 打包、安装及卸载 | 在 Windows 上从源码构建 `evidenweft_runtime-0.7.0rc1` 与 `prediloom-0.4.0rc1` 两个 wheel 并安装入清洁 Python `venv`（无源码路径环境变量可正常导入并跑通全套测试）；通过 `npm pack` 生成 `@local/dsh-video-observer@0.7.0-rc.1` `.tgz`，实测 `npm install`/`uninstall` 后确认包目录消失。 |
| 标准 MCP stdio | 使用解包后的 `package/mcp_stdio.js` 处理 JSON-RPC。A、B、C 实得 **7、38、40** 个工具，B/C 只差 `requirement_query` 与 `requirement_expand`。C 实测打开源、CR-05 只读视图、CR-07 `reference_sample`、AMR 细化、元数据零自动出图及显式原图 PNG。 |
| 独立 DSH ToolRuntime SDK | 实际加载官方 `@deepseek-ai/dsh-tools@0.2.0-rc.2`、`@deepseek-ai/dsh-scope@0.2.0-rc.2` 与 `@deepseek-ai/cordis@4.0.5`。C 默认 **10** 个核心工具，按会话经 `observer_guide` 解锁；跨会话完全隔离。显式关闭动态注册（`supportsDynamicRegistration: false`）后，真实 ToolRuntime 实际注册全部 **40** 个工具。 |
| Windows DSH 主运行时（`dsh-primary-runtime`） | 在本机实装 Windows DSH 主运行时 `%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe`（Node `v24.21.0`）上跑通完整 `host.mjs`（ToolRuntime SDK + MCP A/B/C）；另核验该目录自带 Python `3.12.14` 预装 `numpy`/`Pillow` 但缺少 `opencv-python-headless`，因此在 Windows 桌面部署须在插件配置指定带完整视觉栈的 `pythonPath`（例如上述清洁 `venv`）。 |
| Windows 桌面 DSH 与 `@deepseek-ai/dsh@0.2.0-rc.2` CLI | 本机已安装 `deepai-code-desktop`（`desktopVersion: 0.2.2-rc.3`），其 `%USERPROFILE%\.dsh\profiles\desktop\package.json` 已存在工作区插件布局，审计期间未改动用户实机桌面配置，也未启动带 GUI 窗口的 Electron 实例。此外完整 `@deepseek-ai/dsh@0.2.0-rc.2` 全量包在本机网络条件下通过 npm/pnpm 安装超时未完成。 |
| 跨接口原图一致性 | 同源 `time_base 1/1000`，实际目录外 PTS `107` 在 A/B/C、标准 MCP 与独立 DSH ToolRuntime 下的 PNG SHA-256 一致；AMR 节点与再采样交付 **0** 张自动图片。 |
| 付费模型与私有 B0 素材 | 实测模型轮数为 **0**；17 段 B0 私有原片与 `benchmark/` 标注不在本机磁盘（仅含 `D:\LLM\video-exp\p228\synth` 合成样例），历史实拍回归如实标为不可用，未伪造。 |

[标准 MCP 与 SDK 收据](results/host-results.json) · [真实 SDK 静态回退](results/sdk-fallback.json) · [5 片对照与功能补全](FUNCTIONAL_PARITY_REPORT.md)
