"""Retry only connection failures. Keep the first survey immutable and store review leads separately."""
import json, time, runpy, os
from pathlib import Path
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from urllib.parse import urljoin

root = Path(__file__).resolve().parent
base = runpy.run_path(str(root/'공식도메인-조사.py'))
out = root/'공식도메인-연결보완.jsonl'
def rows(file):
    with file.open() as f:
        yield from map(json.loads, f)

def probe(row):
    d = row['domain']
    rec = dict(domain=d, ids=row['ids'], previous=row['status'],checked_at=base['timestamp'](), attempts=[])
    hosts = [d,'www.'+d] if row['status'].endswith(('TimeoutError','IncompleteRead','ResetError','Disconnected')) else ['www.'+d]
    for host in hosts:
        a = dict(host=host)
        rec['attempts'].append(a)
        try:
            rule,delay,tag = base['robots'](host,{host})
            a['policy']=tag
            if rule and not rule.can_fetch(base['BOT'],'https://'+host+'/'):
                a['status']='robots_blocked'
                break
            time.sleep(delay)
            status,mime,loc,body=base['fetch'](host,'/')
            a['status']='home_http_'+str(status)
            if status==200 and 'html' in mime.lower() and body:
                p,_=base['page_summary'](body,host,'/',{host})
                if p['headings'] or p['title']:
                    rec['page']=p
                    a['status']='public_home'
                else: a['status']='missing_labels'
            break
        except RuntimeError as exc:
            a['status']=str(exc) if base['re'].fullmatch(r'robots_(?:http_[1-5][0-9]{2}|rate_deferred)',str(exc)) else 'held'
            break
        except Exception as exc:
            a['status']=type(exc).__name__
    return rec

if __name__=='__main__':
    done={r['domain'] for r in rows(out)} if out.exists() else set()
    todo=[r for r in rows(root/'공식도메인-조회.jsonl') if r['status'].startswith('access_failure_') and r['domain'] not in done and not r['policy'].get('www.'+r['domain'])]
    print(len(todo),flush=True)
    with out.open('a') as w, ThreadPoolExecutor(18) as t:
        for r in as_completed([t.submit(probe,x) for x in todo]):
            w.write(json.dumps(r.result(),ensure_ascii=False)+'\n')
            w.flush()
    print(Counter(x['attempts'][-1]['status'] for x in rows(out)))

def summarize():
    initial={r['domain']:r for r in rows(root/'공식도메인-조회.jsonl')}
    reg={r['exhibitor_id']:r for r in rows(root/'등록별-진행표.jsonl')}
    retry=list(rows(out))
    assert len(set(r['domain'] for r in retry))==len(retry)
    names=set()
    normalized=base['normalized']
    for r in retry:
        before=initial[r['domain']]
        assert r['previous']==before['status'] and r['ids']==before['ids']
        assert r['previous'].startswith('access_failure_')
        if 'page' not in r: continue
        p=r['page']
        assert p['url']=='https://'+r['attempts'][-1]['host']+'/'
        labels=normalized(' '.join([p['title'],*p['headings']]))
        for key in r['ids']:
            name=normalized(reg[key]['official_name'])
            if len(name)>=5 and name in labels:
                names.add(key)
    found={r['domain'] for r in retry if 'page' in r}
    first={d for d,r in initial.items() if r['status']=='public_home'}
    pending=set(initial)-first-found
    assert first.isdisjoint(found)
    missing=[reg[i] for d in pending for i in initial[d]['ids']]
    stats=dict(basis='ec0ab08', first_public=len(first), attempted=len(retry),
        recovered=len(found), public_total=len(first|found), remaining=len(pending),
        recovered_registrations=sum(len(initial[d]['ids']) for d in found),
        name_signal_only=sorted(names), pending_registrations=len(missing),
        pending_with_intro=sum(bool(i['description_sha256']) for i in missing),
        pending_with_existing_review=sum(bool(i['existing_review']) for i in missing),
        recovered_by_cause=Counter(initial[d]['status'] for d in sorted(found)),
        pending_by_original_cause=Counter(initial[d]['status'] for d in sorted(pending)),
        retry_outcome=Counter(r['attempts'][-1]['status'] for r in retry),
        limits='홈페이지 제목·표제와 이름 일치는 탐색 단서입니다. 동일 기업·거래 의향·시연 확정 근거로 사용하지 않습니다.')
    (root/'공식도메인-연결보완-집계.json').write_text(json.dumps(stats,ensure_ascii=False,indent=2)+'\n')

if __name__=='__main__':
    summarize()
