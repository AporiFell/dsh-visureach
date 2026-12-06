"""Deterministic, model-free result summarizer for VisuReach-BM01.

Reads TASK_MANIFEST.json, RUN_INDEX.json (if present), and per-run directories
under D:/vbm01/runs/, verifies native attachments and ReceiptJournal integrity,
computes auxiliary metrics (wall time, tokens, peak proxy CNY, delivered images,
unique PTS/frames, repeat deliveries, tool failures), and updates RUN_INDEX.md
and EXECUTION_AND_COST.md without invoking any LLM.
"""
from __future__ import annotations

import hashlib
import json
import sys
from collections import Counter
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RUNS_ROOT = Path("D:/vbm01/runs")
PEAK_USD_PER_M = {
    "inputTokens": Decimal("0.30"),
    "cacheReadTokens": Decimal("0.006"),
    "cacheWriteTokens": Decimal("0.30"),
    "outputTokens": Decimal("1.20"),
}
CNY_PER_USD = Decimal("7.50")


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def calc_cost_usd(usage: dict[str, int]) -> Decimal:
    return sum(Decimal(usage.get(k, 0)) * rate for k, rate in PEAK_USD_PER_M.items()) / Decimal(1_000_000)


def read_committed_jsonl(path: Path) -> tuple[list[dict], int]:
    rows: list[dict] = []
    torn = 0
    if not path.exists():
        return rows, torn
    with path.open("rb") as f:
        for line in f:
            if not line.endswith(b"\n"):
                torn += len(line)
                break
            rows.append(json.loads(line))
    return rows, torn


def summarize_run(run_dir: Path) -> dict:
    result_path = run_dir / "result.json"
    receipts_path = run_dir / "sdk-receipts.jsonl"
    result = json.loads(result_path.read_text(encoding="utf-8")) if result_path.exists() else {}
    rows, torn_bytes = read_committed_jsonl(receipts_path)
    events = [r["notification"]["params"]["event"] for r in rows if r.get("notification", {}).get("method") == "session.event"]

    tool_calls = [e["data"] for e in events if e.get("type") == "tool/call"]
    tool_results = [e["data"] for e in events if e.get("type") == "tool/result"]
    assistant_msgs = [e["data"] for e in events if e.get("type") == "assistant/message"]
    turn_ends = [e["data"] for e in events if e.get("type") == "turn/end"]

    failed_calls = 0
    delivered_images = []
    seen_hashes = Counter()
    for idx, e in enumerate(events):
        if e.get("type") != "tool/result":
            continue
        d = e["data"]
        msg = d.get("message", {})
        if d.get("error") or msg.get("isError"):
            failed_calls += 1
        later_reply = any(events[j].get("type") == "assistant/message" for j in range(idx + 1, len(events)))
        for block in msg.get("content", []):
            if block.get("type") == "image":
                att = block.get("attachment", {})
                aid = att.get("attachmentId", "")
                digest = aid.removeprefix("sha256:")
                obj_path = run_dir / "data" / "attachments" / "v1" / "objects" / digest[:2] / digest
                verified_bytes = obj_path.exists() and sha256_file(obj_path) == digest
                seen_hashes[digest] += 1
                delivered_images.append({
                    "attachmentId": aid,
                    "width": att.get("width"),
                    "height": att.get("height"),
                    "bytes": att.get("bytes"),
                    "name": att.get("name"),
                    "verified_on_disk": verified_bytes,
                    "later_model_reply": later_reply,
                })

    usage = Counter()
    for m in assistant_msgs:
        for k, v in (m.get("usage") or {}).items():
            if isinstance(v, int) and not isinstance(v, bool):
                usage[k] += v
    excl_total = (
        usage.get("inputTokens", 0)
        + usage.get("cacheReadTokens", 0)
        + usage.get("cacheWriteTokens", 0)
        + usage.get("outputTokens", 0)
    )
    if "totalTokens" not in usage:
        usage["totalTokens"] = excl_total

    cost_usd = calc_cost_usd(dict(usage))
    cost_cny = cost_usd * CNY_PER_USD
    stop_reason = turn_ends[-1].get("reason") if turn_ends else result.get("stop")

    return {
        "run_id": run_dir.name,
        "task_id": result.get("task_id"),
        "condition": result.get("condition"),
        "state": result.get("state", "unknown"),
        "stop_reason": stop_reason,
        "wall_seconds": result.get("wall_seconds"),
        "journal_lines": len(rows),
        "journal_torn_bytes": torn_bytes,
        "tool_call_count": len(tool_calls),
        "tool_failure_count": failed_calls,
        "tool_failure_rate": round(failed_calls / len(tool_calls), 4) if tool_calls else 0.0,
        "delivered_image_count": len(delivered_images),
        "unique_image_hashes": len(seen_hashes),
        "repeat_image_deliveries": sum(c - 1 for c in seen_hashes.values() if c > 1),
        "all_images_verified_on_disk": all(i["verified_on_disk"] for i in delivered_images),
        "usage": dict(usage),
        "peak_proxy_usd": float(cost_usd),
        "peak_proxy_cny": float(cost_cny),
        "result_path": str(result_path) if result_path.exists() else None,
        "receipts_path": str(receipts_path) if receipts_path.exists() else None,
    }


