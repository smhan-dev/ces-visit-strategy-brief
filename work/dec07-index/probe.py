from pathlib import Path
import sqlite3,json,collections,datetime
from zoneinfo import ZoneInfo
root=Path(__file__).resolve().parents[2]; out=root/'outputs'; work=Path(__file__).resolve().parent
def read(pattern):return json.loads(next(out.glob(pattern)).read_text())
rs=read('CES2027-방문활동-*/방문활동.json')['activities'];es=read('CES2027-전시사명부-20261207/전시사명부.json')['exhibitors']
c=sqlite3.connect(':memory:');c.executescript("""
PRAGMA foreign_keys=ON;
CREATE TABLE exhibitor(id TEXT PRIMARY KEY, name TEXT);
CREATE TABLE assignment(exhibitor_id TEXT REFERENCES exhibitor, site TEXT, booth TEXT);
CREATE INDEX company_name ON exhibitor(name COLLATE NOCASE);
CREATE INDEX company_locations ON assignment(exhibitor_id);
CREATE TABLE occurrence(id TEXT PRIMARY KEY, title TEXT, day TEXT, start_time TEXT, place TEXT, access TEXT, kind TEXT, standard_extra NUMERIC, premium_extra NUMERIC, premium_filter INTEGER, conditions TEXT);
CREATE INDEX agenda_lookup ON occurrence(day,start_time);
CREATE TABLE activity_topic(activity TEXT REFERENCES occurrence, label TEXT, PRIMARY KEY(activity,label));
CREATE INDEX topic_lookup ON activity_topic(label,activity);
CREATE TABLE alias(label TEXT PRIMARY KEY, official TEXT);
""")
for x in es:
 c.execute('insert into exhibitor values(?,?)',(x['exhibitor_id'],x['official_name']))
 c.executemany('insert into assignment values(?,?,?)',[(x['exhibitor_id'],l['site'],l['booth_or_room']) for l in x['locations']])
for r in rs:
 c.execute('insert into occurrence values('+','.join('?'*11)+')',(r['id'],r['title'],r['date'],r['start'],r['location'],r['access'],r['event_type'],r['standard_extra_usd'],r['premium_extra_usd'],r.get('premium_filter'),json.dumps(r['conditions'],ensure_ascii=False)))
 c.executemany('insert into activity_topic values(?,?)',[(r['id'],t) for t in set(r.get('topics',[]))])
c.execute("insert into alias values ('인공지능','Artificial Intelligence')")
def get(q,*a):return c.execute(q,a).fetchall()
cases={}
cases['같은 기업명 위치 배정 수']=get('select e.id,count(*) from exhibitor e join assignment a on a.exhibitor_id=e.id where e.name=? collate nocase group by e.id','google llc')
cases['동일 제목 다른 회차']=get("select id,place from occurrence where title='CTA Member Appreciation Day at CES 2027'")
cases['Premium 필터의 별도 교육']=get("select title,day,start_time,premium_extra from occurrence where kind='Training' and premium_filter=1")
cases['유료트랙 Standard 단가 미확인 회차']=get("select count(*) from occurrence where access='유료 트랙' and standard_extra is null and premium_extra=0")[0][0]
cases['한영 주제별 독립 조회 비교']={l:get("select count(*) from activity_topic where label=coalesce((select official from alias where label=?),?)",l,l)[0][0] for l in ['인공지능','Artificial Intelligence']}
cases['공식 초청 필수이나 정확한 장소 없는 투자자 리셉션']=get("select day,start_time,place,standard_extra from occurrence where title='CES 2027 Investor Networking Reception' and conditions like '%초청 필요%'")
cases['누락된 부스 위치를 보존한 기업']=get("select count(*) from exhibitor e where not exists (select 1 from assignment a where a.exhibitor_id=e.id)")[0][0]
assert sorted(x[1] for x in cases['같은 기업명 위치 배정 수'])==[8,11]
assert len(cases['동일 제목 다른 회차'])==3 and len(cases['Premium 필터의 별도 교육'])==2 and all(r[-1]==495 for r in cases['Premium 필터의 별도 교육'])
assert cases['유료트랙 Standard 단가 미확인 회차']==107
assert len(set(cases['한영 주제별 독립 조회 비교'].values()))==1 and min(cases['한영 주제별 독립 조회 비교'].values())>0
assert cases['공식 초청 필수이나 정확한 장소 없는 투자자 리셉션']==[('2027-01-07','16:00',None,None)] and cases['누락된 부스 위치를 보존한 기업']==12
(work/'verification.json').write_text(json.dumps(cases,ensure_ascii=False,indent=2))
print('실제 자료 조회 검증 7개 통과',cases['한영 주제별 독립 조회 비교'])
