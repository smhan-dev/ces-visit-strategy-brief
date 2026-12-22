"""Join domain observations and source-verified evidence to CES registration IDs."""
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path
from urllib.parse import urlsplit
import json
import runpy

FOLDER = Path(__file__).parent
SCAN = runpy.run_path(str(FOLDER / '공식도메인-조사.py'))


def read_lines(name):
    with (FOLDER/name).open() as file:
        return [json.loads(line) for line in file]


def unique_index(rows, key):
    indexed = {row[key]:row for row in rows}
    assert len(indexed)==len(rows), key
    return indexed


def evidence_index(name, registrations, occurrences):
    data = json.loads((FOLDER/name).read_text())
    by_id = defaultdict(list)
    seen = set()
    for number, row in enumerate(data,1):
        assert len(row['registration_ids'])==1
        eid, = row['registration_ids']
        link = urlsplit(row['source_url'])
        assert link.scheme=='https' and link.hostname and not link.username and not link.password
        assert row['directory_url']==registrations[eid]['directory_url']
        assert datetime.fromisoformat(row['checked_at']).tzinfo and row['locator'] and row['limits']
        short = (eid,row['field'],row['source_url'])
        assert short not in seen, short
        seen.add(short)
        if 'occurrence_id' in row:
            assert row['occurrence_source']==occurrences[row['occurrence_id']]['url']
        by_id[eid].append(number)
    return by_id,data


def site_bucket(status):
    if status=='public_home':
        return '공개 HTML 확인 · 단서만'
    if (status.startswith('robots_') or status in {'redirect_deferred','redirect_budget'} or
        status in {'home_http_401','home_http_403','home_http_429'}):
        return '접근 정책·전환 경로 보류'
    if status=='non_html':
        return '공개 HTML 본문 미확보'
    return '접근·응답 실패'


