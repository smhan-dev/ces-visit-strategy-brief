"""Check unresolved CES websites with standard HTTPS redirects and declared delays."""
from argparse import ArgumentParser
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from ipaddress import ip_address
from pathlib import Path
from urllib.parse import urljoin, urlsplit
from urllib.robotparser import RobotFileParser
import fcntl
import http.client
import hashlib
import json
import re
import runpy
import socket
import time

FOLDER = Path(__file__).resolve().parent
BASE = runpy.run_path(str(FOLDER/'공식도메인-조사.py'))
OUT = FOLDER/'공식도메인-접근보완.jsonl'
REDIRECT = {301, 302, 303, 307, 308}
TRANSIENT = {'robots_http_500','robots_http_503','home_http_502','home_http_503'}
ROBOT_REDIRECT = {'robots_http_'+str(code) for code in REDIRECT}
HOME_REDIRECT = {'home_http_'+str(code) for code in REDIRECT}
CONNECTION = {'SSLCertVerificationError','gaierror','TimeoutError','ConnectionRefusedError',
              'SSLError','ConnectionResetError','OSError','RemoteDisconnected','IncompleteRead'}
HOLD = re.compile(r'(?:robots_blocked|(?:home|robots)_http_(?:401|403|406|418|423|429|444|451))\Z')
DIRECTIVE = re.compile(r'(?i)^\s*(?:user-agent|sitemap|allow|disallow|crawl-delay|request-rate)\s*:')
MAX_DELAY = 45


def load_jsonl(name):
    entries = [json.loads(line) for line in (FOLDER/name).read_text().splitlines()]
    indexed = {row['domain']:row for row in entries}
    assert len(indexed)==len(entries), name
    return indexed


def select(first, retry):
    status = first['status']
    attempted = retry.get('attempts',[])
    history = [status, *(row['status'] for row in attempted)]
    if any(HOLD.fullmatch(s) for s in history):
        return 'held_access_rule', None
    for row in attempted:
        if row['status'] in ROBOT_REDIRECT|HOME_REDIRECT|{'robots_rate_deferred','robots_http_200'}:
            return 'canonical_retry', row['host']
    if status in ROBOT_REDIRECT|{'redirect_deferred','redirect_budget','robots_http_200','robots_rate_deferred'}|TRANSIENT:
        return 'canonical_retry', first['domain']
    if status=='access_failure_gaierror' or any(row['status']=='gaierror' for row in attempted):
        return 'dns_ipv6_check', first['domain']
    if any(row['status'] in CONNECTION for row in attempted) or status.startswith('access_failure_'):
        return 'held_connection_seen', None
    return 'held_status_seen', None


def redirect_url(host, path, location, aliases):
    try:
        parsed = urlsplit(urljoin('https://'+host+path,location))
        if (parsed.scheme=='https' and parsed.hostname in aliases and
            parsed.netloc.lower() in {parsed.hostname,parsed.hostname+':443'} and not parsed.query and
            BASE['safe_path'](parsed.path or '/')):
            return parsed.hostname,parsed.path or '/'
    except ValueError:
        pass
    return None


def parse_policy(code, content_type, body):
    if code in (404,410):
        return None,1.0,'robots_absent'
    if code!=200:
        return None,None,'robots_http_'+str(code)
    if len(body)>600_000:
        return None,None,'robots_policy_unreadable'
    contents = body.decode('utf-8-sig','replace')
    lines = [part.partition('#')[0].strip() for part in contents.splitlines()]
    lines = [line for line in lines if line]
    if ('\ufffd' in contents or (lines and not any(DIRECTIVE.match(line) for line in lines)) or
        any('<' in line or '\x00' in line for line in lines) or ('html' in content_type.lower() and not lines)):
        return None,None,'robots_policy_unreadable'
    rule = RobotFileParser()
    rule.parse(lines)
    # Apply the longest declared wait conservatively, including decimal crawl delays.
    delay = 1.0
    for line in lines:
        key,_,value = line.partition(':')
        key,value = key.strip().lower(),value.strip()
        if key=='crawl-delay':
            if not re.fullmatch(r'[0-9]+(?:\.[0-9]+)?',value):
                return None,None,'robots_rate_deferred'
            delay = max(delay,float(value))
        if key=='request-rate':
            rate = re.fullmatch(r'[1-9][0-9]*/([0-9]+(?:\.[0-9]+)?)',value)
            if not rate:
                return None,None,'robots_rate_deferred'
            delay = max(delay,float(rate.group(1)))
    if delay>MAX_DELAY:
        return None,None,'robots_rate_deferred'
    return rule,delay,'robots_checked'


