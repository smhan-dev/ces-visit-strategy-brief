"""Resume a bounded read of public HTTPS sites from CES directory registrations."""
import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
import html
import http.client
import ipaddress
import json
from pathlib import Path
import re
import socket
import time
from urllib.parse import unquote, urljoin, urlsplit
from urllib.robotparser import RobotFileParser
from zoneinfo import ZoneInfo
from bs4 import BeautifulSoup

FOLDER = Path('outputs/CES2027-기업전수탐색-20261215')
OUT = FOLDER / '공식도메인-조회.jsonl'
BOT = 'BNP-CES-Research'
HOST = re.compile(r'(?i)(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}\Z')
PATH = re.compile(r'/(?:[A-Za-z0-9_.~-]+/)*[A-Za-z0-9_.~-]*\Z')
SENSITIVE = re.compile(r'(?i)bearer\s|(?:token|access.key|api.key|secret|authorization|signature)\s*[=:]|eyJ[A-Za-z0-9_-]{12,}\.|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}')
SIGNALS = {
    'CES2027':r'\bCES[\s®™-]*2027\b',
    'exhibition_demo':r'\b(?:live demo|demonstration|showcase|exhibiting|booth)\b',
    'meeting_request':r'\b(?:book|schedule|request|arrange|register for)\b.{0,35}\b(?:meeting|demo|appointment)\b',
    'partner_recruitment':r'\b(?:become|seeking|looking for|apply as|recruiting)\b.{0,50}\b(?:partner|reseller|distributor|vendor|supplier)s?\b',
    'procurement':r'\b(?:procurement|supplier portal|supplier registration|purchase order|surplus inventory|RFQ)\b',
    'distribution':r'\b(?:authorized distributor|distributors?|resellers?|wholesale(?:r)?|distribution partner)\b',
    'integration':r'\b(?:co.development|joint development|strategic partnership|licensing|SDK|OEM|ODM)\b',
    'korea':r'\b(?:South Korea|Republic of Korea|Korean|Korea|Seoul)\b|한국|서울',
}
LINK_TYPES = {
    'event':re.compile(r'(?:\bces\b|/ces[-_/]|ces2027|ces-2027|exhibition|trade.?show)',re.I),
    'transaction':re.compile(r'(?:partners?|suppliers?|vendor|procurement|distributors?|resellers?|licens)',re.I),
    'product':re.compile(r'(?:products?|solutions?|applications?|services?|technolog)',re.I),
}
SIGNALS = {key: re.compile(value,re.I) for key,value in SIGNALS.items()}


def timestamp():
    return datetime.now(ZoneInfo('Asia/Seoul')).isoformat(timespec='seconds')


def public_address(host):
    result = socket.getaddrinfo(host,443,socket.AF_INET,socket.SOCK_STREAM)
    addresses = [r[4][0] for r in result]
    ips = [ipaddress.ip_address(a) for a in addresses]
    if not ips or any(not ip.is_global or ip.is_multicast or ip.is_reserved for ip in ips):
        raise ValueError('non_public_address')
    return addresses[0]


def fetch(host, path):
    address = public_address(host)
    conn = http.client.HTTPSConnection(host, timeout=5)
    # Pin the public address for this connection and retain TLS validation for the hostname.
    conn._create_connection = lambda _addr, timeout, source: socket.create_connection((address,443),timeout,source)
    try:
        conn.request('GET', path, headers={'User-Agent': BOT, 'Accept':'text/html,text/plain,*/*;q=0.1','Accept-Encoding':'identity'})
        result = conn.getresponse()
        body = result.read(600_001) if result.status==200 else b''
        return result.status, result.getheader('Content-Type',''), result.getheader('Location',''), body
    finally:
        conn.close()


def safe_path(path):
    return bool(PATH.fullmatch(path) and len(path)<=240 and not SENSITIVE.search(path)
                and not any(part in ('.','..') for part in path.split('/')))


def target(url, aliases):
    try:
        p = urlsplit(url)
        if (p.scheme=='https' and p.hostname in aliases and p.netloc==p.hostname
            and not p.query and not p.fragment and safe_path(p.path or '/')):
            return p.hostname, p.path or '/'
    except ValueError:
        pass
    return None