def main():
    inputs = read_lines('등록별-진행표.jsonl')
    registrations = unique_index(inputs,'exhibitor_id')
    companies = {eid:r for eid,r in registrations.items() if r['record_kind']=='기업·기관 등록'}
    venues = len(registrations)-len(companies)
    assigned = defaultdict(set)
    for eid,row in companies.items():
        if row['official_domain']:
            assert SCAN['HOST'].fullmatch(row['official_domain'])
            assigned[row['official_domain']].add(eid)
    scans = unique_index(read_lines('공식도메인-조회.jsonl'),'domain')
    suspended = unique_index(read_lines('도메인-미확인-플랫폼중단.jsonl'),'id')
    assert all(eid in companies and not companies[eid]['official_domain'] for eid in suspended)

    occurrences_path = FOLDER.parent/'CES2027-갱신-20261214/방문활동.json'
    occurrences = unique_index(json.loads(occurrences_path.read_text())['activities'],'id')
    verified, reviews = evidence_index('공식도메인-원문대조.json',companies,occurrences)
    recovered, outside = evidence_index('도메인-미확인-외부대조.json',companies,occurrences)
    pending_name = '도메인-미확인-검색보류.json'
    pending = unique_index(json.loads((FOLDER/pending_name).read_text()),'id')
    assert not set(recovered)&set(pending)
    assert all(not companies[eid]['official_domain'] for eid in set(recovered)|set(pending))

    assert len(registrations)==4267 and len(companies)==4257 and len(assigned)==4107
    assert sum(len(ids) for ids in assigned.values())==4142
    assert len(set(scans)-set(assigned))==0
    additional = unique_index(read_lines('공개프로필-추가확인.jsonl'),'id')
    archive_path = FOLDER.parent/'CES2027-프로필-전수-20261215/프로필-수집.json'
    archive = unique_index(json.loads(archive_path.read_text())['rows'],'exhibitor_id')
    original_intro = {eid for eid,r in archive.items() if r['description']}
    new_intro = {eid for eid,r in additional.items() if r.get('description')}
    assert len(original_intro)==3260 and len(new_intro)==2 and not original_intro&new_intro
    assert len((original_intro|new_intro) & set(companies))==3260

    pages_by_type = Counter()
    signals_by_domain = Counter()
    status_by_domain = Counter()
    counts = Counter()
    for domain,row in scans.items():
        assert set(row['ids'])==assigned[domain] and len(row['ids'])==len(assigned[domain])
        assert set(row.get('identity_candidates',[]))<=assigned[domain]
        assert datetime.fromisoformat(row['checked_at']).tzinfo
        assert len(row['pages'])<=3 and bool(row['pages'])==(row['status']=='public_home')
        for page in row['pages']:
            host=urlsplit(page['url']).hostname
            aliases={domain,'www.'+domain,domain.removeprefix('www.')}
            assert host in aliases and SCAN['target'](page['url'],aliases)
            assert all(SCAN['clean_label'](label)==label.strip() for label in [page['title'],*page['headings']] if label)
            assert set(page['signals'])<=set(SCAN['SIGNALS'])
            pages_by_type[page.get('section','home')]+=1
        signals_by_domain.update({signal for page in row['pages'] for signal in page['signals']})
        status_by_domain[row['status']]+=1

    with (FOLDER/'도메인별-등록-진행.jsonl').open('w') as output:
        for eid,reg in registrations.items():
            domain = reg['official_domain'] if eid in companies else None
            row = {'exhibitor_id':eid,'directory_url':reg['directory_url'],'listed_domain':domain}
            scan = scans.get(domain)
            if eid not in companies:
                row['status']='행사장 안내 · 대상 외'
            elif scan:
                row['status']=site_bucket(scan['status'])
                row['domain_check']=scan['status']
                row['checked_at']=scan['checked_at']
                row['identity_name_signal']=eid in scan.get('identity_candidates',[])
                row['website_signals']=sorted({s for page in scan['pages'] for s in page['signals']})
            elif domain:
                row['status']='도메인 조회 미시도'
            else:
                row['status']='공식 등록 도메인 미확인'
                row['directory_followup']=('플랫폼 약관 검토 후 중단 · 결과 사용 보류' if eid in suspended
                                           else '플랫폼 약관 검토 후 재조회 보류')
                row['source_review']=('외부 공식 근거 대조' if eid in recovered else
                                      '외부 검색 · 확인할 원문 미발견' if eid in pending else
                                      '외부 공식 근거 재개 대기')
            if eid in verified:
                row['review_rows']=verified[eid]
            if eid in recovered:
                row['missing_domain_review_rows']=recovered[eid]
            counts[row['status']]+=1
            output.write(json.dumps(row,ensure_ascii=False,separators=(',',':'))+'\n')

    checked = max([x['checked_at'] for x in scans.values()]+[x['checked_at'] for x in reviews+outside])
    result = {
        'basis':'2a852a3','checked_through':checked,
        'registrations':len(registrations),'company_or_organization':len(companies),'venue_info':venues,
        'intro_descriptions':{
            'archive_all_rows':len(original_intro),
            'archive_companies':len(original_intro&set(companies)),
            'new_distinct_company_ids':len(new_intro),
            'current_companies':len((original_intro|new_intro)&set(companies)),
        },
        'listed_domains':{
            'registrations':sum(len(v) for v in assigned.values()),'distinct':len(assigned),
            'shared_across_registrations':sum(len(v)>1 for v in assigned.values()),
            'attempted':len(scans),'not_attempted':len(assigned)-len(scans),
            'public_html':status_by_domain['public_home'],
            'public_html_registrations':sum(len(r['ids']) for r in scans.values() if r['status']=='public_home'),
            'homepage_name_candidates':sum(len(r.get('identity_candidates',[])) for r in scans.values()),
            'statuses':dict(status_by_domain),'page_types':dict(pages_by_type),
            'signal_domain_counts':dict(signals_by_domain),
        },
        'missing_listed_domain':{
            'total':len(companies)-sum(len(ids) for ids in assigned.values()),
            'platform_lookup_suspended':len(suspended),
            'platform_lookup_not_attempted':len(companies)-sum(len(ids) for ids in assigned.values())-len(suspended),
            'platform_statuses_held':dict(Counter(r['status'] for r in suspended.values())),
            'registrations_with_independent_source_rows':len(recovered),
            'independent_source_rows':len(outside),
            'external_search_held':len(pending),
            'external_search_pending':len(companies)-sum(len(ids) for ids in assigned.values())-len(recovered)-len(pending),
            'registrations_pending_independent_source_review':len(companies)-sum(len(ids) for ids in assigned.values())-len(recovered),
        },
        'source_reviews':{'rows':len(reviews+outside),'unique_registrations':len(set(verified)|set(recovered)),
                          'listed_domain_rows':len(reviews),'listed_domain_registrations':len(verified),
                          'fields':dict(Counter(r['field'] for r in reviews+outside))},
        'registration_statuses':dict(counts),
    }
    (FOLDER/'공식도메인-집계.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({'domains':result['listed_domains'],'missing':result['missing_listed_domain'],
                      'source_reviews':result['source_reviews']},ensure_ascii=False))


if __name__=='__main__':
    main()
