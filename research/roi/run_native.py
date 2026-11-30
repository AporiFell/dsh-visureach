"""Native DeepSeek DSH runs. No evaluator or expected PTS is imported."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import gzip
import json
from pathlib import Path
from random import Random
import shutil
import sys
from time import perf_counter

ROOT=Path.cwd().resolve()
HERE=ROOT/"partial_modules_stage12"
EW=ROOT/"bwi01/git/EvidenWeft"
ENTRY=Path(__file__).resolve().with_name("index.mjs")
sys.path.insert(0,str(ROOT))
from evidenweft_phase1.run_native import TrackedHarness
from p224_research.agent import parse_events, strip_private
from plugin_integration_20261124.dsh_compare import FORMAT,FOLLOW,SYSTEM_WIDE_TOOLS,native_artifacts

ROUTE={"provider":"deepseek-account","model":"deepseek-flash","reasoningEffort":"max","maxTokens":16384}
TASK=("Use the assigned video to identify the main visible event and how the scene changes. "
      "Distinguish the starting state, informative intermediate observations and the latest supported state, "
      "if present. State which parts of the sequence or causal explanation remain unresolved. "
      "Choose what you need to inspect and when to stop. ")


def read(p):
    return json.loads(p.read_text(encoding="utf-8-sig"))


def write(p,item):
    p.write_text(json.dumps(item,ensure_ascii=False,indent=2),encoding="utf-8")


sys.path.insert(0,str(EW))
from if17_research.catalog import build_catalog
from if16_research.select import group_roots


def prime(run,case,arm):
    frozen=HERE/"B0"/case/"index"
    manifest=read(frozen/"manifest.json")
    source=Path(manifest["video_path"])
    cache=run/"cache"/"observer-index-v5"/(manifest["video_sha256"]+"-fps5")
    cache.mkdir(parents=True)
    pool={r["pts"]:r for r in manifest["pool"]}
    rec={r["pts"]:r for r in read(ROOT/"partial_modules_stage11"/"endpoint-study"/case/"frame_receipts.json")}
    catalogue=read(frozen/"catalog.json")
    hints={}
    if arm!="A0":
        with gzip.open(HERE/"ablation"/case/"arms.json.gz","rt",encoding="utf-8") as fp:
            cohort=json.load(fp)["C"]
        rows=[]
        originals={}
        for row in cohort:
            item=pool[row["pts"]]
            tick=item["pts"]; frameid=item["frame_id"]; nominations=row["nominations"]
            for nomination in nominations:
                measurement=nomination.get("measurement",{})
                if measurement.get("kind")=="connected_difference_pixel_support":
                    hints[str(tick)]={"grid_xy":measurement["mask_offset_xy"],
                                      "grid_extent":measurement["mask_size"],"grid_size":measurement["grid_size"]}
                    break
            rows.append(row|{"frame_id":frameid,"source_frame":item["source_frame"],
               "time_base":manifest["time_base"],"video_sha256":manifest["video_sha256"],"t":item["seconds"],
               "image_dimensions":sorted(set(r["dimension_id"] for r in nominations)),
               "nomination_count":len(nominations),"independent_evidence_groups":group_roots(nominations)})
            native=rec[tick]
            originals[frameid]={"source_path":str(source),"source_frame":item["source_frame"],"pts":tick,
                "time_base":manifest["time_base"],"png_sha256":native["png_sha256"]}
        build_catalog(rows,catalogue["source"],originals,cache)
        manifest["catalog_frame_count"]=len(rows)
        manifest["nomination_counts"]=Counter(n["dimension_id"] for r in rows for n in r["nominations"])
        ids={r["pts"] for r in rows}
        for tick,item in pool.items():
            item["in_catalog"]=tick in ids
    else:
        for name in ("catalog.json","index.json"):
            shutil.copy(frozen/name,cache/name)
    shutil.copy(frozen/"wave.json",cache/"wave.json")
    for name in ("catalog","index","wave"):
        manifest[name+"_path"]=str(cache/(name+".json"))
    write(cache/"manifest.json",manifest)
    write(run/"plan.json",{"source_sha256":manifest["video_sha256"],"catalogue_frames":manifest["catalog_frame_count"],"by_pts":hints})
    config={"cacheDir":str(cache.parent.parent),"sampleFps":5,"researchNavigation":False,"semanticSearch":False,
            "pythonPath":str(ROOT/".venv/Scripts/python.exe"),"authorizedSource":str(source),
            "studyPlan":str(run/"plan.json"),"controlLog":str(run/"calls.jsonl"),
            "roiNavigation":arm!="D","showResearchHints":arm!="A0"}
    return source,config


def attempt(out, job, watchdog):
    folder=out/job["id"]
    folder.mkdir()
    work=folder/"workspace";work.mkdir()
    source,config=prime(folder,job["case"],job["arm"])
    profile=folder/"profile.yml"
    profile.write_text(SYSTEM_WIDE_TOOLS+"\n- "+json.dumps(
        {"insert":[{"id":"video-evidence","name":ENTRY.as_uri(),"config":config}]})+"\n",encoding="utf-8")
    receipt=job|{"rounds":[],"source_sha256":read(folder/"plan.json")["source_sha256"],"requested_route":ROUTE}
    h=None
    start=perf_counter()
    try:
        h=TrackedHarness(folder,profile)
        receipt["session"]=h.session
        h.result(h.send("initialize",ROUTE|{"cwd":str(work)}),50)
        for round_num,prompt in enumerate((f"Observe the assigned local video at `{source.as_posix()}`. {TASK}{FORMAT}",FOLLOW),1):
            events=[]
            tick=perf_counter()
            try:
                stop=h.turn(prompt,watchdog,events)
            except (OSError,TimeoutError,RuntimeError) as e:
                stop={"kind":"technical_failure","message":str(e)}
            stats=parse_events(events,[])
            receipt["rounds"].append(native_artifacts(events)|{"route":stats["provider_context"],
                "effort":stats["declared_reasoning_effort_in_headers"],"usage":stats["provider_usage_tokens"],
                "answer":stats["final_answer"],"text":stats["final_answer_text"],
                "stop":stop,"seconds":perf_counter()-tick})
            write(folder/f"events-{round_num}.json",strip_private(events))
            write(folder/"checkpoint.json",receipt)
            print(job["id"],round_num,stop,flush=True)
            if stop.get("kind")!="completed" or not stats["final_answer_text"]:
                break
    except (OSError,ValueError,TimeoutError,RuntimeError) as e:
        receipt["setup_error"]=str(e)
    finally:
        if h:
            h.close()
            private=folder/"raw_runtime_private.jsonl"
            if private.exists():
                with private.open(encoding="utf-8") as source_raw, (folder/"transport-events.jsonl").open("w",encoding="utf-8") as log:
                    for line in source_raw:
                        try:
                            log.write(json.dumps(strip_private(json.loads(line)),ensure_ascii=False)+"\n")
                        except ValueError:
                            continue
                private.unlink()
        receipt["wall_seconds"]=perf_counter()-start
        rounds=receipt["rounds"]
        routes=[x for r in rounds for x in r["route"]]
        efforts={x for r in rounds for x in r["effort"]}
        receipt["max_route_verified"]=bool(routes) and efforts=={"max"} and all(
            all(x.get(k)==ROUTE[k] for k in ("model","provider")) for x in routes)
        receipt["complete"]=len(rounds)==2 and all(r["stop"].get("kind")=="completed" and r["answer"] for r in rounds)
        write(folder/"result.json",receipt)
    return receipt


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--out",required=True,type=Path)
    p.add_argument("--workers",type=int,default=3)
    p.add_argument("--watchdog",type=int,default=240)
    p.add_argument("--only",nargs="+")
    a=p.parse_args()
    out=a.out.resolve();out.mkdir()
    jobs=[{"case":case,"arm":arm} for case in ("robot","led") for arm in ("A0","C","D")]
    Random(121206).shuffle(jobs)
    jobs=[j|{"id":f"session-{i+1:02}"} for i,j in enumerate(jobs)]
    if a.only:
        jobs=[j for j in jobs if j["id"] in a.only]
    write(out/"launch.json",{"jobs":jobs,"route":ROUTE,"task":TASK,"follow":FOLLOW})
    with ThreadPoolExecutor(max_workers=a.workers) as pool:
        results=list(pool.map(lambda j:attempt(out,j,a.watchdog),jobs))
    write(out/"summary.json",results)