def ipv6(host):
    try:
        addresses = socket.getaddrinfo(host,443,socket.AF_INET6,socket.SOCK_STREAM)
    except socket.gaierror:
        return None
    for address in addresses:
        addr = ip_address(address[4][0])
        if addr.is_global and not (addr.is_multicast or addr.is_reserved or addr.ipv4_mapped):
            return str(addr)
    return None


def fetch_ipv6(host,path,address):
    conn = http.client.HTTPSConnection(host,timeout=5)
    conn._create_connection = lambda _addr,timeout,source:socket.create_connection((address,443),timeout,source)
    try:
        conn.request('GET',path,headers={'User-Agent':BASE['BOT'],'Accept':'text/html,text/plain','Accept-Encoding':'identity'})
        response = conn.getresponse()
        body = response.read(600_001) if response.status==200 else b''
        return response.status,response.getheader('Content-Type',''),response.getheader('Location',''),body
    finally:
        conn.close()


def observe(row, prior, alternate=None, checked_hosts=()):
    domain = row['domain']
    method,host = ('untried_standard_alias',alternate) if alternate else select(row,prior)
    result = {'domain':domain,'ids':row['ids'],'previous':row['status'],'method':method,'status':method,'attempts':[]}
    if host is None:
        return result
    result['checked_at'] = BASE['timestamp']()
    aliases = {domain,'www.'+domain,domain.removeprefix('www.')}
    if domain.startswith('www.'):
        aliases.discard('www.'+domain)
    known_failures = {p['host'] for p in prior.get('attempts',[]) if p['status'] in CONNECTION}
    if alternate:
        known_failures.update(checked_hosts)
    rate = {}
    last = {}

    def request(h,p):
        route = {'host':h,'path':p}
        result['attempts'].append(route)
        # The declared rate on either DNS spelling governs all later requests in this job.
        wait = max(rate.values(),default=1.0)
        time.sleep(max(0, max(last.values(),default=0)+wait-time.monotonic()))
        last[h] = time.monotonic()
        try:
            if method=='dns_ipv6_check':
                address = ipv6(h)
                if not address:
                    route['status']='no_public_ipv6_route'
                    return None
                response = fetch_ipv6(h,p,address)
            else:
                response = BASE['fetch'](h,p)
            route['status']='http_'+str(response[0])
            return response
        except Exception as exc:
            route['status']='access_failure_'+type(exc).__name__
            return None

    def rules_for(h):
        dest = (h,'/robots.txt')
        visited = set()
        for _ in range(4):
            if dest in visited:
                return None,None,'robots_redirect_loop'
            visited.add(dest)
            if dest[0] in known_failures and method!='dns_ipv6_check':
                return None,None,'held_connection_seen'
            answer = request(*dest)
            if answer is None:
                return None,None,result['attempts'][-1]['status']
            status,mime,location,body = answer
            if status not in REDIRECT:
                return parse_policy(status,mime,body)
            target = redirect_url(*dest,location,aliases)
            if not target or not target[1].lower().endswith('/robots.txt'):
                return None,None,'robots_redirect_outside'
            dest = target
        return None,None,'robots_redirect_budget'

    path = '/'
    seen = set()
    rules = {}
    for _ in range(5):
        if (host,path) in seen:
            result['status']='home_redirect_loop'
            return result
        seen.add((host,path))
        if host not in rules:
            rule,delay,tag = rules_for(host)
            if delay is None:
                result['status']=tag
                return result
            rules[host]=rule
            rate[host]=delay
        rule=rules[host]
        if rule and not rule.can_fetch(BASE['BOT'],'https://'+host+path):
            result['status']='robots_blocked'
            return result
        reply = request(host,path)
        if reply is None:
            result['status']=result['attempts'][-1]['status']
            return result
        status,mime,location,body = reply
        if status in REDIRECT:
            target = redirect_url(host,path,location,aliases)
            if target is None:
                result['status']='home_redirect_outside'
                return result
            host,path=target
            continue
        if status!=200:
            result['status']='home_http_'+str(status)
            return result
        if 'html' not in mime.lower() or not body:
            result['status']='non_html'
            return result
        page,_ = BASE['page_summary'](body,host,path,aliases)
        if not (page['title'] or page['headings']):
            result['status']='missing_labels'
            return result
        result.update(status='public_home',page=page,declared_delay_seconds=max(rate.values()))
        return result
    result['status']='home_redirect_budget'
    return result



