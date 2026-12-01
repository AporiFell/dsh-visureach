# 只改变初始目录的离线研究配置

各条件使用同一冻结 VisuReach 0.6.0 后端、源文件、来源权限、工具、图像像素和底层 B0 缓存。研究包装只修改初始目录工具的地址投影。相同时间单位、说明和输出格式用于所有条件。目录没有维度、ROI、答案和事件名称。基础工具继续提供相同原视频回源、裁切、计算和引用。B0 缓存信息可由共同工具在各条件中查询。用户可以自主扩大观察范围。

从共同工作区运行 `python bwi01/git/dsh-visureach/research/core/run_native.py --case h01 --b0 <frozen-h01-result> --selected <signed-h01-selection> --out <new-session-dir>`。Native DSH 使用 deepseek-account / deepseek-flash / max。每个地址组运行两个独立会话。`receipts.py` 把实际附件挂回原生 PTS 与原图 SHA，区分初始目录外、粗池外和后续模型答复。

`check_temporal.mjs` 复用现有 AMR 研究宿主，分开执行变化触发、工程范围查询、子节点测量和显式原图交付。目标 PTS 只用于事后验收节点。`check_revision.mjs` 使用两个阶段十二历史错误重新检查正式宿主的原图签名和观察修订。签名成立不能代替语义复核。
