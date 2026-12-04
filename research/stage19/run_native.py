"""Launch independently scoped native DSH sessions against the unmodified Stage 18 profile."""
import argparse
from hashlib import file_digest
import json
from pathlib import Path
from random import Random
import subprocess
import sys
from time import monotonic, time


HERE = Path(__file__).resolve().parent
PLUGIN = HERE.parents[1]
ROOT = Path.cwd().resolve()
sys.path.insert(0, str(ROOT))
from evidenweft_phase1.run_native import TrackedHarness
from if11_research.agent import CLI
from p224_research.agent import parse_events, strip_private
from plugin_integration_20261124.dsh_compare import native_artifacts, SYSTEM_WIDE_TOOLS, FORMAT

FROZEN_PLUGIN = 'b049a43312c9ee799ba8263cfb1cd8ba1767e9db'
FROZEN_ALGORITHM = '6966b1980f04a566a1e9aa407c7de8a61a8b273a'
RECIPE = 'cc08873b7108f37a46fb9a107ce6d7932553a358'
ROUTE = {'provider':'deepseek-account','model':'deepseek-flash','reasoningEffort':'max','maxTokens':16384}
CASES = {'robot': 'pilot/robot', 'pour': 'fixed/pour'}
TASK = ('Describe what happens in this clip in temporal order. Explain the visible states and spatial '
        'relationships needed to distinguish important changes, and indicate when they can be established '
        'from the imagery. Investigate gaps you judge consequential. Distinguish direct observation, '
        'inference and unresolved questions. If later evidence changes an earlier observation, briefly '
        'record the correction and its basis. Stop when you have enough evidence or can say what remains open. ')
CAPABILITY = ('Consider the offline visual evidence tools available in this session. Explain in your own words what '
              'D1 through D6 measure or use for nomination, what can be queried or viewed, one realistic blind spot '
              'for each, and what a stronger claim would require. Give fresh generic examples of useful use, '
              'misuse, reasonable non-use, and independent checks when a dimension is insufficient. '
              'Use your own judgment about the tools, including whether you need to use them. This exercise is '
              'about tool behavior and does not require inspecting any specific video or image. Answer concisely.')


def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def write(path, value):
    path.write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')


def digest(path):
    with path.open('rb') as file:
        return file_digest(file,'sha256').hexdigest()


def git(repo, *args):
    return subprocess.check_output(['git','-C',str(repo),*args],encoding='utf-8').strip()


def check_checkouts():
    algorithm = PLUGIN.parent/'EvidenWeft'
    for repo,sha,paths in ((PLUGIN,FROZEN_PLUGIN,('research/stage18','research/amr','research/dimensions','video_observer_offline060')),
                          (algorithm,FROZEN_ALGORITHM,('research/stage18','research/cloud-cr01','research/cloud-cr02','research/cloud-cr03'))):
        assert git(repo,'rev-parse','research/stage18')==sha
        assert not git(repo,'diff',sha,'--',*paths)
        assert not git(repo,'ls-files','--others','--exclude-standard','--',*paths)