def summarize():
    first=load_jsonl('공식도메인-조회.jsonl')
    previous=load_jsonl('공식도메인-연결보완.jsonl')
    baseline={h for h,r in first.items() if r['status']=='public_home' or 'page' in previous.get(h,{})}
    rerun=load_jsonl(OUT.name)
    alias_name='공식도메인-www추가.jsonl'
    aliases=load_jsonl(alias_name)
    reviewed=json.loads((FOLDER/'공식도메인-접근보완-검수.json').read_text())
    registered = {eid:host for host,row in first.items() for eid in row['ids']}
    assert len(first)==4107 and len(baseline)==3188 and set(first)-baseline==set(rerun)
    assert len(aliases)==147 and all(rerun[h]['status']=='robots_redirect_outside' for h in aliases)
    for scans in (rerun,aliases):
        for domain,row in scans.items():
            assert row['ids']==first[domain]['ids'] and row['previous']==first[domain]['status']
            allowed={domain,'www.'+domain,domain.removeprefix('www.')}
            if row['method']=='held_access_rule':
                assert not row['attempts']
            assert all(a['host'] in allowed and BASE['safe_path'](a['path']) for a in row['attempts'])
            page=row.get('page')
            assert bool(page)==(row['status']=='public_home')
            if page:
                assert BASE['target'](page['url'],allowed)
                labels=[page['title'],*page['headings']]
                assert all(BASE['clean_label'](label)==label.strip() for label in labels if label)
                assert 1<=row['declared_delay_seconds']<=MAX_DELAY
    for domain,row in aliases.items():
        checked={domain,*first[domain]['policy'],
                 *(a['host'] for a in rerun[domain]['attempts']),
                 *(a['host'] for a in previous.get(domain,{}).get('attempts',[]))}
        assert row['attempts'] and row['attempts'][0]['host'] not in checked
    first_pages={h for h,r in rerun.items() if r['status']=='public_home'}
    alias_pages={h for h,r in aliases.items() if r['status']=='public_home'}
    held=set(reviewed['quality_holds'])
    assert not first_pages&alias_pages and held<=first_pages|alias_pages
    accepted=(first_pages|alias_pages)-held
    unresolved=set(first)-baseline-accepted
    manual_homes=set()
    manual_docs=set()
    for row in reviewed['independent_sources']:
        assert registered[row['exhibitor_id']]==row['listed_domain']
        for key in ('source_url','independent_identity_source'):
            link=row.get(key)
            if link:
                parsed=urlsplit(link)
                assert parsed.scheme=='https' and parsed.hostname and not parsed.username and not parsed.password
                assert not BASE['SENSITIVE'].search(link)
        domains=manual_homes if row['source_type'].endswith('홈페이지') else manual_docs
        domains.add(row['listed_domain'])
    reg_rows={r['exhibitor_id']:r for r in map(json.loads,
              (FOLDER/'등록별-진행표.jsonl').read_text().splitlines())}
    missing_home_ids={eid for domain in unresolved-manual_homes for eid in first[domain]['ids']}
    recorded=Counter()
    for domain in sorted(unresolved):
        status='landing_quality_hold' if domain in held else aliases.get(domain,rerun[domain])['status']
        recorded[status]+=1
    attempts=list(rerun.values())+list(aliases.values())
    assert len(recorded)>0 and sum(recorded.values())==len(unresolved)
    hashes={name:hashlib.sha256((FOLDER/name).read_bytes()).hexdigest()
            for name in (OUT.name,alias_name,'공식도메인-접근보완-검수.json')}
    data={
        'basis':'0ec69de','checked_through':max(r['checked_at'] for r in reviewed['independent_sources']+attempts
                                              if 'checked_at' in r),
        'baseline_direct_homepages':len(baseline),'reviewed_remaining_domains':len(rerun),
        'methods':Counter(r['method'] for r in rerun.values()),
        'initial_outcomes':Counter(r['status'] for r in rerun.values()),
        'additional_alias_outcomes':Counter(r['status'] for r in aliases.values()),
        'response_candidates':len(first_pages|alias_pages),'landing_quality_holds':len(held),
        'new_direct_homepages':len(accepted),'direct_homepages_total':len(baseline|accepted),
        'direct_coverage_registrations':sum(len(first[h]['ids']) for h in baseline|accepted),
        'remaining_directly_unresolved':len(unresolved),'remaining_outcomes':recorded,
        'independent_sources':len(reviewed['independent_sources']),
        'unresolved_with_independent_homepages':len(unresolved&manual_homes),
        'unresolved_with_alternative_documents_only':len((unresolved&manual_docs)-manual_homes),
        'direct_or_independent_homepages_total':len(baseline|accepted|manual_homes),
        'remain_without_homepage':len(unresolved-manual_homes),
        'pending_registrations_with_archived_intro':sum(bool(reg_rows[eid]['description_sha256'])
                                                       for eid in missing_home_ids),
        'pending_registrations_with_existing_review':sum(bool(reg_rows[eid]['existing_review'])
                                                        for eid in missing_home_ids),
        'sha256':hashes,
    }
    target=FOLDER/'공식도메인-접근보완-집계.json'
    target.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(data,ensure_ascii=False))



