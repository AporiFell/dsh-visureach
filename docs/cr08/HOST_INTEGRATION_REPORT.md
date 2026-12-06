# 宿主集成与安装验收

以 VisuReach `1764586d1398dddbec3b35c68b266f86f78d8c1d` 的 Git 归档执行 `npm pack`。包 SHA-256 为 `100e7e3f7d76818aa7f15eda9a486ae1036b1f7f3bb38d323920924a07b274c9`。在新目录用 npm 安装该 tarball 和 DSH `0.2.0-rc.2`，新 Python venv 用源码构建并安装锁定 EvidenWeft 与 PrediLoom。清除显式路径变量后验证了两个模块从新 venv 的 `site-packages` 导入。安装烟雾测试结束后在该 npm 前缀卸载候选，确认包文件已移除。

实际 DSH ToolRuntime `0.2.0-rc.2` 以正式包入口注册。动态模式最初有 10 个工具，按会话披露了 `context_resample`，另一会话的工具表及源绑定保持独立。真实 MCP stdio 静态表为 40 个工具。真实 SDK 在初次验收中拒绝 `type: ["integer","null"]`，候选改用可缺省计数和明确的 `visual_computation` 状态，再打包通过了 SDK 检查。

开片缓存仅含 `catalog.json`、`clock.json`、`manifest.json` 和 `wave.json`。两条宿主路径原样交付 PTS 600 的同一张 PNG，SHA-256 为 `c9367bb4653e77485a453c22a6f4c48123b329d1bd8f1b3db9b27dc3d7f103da`。仅显式原图请求产生图片。没有模型请求。

已验证实际 SDK 的工具注册、动态披露、输出序列化与包的 MCP 入口。SDK 测试用确定的原图存储实现，不依赖付费模型。AGY 的 BM 整宿主、Windows 安装及真实 Agent 观察回归待执行。由于远端无法核实 BM 优化分支，AGY 需要核对候选与其 `20e586f` 本地分支的集成差异后再取代现有 BM 构建。结果收据见 [host.json](results/host.json)。

独立 VFR 留出经 MCP 以分页回源成功交付 49/49 个真实 PTS，序号与 FFprobe 全部相同。常规序列没有累计观看限制。显式 DACF 仍返回实验性范围和真实 ROI；`wave_query` 与 CR-05 的空间排序可用，空间排序仅请求空间侧车，没有触发关系臂。具体见 [补充工具收据](results/additional-tools.json)。
