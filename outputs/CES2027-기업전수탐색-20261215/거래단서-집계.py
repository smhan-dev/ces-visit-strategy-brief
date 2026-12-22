"""Deduplicate the existing official site signals without promoting marks to claims."""
from collections import Counter
import json
from pathlib import Path
from urllib.parse import urlsplit

FOLDER = Path(__file__).resolve().parent
SOURCES = ('공식도메인-조회.jsonl','공식도메인-연결보완.jsonl',
           '공식도메인-접근보완.jsonl','공식도메인-www추가.jsonl')
SIGNALS = {'procurement','distribution','partner_recruitment','integration'}


def jsonl(name):
    with (FOLDER/name).open() as source:
        yield from map(json.loads,source)


def canonical(url):
    p = urlsplit(url)
    assert p.scheme=='https' and p.hostname and not p.username and not p.password
    return (p.hostname.removeprefix('www.'),p.path.rstrip('/') or '/',p.query)


def main():
    registers = {r['exhibitor_id']:r for r in jsonl('등록별-진행표.jsonl')}
    excluded = {x['domain'] for x in json.loads((FOLDER/'홈페이지-내용보류.json').read_text())['rows']}
    excluded.update(json.loads((FOLDER/'공식도메인-접근보완-검수.json').read_text())['quality_holds'])
    signals = {}
    stats = Counter()
    for dataset in SOURCES:
        for site in jsonl(dataset):
            pages = site.get('pages',[site['page']] if 'page' in site else [])
            for page in pages:
                found = SIGNALS.intersection(page['signals'])
                if not found:
                    continue
                stats['pages_with_signals_before_dedup'] += 1
                if site['domain'] in excluded:
                    stats['quality_held_pages'] += 1
                    continue
                for eid in site['ids']:
                    reg = registers[eid]
                    if reg['record_kind']!='기업·기관 등록':
                        continue
                    assert reg['official_domain']==site['domain']
                    key = (eid,canonical(page['url']))
                    row = signals.setdefault(key,{'exhibitor_id':eid,'url':page['url'],'signals':set(),
                                                  'observations':[]})
                    row['signals'].update(found)
                    row['observations'].append({'dataset':dataset,'checked_at':site['checked_at'],
                        'section':page.get('section','home')})
                    stats['registration_observations_before_dedup'] += 1
    by_signal = Counter()
    with (FOLDER/'거래단서-색인.jsonl').open('w') as file:
        for key in sorted(signals):
            row = signals[key]
            row['signals'] = sorted(row['signals'])
            by_signal.update(row['signals'])
            file.write(json.dumps(row,ensure_ascii=False,separators=(',',':'))+'\n')
    stats['registration_source_pairs'] = len(signals)
    stats['registrations'] = len({key[0] for key in signals})
    print(json.dumps({'counts':stats,'signals_by_pair':by_signal},ensure_ascii=False))


if __name__=='__main__':
    main()
