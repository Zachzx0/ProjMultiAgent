"""Emit reviewable apply_patch transactions; never write novel files directly."""
import sys, json, re, hashlib, subprocess
from pathlib import Path
from datetime import datetime
import yaml
sys.stdout.reconfigure(encoding='utf-8')

ROOT = Path(__file__).resolve().parents[1]
def read(p): return (ROOT / p).read_text(encoding='utf-8')
def digest(p): return 'sha256:' + hashlib.sha256((ROOT / p).read_bytes()).hexdigest()
def meta(p): return yaml.safe_load(re.match(r'\A---\s*\n(.*?)\n---', read(p), re.S).group(1))
def yml(x): return yaml.safe_dump(x, allow_unicode=True, sort_keys=False, width=160)
changes = {}
def put(p, value): changes[p] = value
state = yaml.safe_load(read('state/run-state.yaml'))
current = state['current_chapter']
now = datetime.now().astimezone().isoformat(timespec='seconds')
action, *args = sys.argv[1:]
def task(role, path, status='validated', **extra):
    m = meta(current['packet_path'])
    key = f"{state['run_id']}:{current['id']}:{role}:{m['packet_version']}:{Path(path).stem}"
    # A given artifact must have exactly one matching producer task.
    matching = [k for k,v in state['tasks'].items() if v.get('output_path') == path]
    if matching: key = matching[0]
    state['tasks'][key] = dict(role=role, status=status, packet_hash=digest(current['packet_path']), contract_hash=m['contract_hash'], output_path=path, output_hash=digest(path), allowed_writes=[path], execution_mode='custom', completed_at=now, **extra)
def bind(prefix, path):
    current[prefix + '_path'] = path
    current[prefix + '_hash'] = digest(path)
def queue(role,path,allowed=None):
    m=meta(current['packet_path'])
    if any(v.get('output_path')==path for v in state['tasks'].values()): return
    key=f"{state['run_id']}:{current['id']}:{role}:{m['packet_version']}:{Path(path).stem}"
    state['tasks'][key]=dict(role=role,status='queued',packet_hash=current['packet_hash'],contract_hash=m['contract_hash'],input_artifacts={'packet':dict(path=current['packet_path'],hash=current['packet_hash'])},target_hash=current.get('integrated_draft_hash'),output_path=path,output_hash=None,allowed_writes=allowed or [path],execution_mode='custom',stale_reason=None,attempt=1,started_at=now,completed_at=None)
if action == 'packet':
    path = args[0]; m = meta(path)
    current = dict(id=m['chapter_id'], packet_id=m['packet_id'], packet_version=m['packet_version'], packet_path=path, packet_hash=digest(path), specialist_outputs={}, revision_round=0)
    for prefix in ['integrated_draft','integration_manifest','continuity_report','review_report','approved_chapter']:
        current[prefix+'_path'] = None; current[prefix+'_hash'] = None
    current['continuity_status'] = None
    state['current_chapter'] = current
    state['phase'] = 'chapter_drafting'
    for role in m['assigned_roles']: queue(role,f"work/{current['id']}/{role}.r00.md")
elif action == 'layers':
    m = meta(current['packet_path'])
    for role in m['assigned_roles']:
        path=f"work/{current['id']}/{role}.r00.md"
        assert meta(path)['packet_hash'] == current['packet_hash']
        current['specialist_outputs'][role] = dict(path=path, hash=digest(path))
        task(role,path)
    state['phase'] = 'chapter_integration'
    queue('chapter_integrator',f"work/{current['id']}/integrated.r00.md",[f"work/{current['id']}/integrated.r00.md",f"work/{current['id']}/integration-manifest.r00.md"])
elif action == 'integrated':
    path, manifest = args
    m = meta(manifest)
    assert m['integrated_hash'] == digest(path)
    assert m['packet_hash'] == current['packet_hash']
    bind('integrated_draft',path); bind('integration_manifest',manifest)
    current['revision_round']=meta(path).get('revision_round',0)
    task('chapter_integrator',path,manifest_path=manifest,manifest_hash=digest(manifest))
    auxiliary=f"work/{current['id']}/integrator-beats.r00.md"
    if (ROOT/auxiliary).exists(): task('chapter_integrator',auxiliary,disposition='source_material')
    for v in state['tasks'].values():
        if v.get('output_path') == path: v['allowed_writes'].append(manifest)
    current['continuity_status'] = None
    current['continuity_report_path'] = current['continuity_report_hash'] = None
    state['phase'] = 'continuity_review'
elif action == 'continuity':
    path = args[0]; m = meta(path)
    assert m['target_hash'] == current['integrated_draft_hash']
    bind('continuity_report',path); current['continuity_status'] = m['status']
    task('continuity_editor',path,target_hash=m['target_hash'])
    state['phase'] = 'chapter_review' if m['status']=='pass' else 'chapter_integration'
elif action == 'review':
    path = args[0]; m = meta(path)
    assert m['target_hash'] == current['integrated_draft_hash']
    bind('review_report',path); task('review_editor',path,target_hash=m['target_hash'])
    state['reviews']['current_chapter_review_id'] = m['review_id']
    state['phase'] = 'chapter_review' if m['decision']=='pass' else 'chapter_revision'