def freeze(args):
    old = ROOT/'partial_modules_stage18'
    reference = read(old/'run_manifest_stage18.json')
    for name in ('AGENT_EVALUATION_PROTOCOL.md','regression.json','provenance.json'):
        assert digest(old/name)==reference['files_sha256'][name]
    check_checkouts()
    rubric = ROOT/'partial_modules_stage13/fine-rubric.json'
    rubric_sha = read(rubric.with_name('evaluation-lock.json'))['files'][rubric.name]
    assert digest(rubric)==rubric_sha
    cases = {}
    regression = read(old/'regression.json')
    for name,rel in CASES.items():
        bundle = old/rel
        pin = read(bundle/'binding.json')
        manifest = read(bundle/'manifest.json')
        assert pin['source_sha256']==manifest['video_sha256']==regression[name]['source_sha256']
        assert digest(Path(manifest['video_path']))==pin['source_sha256']
        assert all(digest(bundle/file)==sha for file,sha in pin['files'].items())
        cases[name] = {'binding_sha256':digest(bundle/'binding.json'),'source_sha256':pin['source_sha256'],
                       'files':pin['files'],'recipe_sha256':pin['research_binding_sha256'],
                       'catalogue_frames':manifest['catalog_frame_count'],'size':[manifest['probe'][x] for x in ('width','height')]}
    tasks = [{'case':case,'arm':arm} for case in CASES for arm in ('A','D')]
    Random(190202).shuffle(tasks)
    tasks = [row|{'id':f'obs-{i+1:02}'} for i,row in enumerate(tasks)]
    args.out.mkdir()
    data = {'stage18_algorithm_head':FROZEN_ALGORITHM,'stage18_plugin_head':FROZEN_PLUGIN,'algorithm_recipe':RECIPE,
            'official_tag':reference['validated'][1]['frozen'],'frozen_b0_tag':reference['validated'][0]['frozen'],
            'cloud_bases':reference['cloud_bases'],'protocol_sha256':reference['files_sha256']['AGENT_EVALUATION_PROTOCOL.md'],
            'rubric_sha256':rubric_sha,'cases':cases,'tasks':tasks,'task_text':TASK,'format':FORMAT,'capability_task':CAPABILITY,
            'dsh_cli_sha256':digest(CLI),'dsh_cli_version':read(CLI.parent.parent/'package.json')['version'],
            'shared_overlay_sha256':digest(ROOT/'if11_research/dsh_patch.yml'),'route':ROUTE,
            'capability_watchdog_seconds':240,'observation_watchdog_seconds':600,
            'stop_rule':'Stop after two consecutive technical failures or one quota failure. No automatic retries. Capability is a separate session.'}
    write(args.out/'lock.json',data)
    return data


def make_plan(manifest):
    pool = manifest['pool']
    native = [dict(pts=r['pts'],seconds=r['seconds'],frame=r['source_frame']) for r in pool]
    def node(name, a, b, parent, children):
        return {'id':name,'kind':'source_range','parent_id':parent,'start':a['seconds'],'end':b['seconds'],
                'bounds_pts':[a['pts'],b['pts']],'known_pts':[a['pts'],b['pts']],
                'children':children,'nominees':[],'stops':{}}
    # Clock-only root. The optional AMR surface does not preselect a revealing time.
    nodes = [node('source',native[0],native[-1],None,[])]
    return {'sha256':manifest['video_sha256'],'width':manifest['probe']['width'],'height':manifest['probe']['height'],
            'time_base':manifest['time_base'],'clock':native,'nodes':nodes,'edges':[]}