def robots(host, aliases):
    status, typ, location, body = fetch(host,'/robots.txt')
    if status in (301,302,303,307,308):
        next_url = target(urljoin('https://'+host+'/robots.txt',location),aliases)
        if next_url and next_url[1]=='/robots.txt' and next_url[0]!=host:
            status, typ, _, body = fetch(*next_url)
    if status == 404 or status == 410:
        return None,1.0,'robots_absent'
    if status != 200 or 'html' in typ.lower() or len(body)>600_000 or b'<html' in body[:400].lower():
        raise RuntimeError('robots_http_'+str(status))
    robot = RobotFileParser()
    robot.parse(body.decode('utf-8','replace').splitlines())
    delay = max(float(robot.crawl_delay(BOT) or 0),1.0)
    if delay > 6 or robot.request_rate(BOT):
        raise RuntimeError('robots_rate_deferred')
    return robot,delay,'robots_checked'


def clean_label(s):
    s = ' '.join(s.split())
    def sensitive(value):
        return SENSITIVE.search(value) or re.search(r'https?://|@|\b\d{8,}\b',value,re.I)
    decoded = html.unescape(unquote(s))
    candidates = (s, decoded, html.unescape(unquote(decoded)))
    return s[:130].strip() if s and not any(sensitive(value) for value in candidates) else ''


def page_summary(body, host, path, aliases):
    soup = BeautifulSoup(body, 'html.parser')
    title = clean_label(soup.title.get_text(' ',strip=True)) if soup.title else ''
    headings = list(dict.fromkeys(clean_label(h.get_text(' ',strip=True)) for h in soup.select('h1,h2')[:16]))
    anchors = [(a['href'],clean_label(a.get_text(' ',strip=True))) for a in soup.find_all('a',href=True)[:300]]
    for node in soup.select('script,style,noscript,nav,footer'):
        node.decompose()
    page = soup.find('main') or soup.body or soup
    texts = [n.get_text(' ',strip=True)[:500] for n in page.select('h1,h2,h3,p,li')[:180]]
    signals = [k for k,r in SIGNALS.items() if any(r.search(t) for t in texts)]
    candidate = {}
    for raw_href, label in anchors:
        href = target(urljoin('https://'+host+path,raw_href),aliases)
        if not href or href[1]==path: continue
        combined = href[1]+' '+label
        if re.search(r'(?i)login|checkout|account|subscribe|cart|register|shop',combined):continue
        for kind, pattern in LINK_TYPES.items():
            if pattern.search(combined) and kind not in candidate:
                candidate[kind] = href
    return {'url':'https://'+host+path,'title':title,'headings':[h for h in headings if h][:8],
            'signals':signals,'locator':'제목·본문 표제·문단의 공개 문구 대조'},candidate


def normalized(name):
    name = re.sub(r'(?i)\b(?:co|inc|ltd|llc|corporation|corp|gmbh|limited|bv|group)\b','',name)
    return ''.join(ch for ch in name.casefold() if ch.isalnum())


