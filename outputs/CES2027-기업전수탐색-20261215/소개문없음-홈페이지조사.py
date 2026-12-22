"""Collect bounded product clues from previously reachable official website paths."""
from argparse import ArgumentParser
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from urllib.parse import urlsplit
import fcntl
import json
import re
import runpy
import subprocess
import time

from bs4 import BeautifulSoup

FOLDER = Path(__file__).resolve().parent
ACCESS = runpy.run_path(str(FOLDER/'공식도메인-접근보완.py'))
BASE = ACCESS['BASE']
OUT = FOLDER/'소개문없음-홈페이지대조.jsonl'
BASIS = '9827021'
COMPANY_LEDGER = 'outputs/CES2027-갱신-20261214/기업근거.json'
SCANS = ('공식도메인-조회.jsonl','공식도메인-연결보완.jsonl',
         '공식도메인-접근보완.jsonl','공식도메인-www추가.jsonl')
BLOCK = re.compile(r'^robots_blocked$|(?:^|_)(?:401|403|429|451|444)$')
PRODUCT_CUES = re.compile(
    r'(?i)battery|battery cell|solar|robot|camera|lidar|radar|sensor|semiconductor|chip|'
    r'charger|power supply|smart home|remote monitoring|wireless|bluetooth|audio|speaker|headphone|'
    r'headset|hearing|wearable|wheelchair|assistive|therapeutic|medical|diagnos|industrial ct|'
    r'spectrometer|spectral|optics|telemetry|telematics|predictive|fleet|cold chain|'
    r'food|ferment|kitchen|catering|detection|inspection|testing|supply chain|logistics|'
    r'배터리|충전기|로봇|휴머노이드|카메라|라이다|센서|반도체|태양광|무선|식품|보행|의료기기|'
    r'로봇|음성|검사|통신|웨어러블|분광|차량|모니터링|充電器|センサー|ロボット|半導体|机器人|无线|'
    r'光学|智能家居|头戴|传感器|医疗设备'
)
DESCRIPTION_VERB = re.compile(r'(?i)manufactur|develop|provide|design|offer|specializ|platform|solution|제조|개발|제공|설계|製造|開発|研发|提供')
PERSONAL_OR_CONTACT = re.compile(
    r'(?i)사업자\s*등록|통신판매업|대표\s*[:：]|개인정보\s*담당|법인등록번호|'
    r'[0-9]{3}-[0-9]{2}-[0-9]{5}|(?:\+[0-9]{1,3}\s?)?[0-9]{2,4}[- ][0-9]{3,4}[- ][0-9]{4}|'
    r'(?:CEO|Founder|Director|President)\s*[:：]|(?:Email|Phone|Fax|Contact)\s*[:：]'
)
BOILERPLATE = re.compile(r'(?i)^(?:home|home page|welcome|coming soon|redirecting|loading|learn more|contact|menu|skip to|copyright|about us)[ .…]*$')


def read_lines(name):
    with (FOLDER/name).open() as data:
        return list(map(json.loads,data))


def target_registrations():
    data = json.loads(subprocess.check_output(['git','show',BASIS+':'+COMPANY_LEDGER],cwd=FOLDER.parent.parent))
    reviewed = {r['exhibitor_id'] for r in data['companies']}
    targets = {r['exhibitor_id']:r for r in read_lines('등록별-진행표.jsonl')
               if r['record_kind']=='기업·기관 등록' and not r['description_sha256']
               and r['exhibitor_id'] not in reviewed}
    assert len(targets)==978
    return targets


def known_pages():
    by_domain = defaultdict(list)
    blocked = defaultdict(set)
    held = {r['domain'] for r in json.loads((FOLDER/'홈페이지-내용보류.json').read_text())['rows']}
    held.update(json.loads((FOLDER/'공식도메인-접근보완-검수.json').read_text())['quality_holds'])
    for filename in SCANS:
        for row in read_lines(filename):
            domain = row['domain']
            if BLOCK.search(row.get('status','')):
                blocked[domain].add(domain)
            for attempt in row.get('attempts',[]):
                if BLOCK.search(attempt.get('status','')):
                    blocked[domain].add(attempt['host'])
            if domain not in held:
                for page in row.get('pages',[row['page']] if 'page' in row else []):
                    by_domain[domain].append(page)
    return by_domain,blocked,held


def clean_text(raw):
    # Save only short public label or description fragments, never the response or URL parameters.
    cleaned = BASE['clean_label'](' '.join(raw.split()))
    if not cleaned or BOILERPLATE.fullmatch(cleaned) or PERSONAL_OR_CONTACT.search(raw):
        return ''
    words = cleaned.split()
    return ' '.join(words[:18]).rstrip(' ,;:–-')


