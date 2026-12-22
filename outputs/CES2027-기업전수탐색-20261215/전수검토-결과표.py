from pathlib import Path
import json,collections
base=Path(__file__).resolve().parent
def read(file):return json.loads((base/file).read_text())
def records(file):return list(map(json.loads,(base/file).read_text().splitlines()))
reg={r['exhibitor_id']:r for r in records('등록별-진행표.jsonl') if r['record_kind']=='기업·기관 등록'}
ledger={x['exhibitor_id']:x for x in read('../CES2027-갱신-20261214/기업근거.json')['companies']}
screen=records('프로필-제품대조.jsonl')+records('소개문없음-보완.jsonl')
limits=read('제품범위-재판정.json')
sites={i:(r['domain'],r['status']) for file in ('소개문없음-홈페이지대조.jsonl','프로필-추가조회.jsonl') for r in records(file) for i in r['exhibitor_ids']}
assert len(screen)==len(set(x['exhibitor_id'] for x in screen))==3515
assert {x['exhibitor_id'] for x in screen}==set(reg)-{i for i,r in ledger.items() if r.get('added_round')!='profile-sweep-1215'}
result=[]
for x in screen:
 k=x['exhibitor_id'];r=ledger.get(k); has='sha256' in x;state=x['status']
 if r:state='제품 탐색 근거 확인'
 elif k in limits:state='추천 분류·등록 동일성 보류'
 elif state=='제품 단서 개별 대조 대기':state='공개 단서만 확인 · 품목 또는 등록 주체 미확정'
 result.append(dict(id=k,name=reg[k]['official_name'],profile=has,website=sites.get(k),decision=state,products=r['reviewed_products'] if r else [],roles=[v['goal'] for v in r['reviewed_capabilities']] if r else [],announcement=bool(r and r['ces_2027_activity']),evidence=r['product_or_role'] if r else None,lookup='프로필-제품대조.jsonl' if has else '소개문없음-보완.jsonl'))
assert sum(bool(x['products']) for x in result)==read('전수검토-집계.json')['adopted']
(base/'전수검토-결과표.jsonl').write_text(''.join(json.dumps(r,ensure_ascii=False,separators=(',',':'))+'\n' for r in result))
print(collections.Counter(x['decision'] for x in result))
