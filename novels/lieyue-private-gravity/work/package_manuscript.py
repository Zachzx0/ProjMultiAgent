"""Prepare final manuscript transaction from approved chapter bytes only."""
import sys, re, json, hashlib
from pathlib import Path
import yaml
sys.stdout.reconfigure(encoding='utf-8')
ROOT=Path(__file__).resolve().parents[1]
def read(p): return (ROOT/p).read_text(encoding='utf-8')
def sha(b): return 'sha256:'+hashlib.sha256(b).hexdigest()
def digest(p): return sha((ROOT/p).read_bytes())
def meta(p): return yaml.safe_load(re.match(r'\A---\s*\n(.*?)\n---',read(p),re.S)[1])
def body(p):
    text=re.sub(r'\A---\s*\n.*?\n---\s*\n','',read(p),count=1,flags=re.S)
    return re.sub(r'<!--.*?-->\s*','',text,flags=re.S).strip()
files=sorted(p for p in (ROOT/'chapters').glob('*.md') if not p.name.startswith('_'))
assert len(files)==10, 'Packaging requires ten approved chapters'
entries=[]; texts=[]
for path in files:
    rel=path.relative_to(ROOT).as_posix(); m=meta(rel); h=digest(rel)
    reports=[]
    for candidate in sorted((ROOT/'reviews').glob(m['chapter_id']+'.*.md')):
        r=candidate.relative_to(ROOT).as_posix(); rm=meta(r)
        if rm.get('decision')=='pass' and rm.get('target_hash')==h and all(rm.get('hard_gates',{}).get(k,{}).get('status')=='pass' for k in ['legal','platform_safety','copyright','hard_user_constraints']): reports.append(r)
    assert reports, rel+' has no current passing review'
    text=body(rel)
    count_text=re.sub(r'(?m)^#+.*$','',text)
    count=len(re.findall(r'[\u3400-\u4dbf\u4e00-\u9fff]',count_text))
    assert 3000<=count<=4000,(rel,count)
    entries.append(dict(chapter_id=m['chapter_id'],path=rel,hash=h,review_path=reports[0],review_hash=digest(reports[0]),body_han_count=count))
    texts.append(text)
notice='本书为近未来科幻小说。索罗斯航天系统集团是故事中于2031年成立的虚构航天综合体，与现实同名人物、家族、基金或企业无关。书中涉及秘密交易、腐败和犯罪的个人、公司、协议及未来事件均为虚构。NASA、ESA等真实机构仅提供时代背景。序章保留作者提供的原文。'
manuscript='# 裂月：私有引力\n\n'+notice+'\n\n---\n\n'+body('final/prologue.md')+'\n\n---\n\n'+'\n\n---\n\n'.join(texts)+'\n'
plain=re.sub(r'(?m)^#+\s*','',manuscript).replace('`','')
plain=re.sub(r'(?m)^---\s*$','',plain)
manifest=dict(schema_version=2,manifest_id='MAN-LIEYUE-FINAL-v001',scope='prologue_plus_chapters_001_010',status='candidate_for_final_review',chapters=entries,prologue=dict(path='final/prologue.md',hash=digest('final/prologue.md')),manuscript=dict(path='final/manuscript.md',hash=sha(manuscript.encode('utf-8'))),plain_text=dict(path='final/manuscript.txt',hash=sha(plain.encode('utf-8'))),outline_hash=digest('outline/outline.md'),story_ledger_hash=digest('outline/story-ledger.md'),continuity_ledger_hash=digest('canon/continuity-ledger.md'),open_blockers=0,overdue_hooks=0,overdue_payoffs=0,unresolved_mandatory_questions=0,intentional_open_questions=['Y最终生死','信标载荷与真正收件人','月面自治信托的后续作用'],last_checkpoint='CP-LIEYUE-COMPLETE-v001')
changes={'final/manuscript.md':manuscript,'final/manuscript.txt':plain,'final/manuscript-manifest.yaml':yaml.safe_dump(manifest,allow_unicode=True,sort_keys=False,width=160)}
if len(sys.argv)>1:
    selected=sys.argv[1]
    assert selected in changes
    changes={selected:changes[selected]}
patch=['*** Begin Patch']
for rel,new in changes.items():
    p=ROOT/rel
    if p.exists():
        patch.extend(['*** Update File: '+p.as_posix(),'@@']);patch.extend('-'+l for l in read(rel).splitlines())
    else: patch.append('*** Add File: '+p.as_posix())
    patch.extend('+'+l for l in new.splitlines())
patch.append('*** End Patch')
print(json.dumps(dict(patch='\n'.join(patch),chapters=[dict(id=e['chapter_id'],count=e['body_han_count']) for e in entries],total=sum(e['body_han_count'] for e in entries)),ensure_ascii=False))