elif action == 'commit':
    review = meta(current['review_report_path'])
    assert review['decision']=='pass' and all(review['hard_gates'][k]['status']=='pass' for k in ['legal','platform_safety','copyright','hard_user_constraints'])
    assert review['target_hash']==digest(current['integrated_draft_path'])
    assert current['continuity_status']=='pass'
    path=f"chapters/{current['id']}.md"
    assert not (ROOT/path).exists(), 'Never overwrite approved chapter'
    put(path,read(current['integrated_draft_path']))
    current['approved_chapter_path']=path; current['approved_chapter_hash']=current['integrated_draft_hash']
    # Canon deltas are a director-approved, task-local document supplied explicitly.
    delta_path=args[0]
    ledger=read('canon/continuity-ledger.md')
    ledger=re.sub(r'ledger_version: (\d+)',lambda m:'ledger_version: '+str(int(m[1])+1),ledger, count=1)
    ledger=re.sub(r'last_approved_chapter: .*','last_approved_chapter: '+current['id'],ledger,count=1)
    ledger=ledger.replace('| — | — | 尚无批准章节关系变化 | — | — |','| F-CHAPTER-DELTAS | 见各章批准增量 | 关系按故事时间与批准增量追踪 | 按章更新 | 下方增量 |')
    ledger=ledger.replace('只登记批准章节的正史；候选事实先保留在集成稿中。','只登记批准章节的正史；候选事实先保留在集成稿中。各章批准增量按故事时间锚定状态；回溯章节不得继承未来知识，旧状态记录保留为历史。')
    put('canon/continuity-ledger.md',ledger.rstrip()+'\n\n'+read(delta_path).strip()+'\n')
    short=current['id'].split('-')[-1]
    timeline=read('canon/timeline.md')
    timeline='\n'.join(line.replace('outline-approved','chapter-canon') if f'| {short} |' in line else line for line in timeline.splitlines())+'\n'
    put('canon/timeline.md',timeline)
    for v in state['tasks'].values():
        if current['id'] in v.get('output_path',''):
            v['status']='committed'
            v['disposition']='approved' if v.get('output_path') in [current.get(k) for k in ['integrated_draft_path','continuity_report_path','review_report_path']] or v.get('role') in ['environment','character','dialogue'] else ('source_material' if 'integrator-beats' in v.get('output_path','') else 'archived_history')
    state['phase']='chapter_approved'
elif action == 'gate':
    m=meta(args[0]); cmd=[sys.executable,str(ROOT.parents[1]/'.agents/skills/multi-agent-novel/scripts/review_gate.py'),'--level',str(m['review_level']),'--target-hash',m['target_hash']]
    for k,v in m['hard_gates'].items(): cmd.extend(['--hard-gate',f"{k}={v['status']}"])
    for d in m['dimensions']: cmd.extend(['--dimension',f"{d['key']}={d['score']}"])
    result=subprocess.run(cmd,capture_output=True,text=True,check=True)
    print(result.stdout); sys.exit()
else: raise ValueError(action)
state['status']='active'; state['updated_at']=now
state['route']['current_gate']=state['phase']
selected={'chapter_drafting':[{'environment':'environment_writer','character':'character_writer','dialogue':'dialogue_writer'}.get(r,r) for r in meta(current['packet_path'])['assigned_roles']], 'chapter_integration':['chapter_integrator'], 'continuity_review':['continuity_editor'], 'chapter_review':['review_editor'], 'chapter_approved':['outline_writer'], 'chapter_revision':['chapter_integrator']}
state['route']['selected_agents']=selected[state['phase']]
state['next_action']={'chapter_drafting':'produce_selected_layers','chapter_integration':'integrate_current_chapter','continuity_review':'audit_continuity','chapter_review':'review_or_commit_chapter','chapter_approved':'prepare_next_packet','chapter_revision':'repair_current_chapter'}[state['phase']]
state['next_gate']=state['next_action']; state['route']['next_gate']=state['next_action']
cp=f"CP-{current['id']}-{action}-{now.replace(':','').replace('+','_')}"
state['last_committed_checkpoint']=cp
put('state/checkpoints/'+cp+'.yaml',yml(dict(checkpoint_id=cp,phase=state['phase'],chapter_id=current['id'],current_chapter=current,created_at=now)))
event=dict(event_id=cp.replace('CP-','E-'),at=now,type='chapter.'+action,chapter_id=current['id'],actor='novel_director',phase=state['phase'],hash=current.get('approved_chapter_hash') or current.get('integrated_draft_hash') or current['packet_hash'])
put('state/events.jsonl',read('state/events.jsonl').rstrip()+'\n'+json.dumps(event,ensure_ascii=False)+'\n')
put('state/run-state.yaml',yml(state))
out=['*** Begin Patch']
for path,new in changes.items():
    target=ROOT/path
    if target.exists():
        old=read(path)
        if old==new: continue
        out.extend(['*** Update File: '+target.as_posix(),'@@'])
        out.extend('-'+line for line in old.splitlines())
        out.extend('+'+line for line in new.splitlines())
    else:
        out.append('*** Add File: '+target.as_posix()); out.extend('+'+line for line in new.splitlines())
out.append('*** End Patch')
print(json.dumps({'action':action,'phase':state['phase'],'patch':'\n'.join(out)},ensure_ascii=False))
