"""Join native tool attachment receipts to the observation ledger without labels."""
import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def audit(folder):
    session=read(folder/"result.json")
    plan=read(folder/"plan.json")
    clock_dir=folder/"cache"/"observer-index-v5"/(plan["source_sha256"]+"-fps5")
    manifest=read(clock_dir/"manifest.json")
    pool_pts={x["pts"] for x in manifest["pool"]}
    indexed={x["pts"] for x in manifest["pool"] if x["in_catalog"]}
    ledger={}
    by_attachment=defaultdict(list)
    trail=folder/"cache"/"active-journal-v3"/(session["session"]+".jsonl")
    if trail.exists():
        for line in trail.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            row=json.loads(line)
            if row.get("video_sha256")!=plan["source_sha256"]:
                continue
            if row.get("event") in {"delivery_request","source_resample"}:
                for frame in row.get("frames",[]):
                    if frame.get("evidence_id"):
                        ledger[frame["evidence_id"]]=frame|{"kind":"native","event":row["event"]}
            if row.get("event")=="derived_image":
                ledger[row["derived_id"]]=row|{"kind":"crop"}
    for key,row in ledger.items():
        if row.get("attachment_sha256"):
            by_attachment["sha256:"+row["attachment_sha256"]].append((key,row))
    available={}
    rounds=[]
    for stage in session["rounds"]:
        admitted=[]
        for image in stage["images"]:
            candidates=by_attachment[image["attachment"]["attachmentId"]]
            key=image["evidence_id"]
            correspondence=next(((k,value) for k,value in candidates if k==key),
                                candidates[0] if len(candidates)==1 else (None,None))
            name,row=correspondence
            attachment={"kind":row["kind"] if row else "unmatched",
                        "evidence_id":name,"pts":row.get("pts") if row else None,
                        "attachment_id":image["attachment"]["attachmentId"],
                        "image_bytes":image["attachment"].get("bytes",0),
                        "later_model_message":image["followed_by_model_reply"]}
            if row and row["kind"]=="native":
                attachment.update(in_pool=row["pts"] in pool_pts,in_test_catalogue=row["pts"] in indexed,
                                  source_frame=row["source_frame"],native_size=[image["attachment"]["width"],image["attachment"]["height"]])
            if row and row["kind"]=="crop":
                attachment["parent_evidence_id"]=row["parent_evidence_id"]
            if name and attachment["later_model_message"]:
                available[name]=attachment
            admitted.append(attachment)
        facts=(stage["answer"] or {}).get("facts",[])
        citations=[{"claim":fact.get("claim"),"kind":fact.get("kind"),
                    "evidence":[available.get(key,{"evidence_id":key,"kind":"missing"}) for key in fact.get("evidence_ids",[])]}
                    for fact in facts]
        rounds.append({"stop":stage["stop"],"usage":stage["usage"],"seconds":stage["seconds"],
            "tool_counts":dict(Counter(x["name"] for x in stage["calls"])),
            "tool_errors":sum(t["error"] is True for t in stage["tool_results"]),
            "metadata_output_bytes":sum(t["metadata_bytes"] for t in stage["tool_results"]),
            "attachments":admitted,"citation_receipts":citations,
            "unknown":(stage["answer"] or {}).get("unknown",[])})
    calls = [json.loads(line) for line in (folder/"calls.jsonl").read_text(encoding="utf-8").splitlines() if line.strip()]
    return {k:session[k] for k in ("id","case","arm","source_sha256","complete","max_route_verified","wall_seconds")} | {
        "attempt_directory":folder.parent.name,"rounds":rounds,"total_host_milliseconds":sum(x.get("elapsed_ms",0) for x in calls),
        "navigation_hints_in_catalogue_tool_rows":sum(x.get("nav_hints",0) for x in calls),
        "autonomous_requested_intervals":[x.get("arguments",{}) for x in calls if x.get("tool")=="source_resample"],
        "distinct_native_pts_followed_by_model_message":len({r["pts"] for r in available.values() if r["kind"]=="native"})}


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--attempts",nargs="+",required=True,type=Path)
    p.add_argument("--out",required=True,type=Path)
    a=p.parse_args()
    result=[audit(f.parent) for folder in a.attempts for f in sorted(folder.glob("session-*/result.json"))]
    a.out.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding="utf-8")
