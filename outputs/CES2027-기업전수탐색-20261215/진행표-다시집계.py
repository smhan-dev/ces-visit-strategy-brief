from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo
import hashlib, json, re

root = Path('outputs')
base = root / 'CES2027-갱신-20261214'
out = root / 'CES2027-기업전수탐색-20261215'
def read(path):
    return json.loads(path.read_text())
directory = read(base / '전시사명부.json')['exhibitors']
classes = {x['exhibitor_id']:x['categories'] for x in read(base / '현재명부.json')['exhibitors']}
profiles = {x['exhibitor_id']:x for x in read(root / 'CES2027-프로필-전수-20261215/프로필-수집.json')['rows']}
companies = {x['exhibitor_id']:x for x in read(base / '기업근거.json')['companies']}
reviews = {x['exhibitor_id']:x for x in read(root / 'CES2027-기업검토-20261215/등록별-검토결과.json')['registrations']}
occurrences = {a['id']:a for a in read(base / '방문활동.json')['activities']}
extra = {x['id']:x for x in map(json.loads,(out/'공개프로필-추가확인.jsonl').read_text().splitlines())}
findings = defaultdict(list)
for i,x in enumerate(read(out / '공식출처-심층확인.json'),1):
    for eid in x['registration_ids']:
        findings[eid].append(i)
assert len(directory)==len(profiles)==len(classes)==4267
family = {
    '파트너 모집':r'\b(?:become|seeking|looking for|join|apply as|recruiting)\b.{0,45}\b(?:partners?|resellers?|distributors?|vendors?|suppliers?)\b|파트너\s*모집',
    '조달·매입':r'\b(?:procurement|sourcing|supplier portal|purchase order|surplus inventory|vendor registration|RFQ|RFP)\b|조달|매입',
    '유통':r'\b(?:distribut(?:or|ion|es)|wholesal(?:e|er)|resell(?:er|ing))\b|유통|도매',
    '기술 협력·사용권':r'\b(?:co.develop\w*|joint development|strategic partnership|licen[sc]\w*|SDK|API|OEM|ODM)\b|공동\s*개발|라이선스',
    '한국 접점':r'\b(?:South Korea|Republic of Korea|Korean|Korea|Seoul)\b|한국|서울',
    '행사 상담':r'\b(?:book|schedule|request|register for|arrange)\b.{0,35}\b(?:meeting|demo|consultation|appointment)\b|현장\s*상담',
    'CES 2027 표기':r'\bCES\s*®?\s*2027\b',
    '전시·시연 표기':r'\b(?:live demo|demonstrat\w*|showcas\w*|exhibiting|booth)\b|시연|출품',
}
patterns={tag:re.compile(p,re.I) for tag,p in family.items()}
seen=Counter()
totals=Counter()
status_counts=defaultdict(Counter)
with (out/'등록별-진행표.jsonl').open('w') as f:
    for item in directory:
        eid=item['exhibitor_id']
        profile=profiles[eid]
        company=companies.get(eid,{})
        prev=reviews.get(eid)
        x=extra.get(eid,{})
        is_company=item['record_kind']=='기업·기관 등록'
        description=profile['description'] or x.get('description')
        found=[tag for tag,p in patterns.items() if is_company and description and p.search(description)]
        seen.update(found)
        if is_company:
            totals['기업·기관 등록']+=1
            totals['소개문 보유']+=bool(description)
            totals['도메인 보유']+=bool(profile['official_domain'])
            totals['상세 원장']+=bool(company)
            totals['소개문 단서 1개 이상']+=bool(found)
            totals['별도 공식 출처 이번 확인']+=bool(findings[eid])
        occurrence_ids=[ref['id'] for ref in company.get('occurrence_refs',[]) if ref['id'] in occurrences]
        states={}
        states['기본정보']='공식 등록 확인' if is_company else '안내용 등록'
        states['홈페이지 동일성']='프로필 기재 도메인 · 개별 동일성 미조사' if profile['official_domain'] else '도메인 미확인'
        states['제품·산업·용도']='기존 상세 검토' if company else '공식 소개문 확보 · 개별 검토 대기' if description else '소개문 미확보'
        states['거래·협력']='기존 역할 근거 있음' if company.get('reviewed_capabilities') else '단서 확인 · 심층 검증 대기' if set(found)-{'CES 2027 표기','전시·시연 표기'} else '소개문에서 검색 단서 미발견' if description else '미조사'
        states['CES 현장']='기존 현장 근거 있음' if company.get('ces_2027_activity') else '소개문에 현장 단서 · 개별 검증 대기' if set(found)&{'CES 2027 표기','전시·시연 표기','행사 상담'} else '소개문에서 검색 단서 미발견' if description else '미조사'
        if not is_company:
            for key in states:
                if key!='기본정보':states[key]='안내용 등록 · 조사 집계 제외'
        if is_company:
            for key,value in states.items():status_counts[key][value]+=1
        record={
            'exhibitor_id':eid,'official_name':item['official_name'],'record_kind':item['record_kind'],
            'directory_url':item['detail_url'],'directory_checked':item['verified_on'],
            'official_categories':classes[eid], 'booth_refs':[b['booth_or_room'] for b in item['locations']],
            'official_domain':profile.get('official_domain'),
            'profile_state':x.get('status') or profile.get('attempt_status') or '보관본 확인',
            'profile_checked':x.get('checked_at') or profile.get('source_checked') or profile.get('attempt_checked'),
            'description_sha256':hashlib.sha256(description.encode()).hexdigest() if description else None,
            'description_source':'기존 프로필 수집본' if profile['description'] else '공개프로필 추가확인' if description else None,
            'description_locator':'og:description' if description else None,
            'existing_review': bool(company),'existing_review_log':bool(prev),
            'product_keys':company.get('reviewed_products',[]),
            'role_evidence_labels':[{'goal':c.get('goal'),'products':c.get('products',[]),'markets':c.get('markets',[]),'supporting':bool(c.get('supportingRole'))} for c in company.get('reviewed_capabilities',[])],
            'event_status':company.get('activity_status'), 'occurrence_ids':occurrence_ids,
            'meeting_channel':company.get('channel'),'meeting_confirmed':bool(company.get('appointment_confirmed')),
            'screened_signals':found,'followup_evidence_rows':findings[eid],'states':states,
        }
        f.write(json.dumps(record,ensure_ascii=False,separators=(',',':'))+'\n')
summary={'basis':'cd178da','checked_at':datetime.now(ZoneInfo('Asia/Seoul')).isoformat(timespec='seconds'),'totals':totals,'existing_profiles':len(profiles),'screen_rules':family,'signal_counts':seen,'stage_states':status_counts,'extra_lookup_statuses':Counter(r['status'] for r in extra.values())}
(out/'집계.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n')
print(json.dumps({'totals':totals,'signals':seen,'additional':summary['extra_lookup_statuses']},ensure_ascii=False))
