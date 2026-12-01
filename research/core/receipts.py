"""Audit DSH attachments against source ledger and frozen initial directory."""
import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def jsonlines(path):
    if path.exists():
        for line in path.read_text(encoding="utf-8-sig").splitlines():
            if line.strip():
                yield json.loads(line)


def audit(folder):
    result=read(folder/"result.json")
    plan=read(folder/"plan.json")
    initial={r["pts"] for r in plan["frames"]}
    cache=folder/"cache"
    manifest=read(cache/"observer-index-v5"/(plan["source_sha256"]+"-fps5")/"manifest.json")
    pool={row["pts"] for row in manifest["pool"]}
    ledger=defaultdict(dict)
    for entry in jsonlines(cache/"active-journal-v3"/(result.get("session","unavailable")+".jsonl")):
        if entry.get("video_sha256")!=plan["source_sha256"]:
            continue
        if entry.get("event") in ("delivery_request","source_resample"):
            for row in entry.get("frames",[]):
                if row.get("attachment_sha256"):
                    ledger["sha256:"+row["attachment_sha256"]][row["evidence_id"]]=row|{"type":"original"}
        if entry.get("event")=="derived_image":
            ledger["sha256:"+entry["attachment_sha256"]][entry["derived_id"]]=entry|{"type":"crop"}
    tool_trace=list(jsonlines(folder/"calls.jsonl"))
    rounds=[]
    all_originals=set()
    for turn in result["rounds"]:
        accumulated={}
        admitted=[]
        for img in turn["images"]:
            identifier=img["attachment"]["attachmentId"]
            choices=ledger[identifier]
            ref=img["evidence_id"]
            if ref not in choices and len(choices)==1:
                ref=next(iter(choices))
            row=choices.get(ref)
            receipt={"reference":ref,"attached_sha":identifier,"kind":row["type"] if row else "unmatched",
                     "later_model_message":img["followed_by_model_reply"],"pts":row.get("pts") if row else None,
                     "bytes":img["attachment"].get("bytes",0),"size":[img["attachment"]["width"],img["attachment"]["height"]]}
            if row and row["type"]=="crop":
                receipt["parent"]=row["parent_evidence_id"]
            if row and row["type"]=="original":
                receipt.update(in_initial_directory=row["pts"] in initial,in_coarse_pool=row["pts"] in pool)
                if img["followed_by_model_reply"]:
                    all_originals.add(row["pts"])
            if ref and receipt["later_model_message"]:
                accumulated[ref]=receipt
            admitted.append(receipt)
        citations=[{"text":f.get("claim"),"kind":f.get("kind"),
                    "citations":[accumulated.get(x,{"reference":x,"kind":"unverified"})
                                 for x in f.get("evidence_ids",[])]} for f in (turn["answer"] or {}).get("facts",[])]
        rounds.append({"stop":turn["stop"],"usage":turn["usage"],"attachments":admitted,"facts":citations,
            "predicted_unknowns":(turn["answer"] or {}).get("unknown",[]),
            "tool_counts":dict(Counter(x["name"] for x in turn["calls"])),
            "tool_text_bytes":sum(x["metadata_bytes"] for x in turn["tool_results"]),
            "tool_errors":sum(bool(x["error"]) for x in turn["tool_results"])})
    return {k:result[k] for k in ("case","arm","repeat","id","max_route_verified","complete","wall_seconds","source_sha256")} | {
        "rounds":rounds,"attempt_folder":folder.parent.name,"initial_pts":sorted(initial),
        "distinct_original_pts_after_response":sorted(all_originals),
        "distinct_new_original_addresses":sorted(all_originals-initial),
        "distinct_outside_coarse_pool_addresses":sorted(all_originals-pool),
        "host_wall_ms":sum(x.get("elapsed_ms",0) for x in tool_trace),
        "source_resample_requests":[x["arguments"] for x in tool_trace if x.get("tool")=="source_resample"]}


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--runs",type=Path,nargs="+",required=True)
    p.add_argument("--out",type=Path,required=True)
    a=p.parse_args()
    rows=[audit(r.parent) for parent in a.runs for r in sorted(parent.glob("session-*/result.json"))]
    a.out.write_text(json.dumps(rows,ensure_ascii=False,indent=2),encoding="utf-8")
