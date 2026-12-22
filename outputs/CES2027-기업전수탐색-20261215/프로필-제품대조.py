"""Read the archived CES profiles. Classify leads, never infer sales, access or participation."""
from pathlib import Path
import json,re,hashlib,collections,sys,unicodedata
base=Path(__file__).resolve().parent
def load(p):return json.loads((base/p).read_text())
def records(p):return list(map(json.loads,(base/p).read_text().splitlines()))
def clean(s):return ' '.join(unicodedata.normalize('NFKC',s or '').replace('‑','-').split())
# Each entry names a product in a statement. The keys are browsing subjects, not sales roles.
terms = """
audio|헤드폰|headphones?
audio|이어폰|earphones?|earbuds?|in-ear monitors?
audio|스피커|(?:bluetooth |wireless |portable |outdoor |smart |loud)?speakers?(?!s? bureau)
audio|오디오 기기|audio (?:products|equipment|systems|devices|accessories|solutions)
audio|오디오 기술|audio (?:technolog(?:y|ies)|processing|software|platforms?|codecs?|algorithms?)
audio|음성 인식|speech recognition|voice recognition
audio|음성 기술|voice (?:ai|technolog(?:y|ies)|processing|assistants?|interfaces?)|speech (?:ai|synthesis|processing)
audio|마이크|microphones?
audio|사운드바|soundbars?
battery|리튬 배터리|li(?:thium)?[- ]?(?:ion|polymer)? batter(?:y|ies)|lifepo4 batter(?:y|ies)
battery|배터리 팩|battery packs?
battery|배터리|batteries|battery cells?|battery systems?
battery-data|배터리 관리 시스템|battery management systems?
charging|무선 충전|wireless charg(?:ing|ers?)
charging|전기차 충전|(?:ev|electric vehicle) charg(?:ing|ers?)
charging|충전기|chargers?
charging|보조배터리|power ?banks?
power|전원 공급 장치|power suppl(?:y|ies)
power|전력 변환|power (?:converters?|conversion|inverters?)
solar|태양광 패널|solar (?:panels?|modules?)
solar|태양광 기술|solar (?:energy|power|cells?|solutions?|technolog(?:y|ies))|photovoltaic (?:modules?|systems?|cells?)
physical-ai|휴머노이드 로봇|humanoid robots?|humanoid robotics
physical-ai|자율 이동 로봇|autonomous mobile robots?
physical-ai|협동 로봇|collaborative robots?|cobots?
physical-ai|로봇 팔|robot(?:ic)? arms?
physical-ai|로봇 기술|robotics|robotic (?:systems?|solutions?|platforms?|technology|automation)|robots?
wearable|스마트 안경|smart ?glasses|AR glasses|AI glasses
wearable|스마트워치|smart ?watches|smart ?watch
wearable|스마트 링|smart rings?
wearable|착용형 기기|wearables|wearable (?:devices?|tech(?:nology)?|sensors?|electronics|solutions?|products?|systems?)
smart-home|스마트홈|smart[- ]home(?!s? (?:market|industry))|home automation
smart-home|스마트 도어록|smart (?:door )?locks?
smart-home|스마트 조명|smart lighting
connectivity|무선 연결 기술|wireless (?:communication[s]?|technolog(?:y|ies)|solutions?|connectivity|networks?|modules?|systems?)
connectivity|통신 모듈|(?:Wi-?Fi|5G|Bluetooth|wireless|cellular|IoT) modules?
connectivity|와이파이 기술|Wi-?Fi (?:7|6E?|HaLow|routers?|solutions?)
iot|사물인터넷 기기|IoT (?:devices?|hardware|sensors?|gateways?|modules?|products?)
iot|사물인터넷 기술|\biot\b|internet of things
edge-ai|엣지 AI|edge[- ]AI|AI at the edge|AI on the edge
edge-ai|온디바이스 AI|on-device AI
computing|반도체|semiconductors?|integrated circuits?|fabless|chipsets?
computing|AI 반도체|ai (?:chips?|processors?|accelerators?)
computing|반도체 칩 설계|chip design|IC design
quantum|양자 기술|quantum (?:computing|processors?|technolog(?:y|ies)|sensors?|sensing|communications?|networks?|cryptography)
photonic-computing|광자 컴퓨팅|photonic computing|optical computing
phone-accessory|휴대전화 케이스|(?:phone|smartphone|iphone|mobile phone) cases?
phone-accessory|휴대전화 액세서리|(?:mobile phone|cell phone|phone|smartphone|mobile|iphone) accessories
health|의료기기|medical devices?|medical equipment
health|의료 기술|medical (?:solutions?|technolog(?:y|ies))|medtech
health|디지털 헬스케어|digital health(?:care)?|healthtech|health tech
health|헬스케어|healthcare (?:devices?|solutions?|platforms?|services?|systems?|products?|technology)
health|건강 모니터링|health monitoring|patient monitoring
health|수면 기술|sleep (?:technology|tech|monitoring|tracking|analysis)
health|혈압 측정|blood pressure (?:monitor(?:s|ing)?|measurement)
accessibility|보청기|hearing aids?
accessibility|휠체어|wheelchairs?
accessibility|보조공학 기술|assistive (?:technolog(?:y|ies)|devices?)
accessibility|시각장애인 지원|for (?:the )?(?:blind|visually impaired)
accessibility|청각장애인 지원|for (?:the )?(?:deaf|hard of hearing)
vehicle-software|차량 소프트웨어|automotive software|vehicle software|in-vehicle software|software-defined vehicles?
vehicle-software|차량 데이터|vehicle data|automotive data
vehicle-sensor|차량용 센서|automotive (?:sensors?|radar|lidar|cameras?)|vehicle sensors?|in-cabin sensing
electrification|전기차|electric (?:vehicles?|cars?|motorcycles?)|electric mobility
electrification|전동화 기술|electrification|electric powertrains?
fleet|차량 관제|fleet management|fleet tracking|telematics
optics|광학 모듈|optical modules?|optical components?
optics|분광 센서|spectral sensors?|spectral imaging|spectrometers?
monitoring|설비 상태 감시|condition monitoring|equipment monitoring|predictive maintenance
fire-monitoring|화재 감지|fire detection|smoke detectors?|fire alarms?
cold-chain|저온 유통|cold chain
kitchen|주방 가전|kitchen appliances?|kitchen equipment|smart kitchen|cooktops?|ovens?|air fryers?
kitchen|조리 기기|cooking (?:robots?|devices?|appliances?)
food-analysis|식품 분석|food (?:analysis|testing|inspection)|food safety testing
intelligence|소비자 분석|consumer (?:analytics|insights)|customer analytics
content|콘텐츠 제작|content (?:production|creation|distribution|management)
logistics|공급망 관리|supply chain (?:management|services?|solutions?)|logistics (?:services?|solutions?|platform)
risk|위험 평가|risk assessment|compliance (?:management|software|solutions?)
product-testing|제품 시험|product testing|testing and certification
automotive-testing|자동차 시험|automotive testing|vehicle testing
connected-testing|무선 통신 시험|wireless testing
medical-device-testing|의료기기 시험|medical device testing
delivery|식품 배송|food delivery
"""
patterns=[]
for line in terms.strip().splitlines():
 k,label,s=line.split('|',2)
 patterns.append((k,label,re.compile(r'(?<![a-z0-9])(?:'+s+r')(?![a-z0-9])',re.I)))
