"""Reproduce the scoped delta from the fixed 9827021 archive. No web or Git writes."""
from pathlib import Path
import json,runpy,subprocess,collections,sys
from urllib.parse import urlsplit
base=Path(__file__).resolve().parent
root=base.parents[1]
m=runpy.run_path(str(base/'프로필-제품대조.py'))
load,records=m['load'],m['records']
ledger_path='outputs/CES2027-갱신-20261214/기업근거.json'
def original(path):
 for ref in ('9827021','fd724d0'):
  obj=subprocess.run(['git','show',ref+':'+path],cwd=root,capture_output=True)
  if obj.returncode==0:return json.loads(obj.stdout)
 raise RuntimeError('기준 자료 9827021 또는 동일 통합본 fd724d0이 필요합니다.')
def save(path,data):
 path.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')
def main():
 ledger=original(ledger_path)
 profiles,reg=m['profiles']()
 known={x['exhibitor_id'] for x in ledger['companies']}
 assert len(known)==742 and len(profiles)==3515
 scans={x['exhibitor_id']:x for x in m['review']()}
 review=records('프로필-제품대조.jsonl')
 assert len(scans)==len(review)==2537
 supplemental=records('소개문없음-보완.jsonl') if (base/'소개문없음-보완.jsonl').exists() else []
 if not supplemental and '--trial' not in sys.argv:raise ValueError('추가 조사 미완료')
 assert not supplemental or len(supplemental)==978
 extra=load('소개문없음-추가판정.json')
 for x in supplemental:
  if x['exhibitor_id'] in extra:
   assert not x.get('product_keys')
   x.update(extra[x['exhibitor_id']])
 limits=load('제품범위-재판정.json')
 for x in supplemental:
  if x['exhibitor_id'] in limits:
   keys=limits[x['exhibitor_id']]['product_keys']
   assert set(keys)<=set(x['product_keys'])
   x['product_keys']=keys
 seen=set()
 counts=collections.Counter()
 links=collections.defaultdict(set)
 for f in ['공식도메인-조회','공식도메인-연결보완','공식도메인-접근보완','공식도메인-www추가','소개문없음-홈페이지대조','프로필-추가조회']:
  for x in records(f+'.jsonl'):
   for p in x.get('pages',[x['page']] if x.get('page') else []):
    for k in x.get('ids',x.get('exhibitor_ids',[])):links[k].add(p['url'])
 # Only explicit decisions by ID create product records. Screened terms never create roles.
 chosen=[]
 for x in review+supplemental:
  k=x['exhibitor_id']
  assert k in profiles and k not in seen and k not in known
  seen.add(k)
  if k in scans:
   assert scans[k]['sha256']==x['sha256'] and scans[k]['name']==x['name']
  if not x.get('product_keys'):continue
  r=reg[k]
  keys=x['product_keys']
  assert isinstance(keys,list) and keys and len(keys)==len(set(keys))
  src=x['source']
  u=urlsplit(src)
  assert u.scheme=='https' and not u.username and not u.password and x['checked_at'] and x['section'] and x['text']
  if src==r['directory_url']:
   assert k in scans and x['checked_at']==scans[k]['checked_at']
  else:
   # Individually reviewed pages beyond the initial two-page crawl.
   exceptions={'001Pp00002Xt8YtIAJ':'www.adotcure.com','0013000001KaMVCAA3':'mobility.aimatics.ai','001Pp00002XIAt3IAH':'able-care.co','001Pp00001qsNPQIA2':'docs.ai2robotics.com','0013A00001YWfjjQAD':'www.efinixinc.com','001Pp00001WQEe1IAH':'www.sunmas.com'}
   if k in exceptions:assert u.hostname==exceptions[k]
   else:assert src in links[k] and u.hostname.removeprefix('www.')==r['official_domain'].removeprefix('www.'), k
  def proof(t):
   return dict(text=t,source=src,section=x['section'],checked_at=x['checked_at'])
  row=dict(exhibitor_id=k,name=r['official_name'],directory_url=r['directory_url'],industry=' · '.join(c['category'] for c in categories if k in c['ids']) or None,checked_at=x['checked_at'],product_or_role=proof(x['text']),ces_2027_activity=None,activity_status='제품만 확인',location_refs=r['booth_refs'],occurrence_refs=[],meeting_request=None,channel='행사 면담 미확인',appointment_confirmed=None,buyer_intent_at_ces=None,added_round='profile-sweep-1215',reviewed_products=keys,reviewed_capabilities=[],location_checked=ledger['location_review']['checked'],reviewed_at=stamp)
  if x.get('announcement'):
   assert k in scans and '연도' in scans[k]['event_signals']
   row.update(activity_status='전시·소개 예고',ces_2027_activity=dict(text=x['announcement'],source=r['directory_url'],section='CES 2027 전시사 소개 · 행사 예고 문단',checked_at=scans[k]['checked_at']))
   counts['announced']+=1
  if x.get('conditional_role'):
   a=x['conditional_role']
   assert a['goal'] in ('integrate','distribute') and set(a['products'])<=set(keys) and src==r['directory_url']
   row['reviewed_capabilities']=[dict(goal=a['goal'],products=a['products'],markets=a['markets'],question=a['question'],supportingRole=True,evidence=proof(a['text']))]
   counts['conditional']+=1
  counts['CES' if src==r['directory_url'] else ('homepage_with_profile' if k in scans else 'homepage_only')]+=1
  ledger['companies'].append(row);chosen.append(k)
 assert not supplemental or set(profiles)==seen
 ledger['checked']=stamp
 ledger['counts']['deep_reviewed']=len(ledger['companies'])
 ledger['counts']['deep_unreviewed']=ledger['counts']['registrations']-10-len(ledger['companies'])
 screened={x['exhibitor_id'] for x in ledger['profiles']}
 ledger['counts']['screened_only']=len((screened&set(reg))-known-set(chosen))
 ledger['definitions']['profile-sweep-1215']='제품 탐색 범위를 추가했습니다. 적용 산업은 공식 등록 분야입니다. 상세 미확인 수는 기업·기관 기준이며 행사장 안내용 10건을 제외합니다. 제품 확인만으로 판매·계약·시연·미팅 수락을 부여하지 않습니다.'
 for z in ledger['zone_coverage']:
  z['deep_reviewed']+=sum(z['area'] in {p['site'] for p in profiles[k]['locations']} for k in chosen)
 for t in ledger['topic_coverage']:
  ids=next(v['ids'] for v in categories if v['category']==t['official_topic'])
  t['deep_reviewed']+=len(set(chosen).intersection(ids))
 index=original('outputs/CES-데이터-색인.json')
 index['as_of']=stamp
 item=next(r for r in index['datasets'] if r['id']=='company_evidence_2027')
 item['count']=len(ledger['companies'])
 item['evidence_references'].append('데이터 출처.md#profile-sweep-1215')
 counts.update(total=len(seen),adopted=len(chosen),held=len(seen)-len(chosen),reviewed_total=len(ledger['companies']))
 print(dict(counts))
 if '--apply' in sys.argv:
  assert len(seen)==3515 and json.loads((root/ledger_path).read_text())==original(ledger_path)
  save(root/ledger_path,ledger);save(root/'outputs/CES-데이터-색인.json',index)
  save(base/'전수검토-집계.json',dict(counts))
 elif '--trial' not in sys.argv:
  assert ledger==json.loads((root/ledger_path).read_text()) and index==load('../CES-데이터-색인.json')
if __name__=='__main__':
 stamp=load('../CES2027-갱신-20261214/기업근거.json')['checked']
 if '--apply' in sys.argv:
  from datetime import datetime
  from zoneinfo import ZoneInfo
  stamp=datetime.now(ZoneInfo('Asia/Seoul')).isoformat(timespec='seconds')
 categories=load('../CES2027-갱신-20261214/분야별-등록근거.json')['categories']
 main()
