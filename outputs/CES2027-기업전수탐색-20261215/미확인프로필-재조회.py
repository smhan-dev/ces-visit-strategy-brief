import json, re, html, time
from urllib.parse import urlsplit, unquote
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from pathlib import Path
from datetime import datetime
from zoneinfo import ZoneInfo
from bs4 import BeautifulSoup

folder = Path('outputs/CES2027-기업전수탐색-20261215')
source = Path('outputs/CES2027-프로필-전수-20261215/프로필-수집.json')
out = folder / '공개프로필-추가확인.jsonl'
rows = json.loads(source.read_text())['rows']
old = {json.loads(s)['id'] for s in out.read_text().splitlines()} if out.exists() else set()
missing = [r for r in rows if not r['description'] and r['exhibitor_id'] not in old and not r['exhibitor_id'].startswith('MYS_')]
missing.sort(key=lambda r: (r.get('attempt_status') == 'empty', not bool(r['official_domain']), r['exhibitor_id']))
sensitive = re.compile(r'(?i)bearer\s|(?:token|signature|access.key|api.key|secret|authorization)\s*[=:]|eyJ[A-Za-z0-9_-]{12,}\.|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}')
def safe(text):
    return not any(sensitive.search(value) for value in (text, html.unescape(unquote(text))))
assert not any(safe(value) for value in ('token=sample','token%3Dsample','Authorization&#61;sample','x@demo.example'))

for row in missing[:36]:
    eid = row['exhibitor_id']
    url = 'https://exhibitors.ces.tech/8_0/exhibitor/exhibitor-details.cfm?exhid=' + eid
    assert re.fullmatch(r'[A-Za-z0-9_-]+',eid) and row['profile_url'] == url
    rec = {'id': eid, 'url':url, 'checked_at': datetime.now(ZoneInfo('Asia/Seoul')).isoformat(timespec='seconds')}
    stop = False
    try:
        request = Request(url,headers={'User-Agent':'Mozilla/5.0 (CES public profile research)','Accept':'text/html'})
        with urlopen(request,timeout=10) as response:
            final = urlsplit(response.url)
            if (final.scheme, final.hostname, final.path) != ('https','exhibitors.ces.tech','/8_0/exhibitor/exhibitor-details.cfm'):
                raise ValueError('profile redirect')
            doc = BeautifulSoup(response.read(2000000), 'html.parser')
        heading = doc.select_one('h1')
        name = ' '.join(heading.stripped_strings) if heading else ''
        info = doc.select_one('meta[property="og:description"]')
        description = ' '.join((info.get('content') or '').split()) if info else ''
        places = [a for a in doc.select('main article') if 'booth' in ' '.join(a.get('class', [])).lower()]
        rec['booth_section_visible'] = bool(places)
        rec['topics_visible'] = len(doc.select('article.section--products li'))
        if name != row['official_name']:
            rec['status'] = '등록명 불일치'
        elif not safe(description):
            rec['status'] = '출력 필터 보류'
        elif description:
            rec.update(status='소개문 확보', description=description, locator='og:description')
        else:
            rec['status'] = '소개 메타데이터 미발견'
        if name == row['official_name'] and safe(name):
            rec['directory_name_match'] = True
    except HTTPError as e:
        rec['status'] = 'HTTP ' + str(e.code)
        stop = e.code in (401,403,429)
    except Exception as e:
        rec['status'] = '프로필 확인 실패 · ' + type(e).__name__
    with out.open('a') as file:
        file.write(json.dumps(rec,ensure_ascii=False)+'\n')
    if stop:break
    time.sleep(1)
