# CR-08

本目录保存 IC-01 需求执行候选的对照和复现脚本。运行依赖已固定在版本锁中。默认开片返回完整真实帧地址和时钟，视觉查询按请求构造计算范围。历史完整索引通过 `video_open({path, analysis:"full"})` 显式运行。

## 复现

准备同一 Python 3.12 环境（具体版本见 [版本锁](RELEASE_CANDIDATE_LOCK.json)）及 Node、FFmpeg、ffprobe。分别签出版本锁中的候选与冻结全量对照。以下参数是对应工作树和独立产物目录。

```sh
python docs/cr08/generate_clips.py /tmp/cr08-holdout.mp4 holdout
python docs/cr08/run_benchmark.py --out /tmp/cr08-comparison \
  --plugin "$VISUREACH_CANDIDATE/video_observer_offline060" \
  --runtime "$EVIDENWEFT_CANDIDATE" \
  --frozen-plugin "$VISUREACH_BASELINE/video_observer_offline060" \
  --frozen-runtime "$EVIDENWEFT_BASELINE" \
  --prediloom "$PREDILOOM_BASELINE" \
  --python "$(command -v python)" --video /tmp/cr08-holdout.mp4
python docs/cr08/compare_runs.py /tmp/cr08-comparison
```

生成器的 `development` 选项可重跑开发素材。算法回归从 EvidenWeft 候选根目录调用 `EVIDENWEFT_VISUREACH_RUNTIME="$VISUREACH_CANDIDATE/video_observer_offline060" python -m unittest discover -s tests -v`。另在安装了锁定 `@deepseek-ai/dsh@0.2.0-rc.2` 与已打包 VisuReach 的干净 npm 工作目录运行以下检查。

```sh
node docs/cr08/check_host.mjs "$NPM_TREE/node_modules/@local/dsh-video-observer" \
  "$NPM_TREE/node_modules" "$(command -v python)" /tmp/cr08-holdout.mp4 /tmp/cr08-host
```

合成源、完整中间缓存与原图附件由脚本现场生成。仓库只收录可公开的轻量原图哈希、时钟、测量差异与成本收据。历史私有 B0 保留未执行状态。

## 结果入口

- [计算依赖](COMPUTATION_DEPENDENCY_REPORT.md) · [执行架构](DEMAND_DRIVEN_ARCHITECTURE.md) · [作用域与覆盖](SCOPE_AND_COVERAGE_CONTRACT.md) · [缓存复用](CACHE_REUSE_REPORT.md)
- [测量等价性](MEASUREMENT_PARITY_REPORT.md) · [序列基准](REQUEST_SEQUENCE_BENCHMARK.md) · [宿主集成](HOST_INTEGRATION_REPORT.md)
- [版本锁](RELEASE_CANDIDATE_LOCK.json) · [开发差异](results/development/parity.json) · [独立留出差异](results/holdout/parity.json) · [中断恢复](results/holdout/interruption.json)
