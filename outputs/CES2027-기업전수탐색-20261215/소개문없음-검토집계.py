"""Build and validate the ID-level review, without importing it into the catalogue."""
from argparse import ArgumentParser
from collections import Counter
from datetime import datetime
from pathlib import Path
from urllib.parse import urlsplit
import json
import re
import runpy
import subprocess

FOLDER = Path(__file__).resolve().parent
SCAN = runpy.run_path(str(FOLDER/'소개문없음-홈페이지조사.py'))
OUT = FOLDER/'소개문없음-보완.jsonl'
PRODUCT_FIELDS = {'product_keys','text','source','section','checked_at'}
ACCEPTED = '제품 근거 채택 제안'


def reason_for(reg, lookup, websites, blocked, held):
    domain=reg['official_domain']
    if not domain:
        return '도메인 미확인','기업·주최기관의 공식 출처를 별도로 검색한 뒤 등록 법인과 제품의 연결을 확인합니다.'
    if domain in held:
        return '기존 홈페이지 내용 보류','보존본에 제품을 연결할 수 있는 공식 내용이 부족합니다.'
    if lookup:
        if lookup['status']=='접근 제한':
            return '공식 페이지 접근 제한','현재 접근 규칙이나 HTTP 제한으로 해당 페이지를 더 확인하기 어렵습니다.'
        if not lookup['pages']:
            return '공식 페이지 재조회 실패','이전에 확인한 경로에서 이번 공개 본문을 확보하기 어려웠습니다.'
        if any(page.get('product_excerpt') for page in lookup['pages']):
            return '제품 단서 개별 대조 대기','공개 본문에 관련 문구가 있습니다. 회사 자체 제품과 적용 범위를 검증한 뒤 채택합니다.'
        return '공개 본문 제품 근거 미확보','확인한 공개 페이지에서 기존 제품 분류에 연결할 구체적인 근거를 확보하기 어려웠습니다.'
    if blocked.get(domain):
        return '기존 접근 제한','이미 접근 제한을 확인한 공식 주소를 보류합니다.'
    if websites.get(domain):
        return '보존 주소 재조회 보류','공개 경로 후보의 이번 접근 허용 범위 또는 기업 연결을 확인하기 어려웠습니다.'
    return '공식 페이지 연결 미확인','기존에 접근 가능한 공개 홈페이지로 확인된 경로를 찾기 어려웠습니다.'


def known_proofs(targets):
    prior = {}
    for filename in ('공식도메인-원문대조.json','도메인-미확인-외부대조.json','공식출처-심층확인.json'):
        data=json.loads((FOLDER/filename).read_text())
        for item in data:
            for eid in set(item['registration_ids'])&targets.keys():
                prior.setdefault(eid,[]).append({'file':filename,'field':item['field'],
                    'source':item['source_url'],'section':item['locator'],'checked_at':item['checked_at']})
    return prior


def new_inventory(reviews):
    targets=SCAN['target_registrations']()
    websites,blocked,held=SCAN['known_pages']()
    scans=SCAN['read_lines']('소개문없음-홈페이지대조.jsonl')
    assert len({s['domain'] for s in scans})==len(scans)
    by_id={}
    for scan in scans:
        for eid in scan['exhibitor_ids']:
            assert targets[eid]['official_domain']==scan['domain'] and eid not in by_id
            by_id[eid]=scan
    prior=known_proofs(targets)
    assert set(reviews)<=targets.keys()
    for eid,reg in targets.items():
        scan=by_id.get(eid)
        domain=reg['official_domain']
        status,limit=reason_for(reg,scan,websites,blocked,held)
        record={'exhibitor_id':eid,'official_name':reg['official_name'],
                'directory_url':reg['directory_url'],'listed_domain':domain,'status':status,
                'basis':SCAN['BASIS'],'limits':limit,
                'review_evidence':{'registration_profile_state':reg['profile_state'],
                                   'registration_profile_checked_at':reg['profile_checked']}}
        if scan:
            record['review_evidence'].update(website_check=scan['status'],observed_at=scan['checked_at'],
                pages=[{'url':p['url'],'locator':p.get('section') or p['title'] or '공개 페이지',
                        'has_product_clue':'product_excerpt' in p}
                       for p in scan['pages']])
        if eid in prior:
            record['separate_role_or_event_references']=prior[eid]
        result=reviews.get(eid)
        if result:
            record.update(result)
        yield record


def verify(records):
    targets=SCAN['target_registrations']()
    assert targets.keys()=={r['exhibitor_id'] for r in records} and len(records)==len(targets)==978
    source=subprocess.check_output(['git','show',SCAN['BASIS']+':src/events/ces2027/companyCatalog.ts'],
                                   cwd=FOLDER.parent.parent,text=True)
    value=source.split('const vocabulary = {',1)[1].split('} satisfies',1)[0]
    vocabulary={quoted or plain for quoted,plain in re.findall(r"(?m)^  (?:'([^']+)'|([a-z][a-z-]+)):",value)}
    for row in records:
        eid=row['exhibitor_id']
        assert row['directory_url']==targets[eid]['directory_url'] and row['basis']==SCAN['BASIS']
        assert row.get('limits') and row.get('review_evidence')
        if row['status']!=ACCEPTED:
            assert not PRODUCT_FIELDS.intersection(row)
            continue
        assert PRODUCT_FIELDS<=row.keys()
        url=urlsplit(row['source'])
        assert url.scheme=='https' and url.hostname and not url.username and not url.password
        assert datetime.fromisoformat(row['checked_at']).tzinfo
        keys=row['product_keys']
        assert keys and len(keys)==len(set(keys)) and set(keys)<=vocabulary
        assert re.search(r'[가-힣].*(?:합니다|습니다|입니다)\.$',row['text']) and row['section'].strip()
        assert not set(row)&{'purchase_intent','meeting_request','occurrence_ids','role','event_status'}
    return dict(Counter(row['status'] for row in records))


def main():
    parser=ArgumentParser()
    action=parser.add_mutually_exclusive_group()
    action.add_argument('--review-file',type=Path)
    action.add_argument('--rebuild',action='store_true')
    args=parser.parse_args()
    if args.review_file or args.rebuild:
        if args.review_file:
            reviewed=json.loads(args.review_file.read_text())
        else:
            fields=PRODUCT_FIELDS|{'exhibitor_id','status','limits','additional_review'}
            reviewed=[{key:value for key,value in row.items() if key in fields} for row in SCAN['read_lines'](OUT.name)
                      if row['status']==ACCEPTED or row.get('additional_review')]
        assert len({r['exhibitor_id'] for r in reviewed})==len(reviewed)
        rows=list(new_inventory({r['exhibitor_id']:r for r in reviewed}))
        verify(rows)
        duplicate_guard=OUT.with_suffix('.tmp')
        duplicate_guard.write_text(''.join(json.dumps(r,ensure_ascii=False,separators=(',',':'))+'\n'
                                           for r in rows))
        duplicate_guard.replace(OUT)
    rows=SCAN['read_lines'](OUT.name)
    print(json.dumps(verify(rows),ensure_ascii=False))


if __name__=='__main__':
    main()