def main():
    parser=ArgumentParser()
    parser.add_argument('--limit',type=int,default=919)
    parser.add_argument('--workers',type=int,choices=range(1,25),default=22)
    parser.add_argument('--untried-www',action='store_true')
    parser.add_argument('--summarize',action='store_true')
    args=parser.parse_args()
    if args.summarize:
        summarize()
        return
    first=load_jsonl('공식도메인-조회.jsonl')
    retry=load_jsonl('공식도메인-연결보완.jsonl')
    pending=[r for host,r in first.items() if r['status']!='public_home' and 'page' not in retry.get(host,{})]
    assert len(pending)==919
    outfile = OUT
    if args.untried_www:
        already=load_jsonl(OUT.name)
        assert len(already)==919
        candidates=[]
        for row in pending:
            domain=row['domain']
            now=already[domain]
            if now['status']!='robots_redirect_outside':
                continue
            old=retry.get(domain,{})
            checked={row['domain'],*row['policy'],
                     *(a['host'] for a in now['attempts']),*(a['host'] for a in old.get('attempts',[]))}
            alias='www.'+domain if not domain.startswith('www.') else domain.removeprefix('www.')
            if alias not in checked:
                candidates.append((row,old,alias,checked))
        outfile=FOLDER/'공식도메인-www추가.jsonl'
    else:
        candidates=[(r,retry.get(r['domain'],{})) for r in pending]
    # Record held rows too, so all candidate IDs are accounted for after a resume.
    with outfile.open('a') as file:
        fcntl.flock(file,fcntl.LOCK_EX|fcntl.LOCK_NB)
        done=load_jsonl(outfile.name)
        queued=[args for args in candidates if args[0]['domain'] not in done]
        print('pending',len(queued),flush=True)
        with ThreadPoolExecutor(args.workers) as pool:
            jobs = [pool.submit(observe,*row) for row in queued[:args.limit]]
            counts=Counter()
            for i,job in enumerate(as_completed(jobs),1):
                rec=job.result()
                file.write(json.dumps(rec,ensure_ascii=False,separators=(',',':'))+'\n')
                file.flush()
                counts[rec['status']]+=1
                if i%50==0:
                    print('recorded',i,'html',counts['public_home'],flush=True)
        print('finished',sum(counts.values()),'html',counts['public_home'],flush=True)


if __name__=='__main__':
    aliases={'example.org','www.example.org'}
    assert redirect_url('example.org','/robots.txt','https://WWW.example.org:443/en/robots.txt',aliases)==('www.example.org','/en/robots.txt')
    assert not redirect_url('example.org','/robots.txt','https://www.example.org/robots.txt?token=fake',aliases)
    assert not redirect_url('example.org','/robots.txt','https://another.org/robots.txt',aliases)
    assert not redirect_url('example.org','/robots.txt','http://www.example.org/robots.txt',aliases)
    assert parse_policy(200,'text/html',b'<html>unavailable</html>')[1] is None
    assert parse_policy(200,'text/html',b'User-agent: *\nCrawl-delay: 2.5')[1]==2.5
    assert parse_policy(200,'text/plain',b'User-agent: *\nRequest-rate: 2/15')[1]==15
    assert parse_policy(200,'text/plain',b'User-agent: *\nCrawl-delay: 60')[1] is None
    rule,_,_=parse_policy(200,'text/plain',b'User-agent: *\nDisallow: /blocked*')
    assert not rule.can_fetch(BASE['BOT'],'https://example.org/blocked-path')
    main()