roles={'제조':r'manufacturer|manufactures?|manufacturing','연구·개발':r'develops?|developing|specializes? in|designs?|builds?', '공급':r'provides?|provider|offers?|supplier','유통':r'distribut(?:or|ion)|resell|wholesale','조달':r'sourcing|procurement|buyback|purchasing','협력':r'partner|co-development','투자':r'fundraising|venture capital|investment'}
event={'연도':r'ces[ ®™-]*2027','시연':r'live demo|demonstrat|showcas','면담':r'meet us|book a|schedule a|meeting','출품':r'exhibit|booth'}
def flags(text,signals):return [k for k,v in signals.items() if re.search(r'\b(?:'+v+')',text,re.I)]
def profiles():
 regs={r['exhibitor_id']:r for r in records('등록별-진행표.jsonl') if r['record_kind']=='기업·기관 등록'}
 data=load('../CES2027-프로필-전수-20261215/프로필-수집.json')['rows']
 profiles={r['exhibitor_id']:r.copy() for r in data}
 for r in records('공개프로필-추가확인.jsonl'):
  if r.get('description'):
   assert profiles[r['id']]['profile_url']==r['url'] and r['directory_name_match']
   profiles[r['id']].update(description=r['description'],source_checked=r['checked_at'])
 baseline=load('../CES2027-갱신-20261214/기업근거.json')['companies']
 known={x['exhibitor_id'] for x in baseline if x.get('added_round')!='profile-sweep-1215'}
 assert len(known)==742 and known<=regs.keys()
 return {k:profiles[k] for k in sorted(regs.keys()-known)},regs
def review():
 data,regs=profiles()
 for k,p in data.items():
  r=regs[k]
  assert p['profile_url']==r['directory_url'] and k==r['directory_url'].split('=')[-1] and r['official_name']==p['official_name']
  s=clean(p['description'])
  if not s:continue
  found={}
  for key,label,pat in patterns:
   m=pat.search(s)
   if m and key not in found:
    found[key]=[label,m.group(),m.start(),m.end()]
  yield dict(exhibitor_id=k,name=r['official_name'],source=p['profile_url'],checked_at=p['source_checked'],section='CES 2027 전시사 소개',categories=r['official_categories'],sha256=hashlib.sha256(s.encode()).hexdigest(),terms=found,role_signals=flags(s,roles),event_signals=flags(s,event))
if __name__=='__main__':
 rows=list(review());print(len(rows),sum(bool(x['terms']) for x in rows),collections.Counter(k for x in rows for k in x['terms']))