def extract(body, url):
    document = BeautifulSoup(body,'html.parser')
    title = clean_text(document.title.get_text(' ',strip=True)) if document.title else ''
    brand = document.select_one('meta[property="og:site_name"]')
    brand = clean_text(brand.get('content','')) if brand else ''
    candidates = []
    for tag in document.select('meta[name="description"],meta[property="og:description"]'):
        value = clean_text(tag.get('content',''))
        if value:
            candidates.append(('공개 페이지 설명',value))
    for node in document.select('script,style,nav,footer,noscript'):
        node.decompose()
    area = document.find('main') or document.body or document
    section = title or '페이지 본문'
    labels = []
    for node in area.select('h1,h2,h3,p')[:160]:
        value = clean_text(node.get_text(' ',strip=True))
        if not value:
            continue
        if node.name.startswith('h'):
            section = value
            if len(labels)<8:
                labels.append(value)
        if PRODUCT_CUES.search(value):
            candidates.append((section,value))
    distinct = list(dict.fromkeys(candidates))
    def priority(item):
        _,value = item
        return (bool(PRODUCT_CUES.search(value)),bool(DESCRIPTION_VERB.search(value)),
                min(3,len(PRODUCT_CUES.findall(value))),len(value))
    top = max(distinct,key=priority,default=None)
    proof = {'url':url,'title':title,'site_name':brand,'headings':labels[:4]}
    if top and PRODUCT_CUES.search(top[1]):
        proof.update(section=top[0],product_excerpt=top[1])
    return proof


def preferred(records,blocked):
    pages = sorted(records,key=lambda p:p.get('section')!='product')
    picked = []
    for page in pages:
        p = urlsplit(page['url'])
        route = BASE['target'](page['url'],{p.hostname})
        if not route or route[0] in blocked:
            continue
        if route not in picked:
            picked.append(route)
    return picked[:2]


def observe(domain, ids, routes, denied):
    result = {'domain':domain,'exhibitor_ids':ids,'checked_at':BASE['timestamp'](),
              'attempts':[],'pages':[],'status':'공개 본문 미확보'}
    rules={}
    delay=1
    last=0
    def fetch(host,path):
        nonlocal last
        time.sleep(max(0,last+delay-time.monotonic()))
        last=time.monotonic()
        try:
            response=BASE['fetch'](host,path)
            result['attempts'].append({'host':host,'path':path,'status':'http_'+str(response[0])})
            return response
        except Exception as error:
            result['attempts'].append({'host':host,'path':path,'status':type(error).__name__})
            return None

    allowed={domain,'www.'+domain,domain.removeprefix('www.')}
    queue=list(routes)
    for host,path in queue:
        if host in denied:
            continue
        if host not in rules:
            route=(host,'/robots.txt')
            visited=set()
            for _ in range(4):
                if route in visited or route[0] in denied:
                    break
                visited.add(route)
                data=fetch(*route)
                if data is None:
                    break
                code,mime,location,body=data
                if BLOCK.search('http_'+str(code)):
                    result['status']='접근 제한'
                    return result
                if code not in ACCESS['REDIRECT']:
                    rule,wait,_=ACCESS['parse_policy'](code,mime,body)
                    if wait is not None:
                        rules[host]=rule
                        delay=max(delay,wait)
                    break
                target=ACCESS['redirect_url'](*route,location,allowed)
                if not target or not target[1].lower().endswith('/robots.txt'):
                    break
                route=target
            if host not in rules:
                continue
        rule=rules[host]
        url='https://'+host+path
        if rule and not rule.can_fetch(BASE['BOT'],url):
            result['status']='접근 제한'
            return result
        data=fetch(host,path)
        if data is None:
            continue
        code,mime,_,body=data
        if BLOCK.search('http_'+str(code)):
            result['status']='접근 제한'
            return result
        if code!=200 or 'html' not in mime.lower() or not body:
            continue
        try:
            proof=extract(body,url)
        except Exception:
            continue
        result['pages'].append(proof)
        result['status']='공개 본문 확인'
        if len(queue)==1:
            _,links=BASE['page_summary'](body,host,path,allowed)
            child=links.get('product')
            if child and child[0]==host and child not in queue and (not rule or rule.can_fetch(BASE['BOT'],'https://'+host+child[1])):
                queue.append(child)
    return result


def main():
    parser=ArgumentParser()
    parser.add_argument('--workers',type=int,choices=range(1,25),default=24)
    parser.add_argument('--limit',type=int,default=978)
    args=parser.parse_args()
    targets=target_registrations()
    websites,blocked,held=known_pages()
    grouped=defaultdict(list)
    for eid,row in targets.items():
        if row['official_domain']:
            grouped[row['official_domain']].append(eid)
    eligible=[]
    for domain,ids in grouped.items():
        if domain.endswith(('ces.tech','mapyourshow.com')) or domain in held:
            continue
        routes=preferred(websites[domain],blocked[domain])
        if routes:
            eligible.append((domain,ids,routes,blocked[domain]))
    with OUT.open('a') as file:
        fcntl.flock(file,fcntl.LOCK_EX|fcntl.LOCK_NB)
        done={r['domain'] for r in read_lines(OUT.name)}
        pending=[r for r in eligible if r[0] not in done][:args.limit]
        print('eligible',len(eligible),'completed',len(done),'queued',len(pending),flush=True)
        totals=Counter()
        with ThreadPoolExecutor(args.workers) as pool:
            futures=[pool.submit(observe,*args) for args in pending]
            for n,future in enumerate(as_completed(futures),1):
                result=future.result()
                totals[result['status']]+=1
                file.write(json.dumps(result,ensure_ascii=False,separators=(',',':'))+'\n')
                file.flush()
                if n%100==0:
                    print('completed',n,dict(totals),flush=True)
        print('finished',dict(totals),flush=True)


if __name__=='__main__':
    assert clean_text('Bearer test-value')==''
    assert clean_text('API key%3Dtest-value')==''
    assert clean_text('example@example.org')==''
    assert not clean_text('Coming soon')
    assert not clean_text('대표 : 홍길동') and not clean_text('010-1234-5678')
    main()
