import json,re,html,time,os,sys,urllib.request,urllib.error,threading
from urllib.parse import urlsplit,unquote
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor,as_completed
from datetime import datetime
from bs4 import BeautifulSoup
from zoneinfo import ZoneInfo
folder=Path('outputs/CES2027-프로필-전수-20261215')
out=folder/'프로필-수집.json'
data=json.loads(out.read_text())
secret=re.compile(r'(?i)bearer\s|(?:token|signature|access.key|api.key|secret|authorization)\s*[=:]|eyJ[A-Za-z0-9_-]{12,}\.|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}')
def safe(s):return not secret.search(s) and not secret.search(html.unescape(unquote(s)))
assert safe('firm X') and not safe('token%3Dx') and not safe('Authorization&#61;xx')
halt=threading.Event()
def get(item):
 if halt.is_set():return None
 time.sleep(1)
 url=item['profile_url']
 try:
  with urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':'Mozilla/5.0 (CES public profile research)','Accept':'text/html'}),timeout=20) as res:
   if res.status!=200:return ('http_'+str(res.status),None,None)
   body=res.read(2000000)
  page=BeautifulSoup(body,'html.parser')
  title=page.select_one('h1')
  name=' '.join(title.stripped_strings) if title else ''
  desc=page.select_one('meta[property="og:description"]')
  desc=(desc.get('content') or '').strip() if desc else ''
  scripts=' '.join(t.get_text() for t in page.select('script'))
  domain=re.search(r"""\bwebsiteValue\s*:\s*['"]([^'"<>\s]+)""",scripts,re.I)
  value=domain.group(1).replace('\\/','/') if domain else ''
  host=(urlsplit(value if '://' in value else 'https://'+value).hostname or '').lower().removeprefix('www.') if value else None
  if host and not re.fullmatch(r'(?i)(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}',host): host=None
  if not safe(name) or not safe(desc) or (host and not safe(host)):return ('filtered',None,None)
  if name!=item['official_name']:return ('name_mismatch',None,None)
  return ('ok' if desc else 'empty',desc or None,host)
 except urllib.error.HTTPError as e:
  if e.code in (401,403,429):halt.set()
  return ('http_'+str(e.code),None,None)
 except Exception as e:return (type(e).__name__,None,None)
def save():
 temp=out.with_suffix('.tmp')
 temp.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')
 os.replace(temp,out)
todo=[r for r in data['rows'] if r['description'] is None and r.get('attempt_status') not in ('ok','empty')]
print('START',len(todo),flush=True)

completed=0
try:
 with ThreadPoolExecutor(max_workers=6) as ex:
  jobs={ex.submit(get,row):row for row in todo}
  for future in as_completed(jobs):
   result=future.result()
   if result is None:continue
   status,desc,host=result
   row=jobs[future]
   row['attempt_status']=status
   row['attempt_checked']=datetime.now(ZoneInfo('Asia/Seoul')).isoformat(timespec='seconds')
   if status in ('ok','empty'):
    row['description']=desc
    row['description_status']='신규 확인' if desc else '소개문 없음 확인'
    row['source_checked']=row['attempt_checked']
    if host:row['official_domain']=host
   completed+=1
   if completed%24==0:
    save()
    print('PROGRESS',completed,sum(x.get('attempt_status')=='ok' for x in data['rows']),int(halt.is_set()),flush=True)
finally:
 save()
print('END',sum(x.get('attempt_status')=='ok' for x in data['rows']),int(halt.is_set()),flush=True)