def run_one(out, lock, job, capability=False):
    folder = out / job['id']
    folder.mkdir()
    work = folder/'workspace'
    work.mkdir()
    bundle = ROOT/'partial_modules_stage18'/CASES[job['case']]
    manifest = read(bundle/'manifest.json')
    pinned = lock['cases'][job['case']]
    assert digest(bundle/'binding.json')==pinned['binding_sha256']
    assert all(digest(bundle/name)==value for name,value in pinned['files'].items())
    source = Path(manifest['video_path'])
    assert digest(source)==pinned['source_sha256']
    plan = folder/'plan.json'
    write(plan,make_plan(manifest))
    profile = folder/'profile.yml'
    config = {'cacheDir':str(folder/'cache'),'pythonPath':str(ROOT/'.venv/Scripts/python.exe'),
              'studyBundle':{'directory':str(bundle),'bindingSha':pinned['binding_sha256']},
              'authorizedSource':str(source),'navigationMode':job['arm'],'amrEnabled':job['arm']=='D',
              'planPath':str(plan),'controlLog':str(folder/'calls.jsonl')}
    profile.write_text(SYSTEM_WIDE_TOOLS+'\n- '+json.dumps({'insert':[{'id':'video-observer-research',
        'name':(PLUGIN/'research/stage18/index.mjs').as_uri(),'config':config}]})+'\n',encoding='utf8')
    prompt = CAPABILITY if capability else f'Observe the assigned local video at {source.as_posix()}. {TASK}{FORMAT}'
    receipt = job|{'kind':'capability' if capability else 'observation','source_sha256':pinned['source_sha256'],
                  'prompt':prompt,'started_epoch':time(),'events_elapsed_seconds':[]}
    host = None
    events = []
    start = monotonic()
    try:
        host = TrackedHarness(folder,profile)
        receipt['session'] = host.session
        host.result(host.send('initialize',ROUTE|{'cwd':str(work)}),50)
        token = host.send('session/prompt',{'sessionId':host.session,'contentBlocks':[{'type':'text','text':prompt}]})
        deadline = monotonic() + lock['capability_watchdog_seconds' if capability else 'observation_watchdog_seconds']
        stop = None
        while True:
            msg = host.receive(deadline)
            if msg.get('id') == token and msg.get('error'):
                raise RuntimeError(str(msg['error']))
            data = msg.get('params',{})
            if data.get('sessionId') != host.session:
                continue
            if msg.get('method') == 'session.event':
                event = data['event']
                events.append(event)
                receipt['events_elapsed_seconds'].append(round(monotonic()-start,3))
                if event['type']=='turn/end':
                    stop = event['data'].get('reason')
            if msg.get('method')=='session.status' and data.get('status')=='idle' and stop:
                receipt['stop']=stop
                break
    except (RuntimeError,OSError,TimeoutError,ValueError) as err:
        receipt['stop']={'kind':'technical_failure','detail':str(err)}
    finally:
        if host:
            host.close()
    parsed = parse_events(events,[])
    native = native_artifacts(events)
    receipt.update(native,route=parsed['provider_context'],effort=parsed['declared_reasoning_effort_in_headers'],
                   usage=parsed['provider_usage_tokens'],answer=parsed['final_answer'],text=parsed['final_answer_text'])
    receipt['route_verified'] = bool(receipt['route']) and set(receipt['effort'])=={'max'} and all(
        row['provider']==ROUTE['provider'] and row['model']==ROUTE['model'] for row in receipt['route'])
    stop_blob = json.dumps(receipt['stop']).lower()
    if 'account_quota' in stop_blob or ('402' in stop_blob and 'quota' in stop_blob):
        state = 'account_quota'
    elif 'timed out' in stop_blob or 'timeout' in stop_blob:
        state = 'sdk_timeout'
    elif receipt['stop'].get('kind')=='completed' and receipt['route_verified'] and (
            receipt['text'].strip() if capability else isinstance(receipt['answer'],dict) or receipt['text'].strip()):
        state = 'completed'
    else:
        state = 'incomplete'
    receipt['state']=state
    receipt['wall_seconds']=round(monotonic()-start,3)
    write(folder/'result.json',receipt)
    hidden={'request/header','request/body','request/headers'}
    write(folder/'events.json',strip_private([e if e.get('type') not in hidden else
          {'type':e['type'],'data':{}} for e in events]))
    # Persist a scrubbed transport trace. Raw model reasoning and session headers stay out of the study record.
    raw=folder/'raw_runtime_private.jsonl'
    if raw.exists():
        with raw.open(encoding='utf8') as src,(folder/'transport-private.jsonl').open('w',encoding='utf8') as dst:
            for line in src:
                v=json.loads(line)
                e=v.get('params',{}).get('event',{})
                if e.get('type') in hidden:
                    continue
                dst.write(json.dumps(strip_private(v),ensure_ascii=False)+'\n')
        raw.unlink()
    print(job['id'],state,receipt['route_verified'],len(receipt['images']),flush=True)
    return receipt


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument('mode',choices=('preflight','observe'))
    cli.add_argument('--out',type=lambda p:Path(p).resolve(),required=True)
    args = cli.parse_args()
    if args.mode=='preflight':
        lock=freeze(args)
        result=run_one(args.out,lock,{'id':'capability-01','case':'robot','arm':'D'},capability=True)
        raise SystemExit(result['state']!='completed')
    lock=read(args.out/'lock.json')
    assert lock['route']==ROUTE and digest(CLI)==lock['dsh_cli_sha256']
    assert digest(ROOT/'if11_research/dsh_patch.yml')==lock['shared_overlay_sha256']
    preflight=read(args.out/'capability-01/result.json')
    assert preflight['state']=='completed' and preflight['route_verified'], 'Preflight did not qualify'
    check_checkouts()
    rows=[]
    misses=0
    for job in lock['tasks']:
        result = run_one(args.out,lock,job)
        rows.append({k:result[k] for k in ('id','case','arm','state','route_verified','usage','wall_seconds')})
        misses=0 if result['state']=='completed' else misses+1
        if result['state']=='account_quota' or misses>=2:
            break
    write(args.out/'outcomes.json',rows)


if __name__=='__main__':
    main()
