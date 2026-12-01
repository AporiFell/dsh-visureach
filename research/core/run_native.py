"""Read only signed selection inputs and run native DSH with distinct initial directories."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
from pathlib import Path
from random import Random
import shutil
import sys
from time import perf_counter

ROOT=Path.cwd().resolve()
sys.path.insert(0,str(ROOT))
from evidenweft_phase1.run_native import TrackedHarness
from p224_research.agent import parse_events, strip_private
from plugin_integration_20261124.dsh_compare import FORMAT, SYSTEM_WIDE_TOOLS, native_artifacts

ROUTE={"provider":"deepseek-account","model":"deepseek-flash","reasoningEffort":"max","maxTokens":16384}
TASK=("Independently describe the important visible sequence and relationships in this video. "
      "Identify the initial and final state when possible, distinguish intermediate changes that might look similar, "
      "and say what the original imagery allows you to infer about their order. Investigate any material gaps "
      "you choose and stop when you have adequate evidence or can explain what remains uncertain. ")
ENTRY=Path(__file__).with_name("index.mjs").resolve()


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def write(path,value):
    path.write_text(json.dumps(value,indent=2,ensure_ascii=False),encoding="utf-8")


def prime(folder,args,arm):
    frozen=args.b0/"index"
    manifest=read(frozen/"manifest.json")
    selection=read(args.selected)
    source=Path(manifest["video_path"])
    assert sha256(source.read_bytes()).hexdigest()==manifest["video_sha256"]==selection["source_sha256"]
    cache=folder/"cache"/"observer-index-v5"/(selection["source_sha256"]+"-fps5")
    cache.mkdir(parents=True)
    pool={r["pts"]:r for r in manifest["pool"]}
    slots=[{k:pool[p][k] for k in ("frame_id","seconds","pts")} for p in selection["equal"][arm]]
    assert len(slots)==8
    for k in ("catalog","index","wave"):
        file=cache/(k+".json")
        shutil.copyfile(frozen/file.name,file)
        manifest[k+"_path"]=str(file)
    write(cache/"manifest.json",manifest)
    write(folder/"plan.json",{"source_sha256":selection["source_sha256"],"frames":slots,
                             "start":manifest["start"],"end":manifest["end"]})
    config={"cacheDir":str(cache.parent.parent),"sampleFps":5,"researchNavigation":False,"semanticSearch":False,
            "pythonPath":str(ROOT/".venv/Scripts/python.exe"),"authorizedSource":str(source),
            "studyPlan":str(folder/"plan.json"),"controlLog":str(folder/"calls.jsonl")}
    return source,config


def attempt(args,job):
    folder=args.out/job["id"]
    folder.mkdir()
    work=folder/"workspace"
    work.mkdir()
    result=job|{"rounds":[],"complete":False,"max_route_verified":False}
    host=None
    began=perf_counter()
    try:
        source,config=prime(folder,args,job["arm"])
        profile=folder/"profile.yml"
        profile.write_text(SYSTEM_WIDE_TOOLS+"\n- "+json.dumps({"insert":[{"id":"initial-directory",
          "name":ENTRY.as_uri(),"config":config}]})+"\n",encoding="utf-8")
        result["source_sha256"]=read(folder/"plan.json")["source_sha256"]
        prompt=f"Observe the assigned local video at `{source.as_posix()}`. {TASK}{FORMAT}"
        host=TrackedHarness(folder,profile)
        result["session"]=host.session
        host.result(host.send("initialize",ROUTE|{"cwd":str(work)}),50)
        events=[]
        try:
            stop=host.turn(prompt,args.watchdog,events)
        except (OSError, RuntimeError, TimeoutError) as e:
            stop={"kind":"technical_failure","detail":str(e)}
        parsed=parse_events(events,[])
        round1=native_artifacts(events)|{"route":parsed["provider_context"],"effort":parsed["declared_reasoning_effort_in_headers"],
          "usage":parsed["provider_usage_tokens"],"answer":parsed["final_answer"],"text":parsed["final_answer_text"],"stop":stop}
        result["max_route_verified"]=bool(round1["route"]) and set(round1["effort"])=={"max"} and all(
          all(r.get(k)==ROUTE[k] for k in ("provider","model")) for r in round1["route"])
        result["complete"]=result["max_route_verified"] and stop.get("kind")=="completed" and bool(round1["answer"])
        result["rounds"].append(round1)
        write(folder/"events.json",strip_private(events))
    except (OSError,RuntimeError,ValueError,TimeoutError) as e:
        result["setup_error"]=str(e)
    finally:
        if host:
            host.close()
        result["wall_seconds"]=perf_counter()-began
        write(folder/"result.json",result)
    print(job,result["complete"],[r["stop"] for r in result["rounds"]],flush=True)
    return result


if __name__=="__main__":
    p=argparse.ArgumentParser()
    for field in ("out","b0","selected"):
        p.add_argument("--"+field,required=True,type=lambda x:Path(x).resolve())
    p.add_argument("--case",choices=("h01","robot"),required=True)
    p.add_argument("--workers",type=int,default=3)
    p.add_argument("--watchdog",type=int,default=420)
    p.add_argument("--only",nargs="*")
    args=p.parse_args()
    args.out.mkdir()
    rows=[{"case":args.case,"arm":arm,"repeat":i} for i in (1,2) for arm in ("U","B0","C")]
    Random(130121).shuffle(rows)
    jobs=[row|{"id":f"session-{i+1:02}"} for i,row in enumerate(rows)]
    if args.only: jobs=[v for v in jobs if v["id"] in args.only]
    write(args.out/"launch.json",{"jobs":jobs,"route":ROUTE,"task":TASK})
    with ThreadPoolExecutor(max_workers=args.workers) as workers:
        reports=list(workers.map(lambda j:attempt(args,j),jobs))
    write(args.out/"summary.json",reports)