def inspect(item):
    domain,rows = item
    rec = {'domain':domain,'ids':[r['exhibitor_id'] for r in rows],'checked_at':timestamp(),'method_version':2,'pages':[],'policy':{}}
    aliases = {domain,'www.'+domain} if not domain.startswith('www.') else {domain,domain.removeprefix('www.')}
    policy = {}
    try:
        host,path=domain,'/'
        for step in range(3):
            if host not in policy:policy[host]=robots(host, aliases)
            rule,delay,tag=policy[host]
            rec['policy'][host]=tag
            if rule and not rule.can_fetch(BOT,'https://'+host+path):
                rec['status']='robots_blocked'
                return rec
            time.sleep(delay)
            code, mime, location, body = fetch(host,path)
            if code in (301,302,303,307,308):
                nxt = target(urljoin('https://'+host+path,location),aliases)
                if not nxt or nxt==(host,path):
                    rec['status']='redirect_deferred'
                    return rec
                host,path=nxt
                continue
            if code!=200:
                rec['status']='home_http_'+str(code)
                return rec
            if 'html' not in mime.lower() or not body:
                rec['status']='non_html'
                return rec
            page, links=page_summary(body,host,path,aliases)
            rec['pages'].append(page)
            rec['status']='public_home'
            labels=normalized(' '.join([page['title'],*page['headings']]))
            rec['identity_candidates']=[r['exhibitor_id'] for r in rows
                if len(normalized(r['official_name']))>=5 and normalized(r['official_name']) in labels]
            priorities=['event','transaction','product']
            # Up to two pre-existing public links, selected from this homepage only.
            dedup=set()
            for key in priorities:
                link=links.get(key)
                if not link or link in dedup or link[0]!=host:continue
                dedup.add(link)
                child=link[1]
                if rule and not rule.can_fetch(BOT,'https://'+host+child):continue
                time.sleep(delay)
                try:
                    sc,mt,_,content=fetch(host,child)
                except Exception as e:
                    rec.setdefault('subpage_failures',{})[key]=type(e).__name__
                    continue
                if sc==200 and 'html' in mt.lower() and content:
                    data,_=page_summary(content,host,child,aliases)
                    rec['pages'].append({'section':key,**data})
                else:
                    rec.setdefault('subpage_failures',{})[key]='http_'+str(sc)
                if sc in (401,403,429) or len(dedup)==2:break
            return rec
        rec['status']='redirect_budget'
    except RuntimeError as e:
        message = str(e)
        rec['status']=message if re.fullmatch(r'robots_(?:http_[1-5][0-9]{2}|rate_deferred)',message) else 'access_failure_RuntimeError'
    except Exception as e:
        rec['status']='access_failure_'+type(e).__name__
    return rec


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--limit',type=int,default=5000)
    parser.add_argument('--workers',type=int,choices=range(1,25),default=20)
    args=parser.parse_args()
    grouped=defaultdict(list)
    for line in (FOLDER/'등록별-진행표.jsonl').read_text().splitlines():
        r=json.loads(line)
        if r['record_kind']=='기업·기관 등록' and HOST.fullmatch(r['official_domain'] or ''):
            grouped[r['official_domain']].append(r)
    completed={json.loads(s)['domain'] for s in OUT.read_text().splitlines() if s} if OUT.exists() else set()
    importance={'조달·매입':5,'파트너 모집':4,'유통':3,'행사 상담':3,'CES 2027 표기':2,'기술 협력·사용권':1}
    def sort_key(item):
        host,rows=item
        return -max(sum(importance.get(tag,0) for tag in r['screened_signals']) for r in rows),host
    queued=sorted(((h,r) for h,r in grouped.items() if h not in completed),key=sort_key)[:args.limit]
    print('scheduled',len(queued),'already',len(completed),flush=True)
    counts=Counter()
    with OUT.open('a') as out, ThreadPoolExecutor(max_workers=args.workers) as executor:
        futures=[executor.submit(inspect,row) for row in queued]
        for i,future in enumerate(as_completed(futures),1):
            row=future.result()
            counts[row['status']]+=1
            out.write(json.dumps(row,ensure_ascii=False,separators=(',',':'))+'\n')
            out.flush()
            if i%100==0:print('processed',i,'html',counts['public_home'],flush=True)
    print('finished',sum(counts.values()),'html',counts['public_home'],flush=True)


if __name__=='__main__':
    assert target('https://demo.example/products',{'demo.example'})==('demo.example','/products')
    assert not target('https://demo.example/p?token=fake',{'demo.example'})
    assert not target('https://demo.example@127.0.0.1/p',{'demo.example'})
    assert not clean_label('Bearer fake-secret') and not clean_label('x@demo.example')
    assert not clean_label('token%3Dsample') and not clean_label('Authorization&#61;sample')
    assert not target('https://demo.example/a/../products',{'demo.example'})
    assert not clean_label('token%253Dsample')
    test_robots = RobotFileParser()
    test_robots.parse(['User-agent: *','Disallow: /private*','Allow: /private-public'])
    assert not test_robots.can_fetch(BOT,'https://demo.example/private-page')
    assert test_robots.can_fetch(BOT,'https://demo.example/private-public')
    main()