def write_reports(manifest: dict, runs: list[dict]) -> None:
    completed_keys = {(r["task_id"], r["condition"]) for r in runs if r["state"] == "completed"}
    conditions = ["A", "B", "C", "P1", "P2"]
    pending = [
        {"task_id": t["task_id"], "condition": cond, "round1_pilot": t.get("round1_pilot", False)}
        for t in manifest["tasks"]
        for cond in conditions
        if (t["task_id"], cond) not in completed_keys
    ]

    summary_json = {
        "benchmark": manifest["benchmark"],
        "version": manifest["version"],
        "completed_runs": len(runs),
        "pending_slots": len(pending),
        "total_peak_proxy_cny": round(sum(r["peak_proxy_cny"] for r in runs), 6),
        "runs": runs,
        "pending": pending,
    }
    (ROOT / "RUN_SUMMARY.json").write_text(json.dumps(summary_json, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    run_lines = [
        "# VisuReach-BM01 运行索引 (RUN_INDEX)",
        "",
        f"- 基准版本: `{manifest['version']}`",
        f"- 已记录真实观察轨迹: **{len(runs)}**",
        f"- 尚未启动任务槽位: **{len(pending)}**（等待用户批准下一轮付费计划后按批执行）",
        "",
        "## 1. 历史已曝光诊断案例（非留出评测）",
        "",
        "| Case | Source SHA-256 | 目录 | 说明 |",
        "|---|---|---|---|",
        "| IC01 `siphon-sequence` (`V02`, A/B/C) | `a0abdbdaf90fbf9763317e321f0d42bcb6cd4092134db6e452a9ed58c9063362` | `D:/ic01n` | 已在 IC-01 中曝光，仅作诊断参考，不计入独立留出成绩 |",
        "",
        "## 2. 本基准真实 Agent 轨迹",
        "",
        "| Run ID | Task | Condition | State | Tools (Fail) | Images (Unique) | Wall (s) | Proxy CNY | Receipt |",
        "|---|---|---|---|---:|---:|---:|---:|---|",
    ]
    if not runs:
        run_lines.append("| *(尚无付费真实轨迹；第一层无付费确定性基准已完成)* | — | — | — | — | — | — | — | — |")
    else:
        for r in runs:
            run_lines.append(
                f"| `{r['run_id']}` | `{r['task_id']}` | `{r['condition']}` | `{r['state']}` | "
                f"{r['tool_call_count']} ({r['tool_failure_count']}) | {r['delivered_image_count']} ({r['unique_image_hashes']}) | "
                f"{r['wall_seconds']} | {r['peak_proxy_cny']:.4f} | `{r['receipts_path']}` |"
            )

    run_lines.extend([
        "",
        "*(注：以上已完成之 `T03_micro_transient`, `T04_before_after_occlusion`, `T06_pan_vs_local`, `T08_long_localization` 四项任务已于 Round 1 完整复盘归因与缺陷定位，后续仅作**已曝光回归集**使用，不冒充独立留出评测。)*",
        "",
        "## 3. 待执行任务槽位与 Round 2 留出计划",
        "",
        "| Task | Set Role / Priority | Pending Conditions |",
        "|---|---|---|",
    ])
    round2_priority = {
        "T05_relation_evolution",
        "T07a_endpoints_active",
        "T07b_endpoints_control",
        "T09_real_bottle_flip",
    }
    for t in manifest["tasks"]:
        tid = t["task_id"]
        p_conds = [p["condition"] for p in pending if p["task_id"] == tid]
        if p_conds:
            if t.get("round1_pilot"):
                role = "已曝光回归集 (Exposed R1 Regression)"
            elif tid in round2_priority:
                role = "**Round 2 优先独立留出 (Held-Out Priority)**"
            else:
                role = "后续独立留出 (Held-Out Backlog)"
            run_lines.append(f"| `{tid}` | {role} | {', '.join(p_conds)} |")
    (ROOT / "RUN_INDEX.md").write_text("\n".join(run_lines) + "\n", encoding="utf-8")

    cost_lines = [
        "# VisuReach-BM01 执行进度与费用台账 (EXECUTION_AND_COST)",
        "",
        "## 历史 IC-01 实测参考（不重复计费，不重新运行）",
        "",
        "- 候选 `IC01-WIN-D-JSONFIX-R1`（`V02 siphon-sequence`，C/A/B 三臂）已于 2026-12-05 完成，自然完成 3/3，合计峰值费率折算 proxy **CNY 1.7718**（USD 0.2362，3,578,671 tokens，202 原图 + 20 裁图）。详情见 `D:/ic01n/EXECUTION_AND_COST.md`。",
        "",
        "## VisuReach-BM01 当前费用统计",
        "",
        f"- 第一层（确定性工具验收、插件安装、任务封存）：**CNY 0.0000**（0 次付费模型请求）",
        f"- 第二层真实 Agent 观察已执行场次：**{len(runs)}**",
        f"- 第二层累计峰值代理费用（7.50 CNY/USD）：**CNY {sum(r['peak_proxy_cny'] for r in runs):.4f}**",
        "",
        "| Run ID | Task | Cond | Input | CacheRead | Output | Total Tokens | Proxy CNY | Stop |",
        "|---|---|---|---:|---:|---:|---:|---:|---|",
    ]
    if not runs:
        cost_lines.append("| *(暂无付费轨迹)* | — | — | 0 | 0 | 0 | 0 | 0.0000 | — |")
    else:
        for r in runs:
            u = r["usage"]
            tot = (
                u.get("inputTokens", 0)
                + u.get("cacheReadTokens", 0)
                + u.get("cacheWriteTokens", 0)
                + u.get("outputTokens", 0)
            )
            cost_lines.append(
                f"| `{r['run_id']}` | `{r['task_id']}` | `{r['condition']}` | "
                f"{u.get('inputTokens', 0):,} | {u.get('cacheReadTokens', 0):,} | {u.get('outputTokens', 0):,} | "
                f"{tot:,} | {r['peak_proxy_cny']:.4f} | `{r['stop_reason']}` |"
            )
    (ROOT / "EXECUTION_AND_COST.md").write_text("\n".join(cost_lines) + "\n", encoding="utf-8")


def main() -> None:
    manifest = json.loads((ROOT / "TASK_MANIFEST.json").read_text(encoding="utf-8"))
    runs: list[dict] = []
    if RUNS_ROOT.exists():
        for d in sorted(RUNS_ROOT.iterdir()):
            if d.is_dir() and ((d / "result.json").exists() or (d / "sdk-receipts.jsonl").exists()):
                runs.append(summarize_run(d))
    write_reports(manifest, runs)
    print(f"Summarized {len(runs)} run(s); wrote RUN_SUMMARY.json, RUN_INDEX.md, EXECUTION_AND_COST.md")


if __name__ == "__main__":
    main()
