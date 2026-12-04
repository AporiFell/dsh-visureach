# 干净安装与卸载

使用 Linux、Python 3.12.14、Node 24.22.3、npm 11.19.1、pnpm 11.25.0 和 FFmpeg/FFprobe 7.1.5。新建 venv，按固定依赖安装 NumPy 2.5.5、opencv-python-headless 5.0.0.93 与 Pillow 13.0.0。从审计提交生成两份独立 wheel，清除源码导入环境变量，再用 Python 隔离模式核对实际导入均落在新 venv 的 site-packages。冻结文档列举的 EvidenWeft 0.1.0 与其实际 wheel 版本不同，本审计锁记录实装 0.7.0rc1。PrediLoom 原冻结提交没有可安装包定义，审计分支新增打包配置，实装 0.4.0rc1。[安装与构建锁](RELEASE_CANDIDATE_LOCK.json)

实际执行 `npm pack`，产生 205 项、464,511 字节的 `0.7.0-rc.1` tarball。204 项包内源码及资源逐字节核对到审计提交。解包目录实际运行 package 根入口、标准 MCP stdio 和 DSH ToolRuntime。从 tarball 完成独立 npm 安装及卸载，卸载后包路径消失。完整 DSH SDK profile 通过官方 CLI 插件管理安装同一 tarball，并从真实 profile 路径启动。[工具和原图收据](results/host-results.json) · [完整 DSH 收据](results/full-dsh.json)

审计中的两个工程问题已登记。npm 默认缓存目录在云端不可写，复现脚本使用工作区专属缓存。首次完整宿主探针错误地把 venv 的 Python 符号链接解析到系统解释器，导致导入失败。探针改用 venv 的绝对启动路径后实际加载并完成原图交付。

从 VisuReach 审计工作树执行下列命令。各路径为冻结源码工作树或独立输出目录。素材参数可指向已经按签名生成的 CR‑07 scratch；缺少素材时脚本复用 CR‑07 生成器。Python wheel 的构建产物可能随 ZIP 时间戳变化，以源码内容和实际导入核验为依据，锁内保留审计期间的实例摘要。

```bash
docs/ic01-audit/scripts/reproduce.sh \
  /path/to/evidenweft-audit /path/to/prediloom-audit /path/to/archive-frozen \
  /path/to/evidenweft-cr07 /path/to/research-scratch /path/to/new-audit-output
```

完整 DSH SDK 配置和标准 MCP 入口均在 Linux 实测。DSH 桌面、Windows 版本和真实模型渠道仍未运行。

第二次从空输出目录安装并运行整个主复现链。npm tarball 的 SHA‑256 完全一致，Python wheel 中的 22 份 EvidenWeft 和 11 份 PrediLoom 源文件逐字节匹配各自锁定提交。五段对照、归档、工具收据及原图复现，官方 DSH 与 npm 两条卸载路径均完成。实验输入复用已按 SHA 核对的合成素材。[干净复跑回执](results/clean-replay.json) · [实际测试日志](results/test-summary.txt)
