import type {Activity, DateId} from '../../engine/types.js';
import type {ResolveMovement} from '../../engine/movement.js';
import {surveyBooths, surveyEdges, surveyChecked} from './movementFacts.js';
import {exhibitHours,shuttle as shuttleSchedule} from './visitFacts.js';
import {buildingZone, shuttleCampus, shuttleLeg} from './visits.js';

// Either list may be empty when the directory is refreshed before the map evidence.
export interface SurveyBooth {
  id: string;
  name: string;
  number: string;
  site: string;
  zone: string;
  map: string;
  source: string;
}
export interface SurveyEdge {
  from: string;
  to: string;
  date: string | null;
  steps: {mode: string; text: string; note: string; sources: string[]}[];
  minutes: number | null;
  durationSource: string | null;
  checked: string;
}

export const routeBooths: Activity[] = surveyBooths.map((b) => ({
  id:b.id,type:'booth',facts:{
    title:b.name+' · 부스 '+b.number, descriptionKo:'공식 도면에 배정된 전시 부스입니다.', companyIds:[],
    timing:{kind:'flexible',dates:exhibitHours.map((w) => w.date as DateId),hours:exhibitHours},
    venue:{zone:buildingZone(b.zone), building:b.site,booth:b.number,disclosed:true},access:{kind:'standard'},
    sources:[{label:'전시사 등록',url:b.source},{label:'부스 도면',url:b.map},{label:'전시장 운영시간',url:exhibitHours[0]!.source}],
    verifiedAt:surveyChecked,
  }, planner:{topics:[],roles:[],outcomes:[],question:{default:'현장에서 확인할 제품과 후속 상담 절차는 무엇입니까?'}},
}));
// Compare the entire published address, then require a specific room or stage.
// A campus, level, hall or lobby alone does not identify a physical stop.
export function specificVenue(address: string): boolean {
  const parts = address.split(',').map(part => part.trim());
  const name = parts.at(-1)!;
  if (parts.length < 2 || !parts.every(Boolean) || /^(?:Level|Hall|Building|Floor|Zone|Lot|Lobby)\b/i.test(name))
    return false;
  return /\b(?:Stage|Ballroom|Theat(?:er|re)|Studio)$/i.test(name) ||
    /^[A-Za-z][A-Za-z ]*\d+(?:[A-Z]|[–-]\d+)?$/.test(name) ||
    /^[A-Za-z]+(?: [A-Za-z]+)* [A-Z]{1,4}$/.test(name);
}

export const cesMovement: ResolveMovement = (from,to,date,depart,start) => {
  const key = (a:Activity) => a.facts.program?.id ?? a.id;
  const edge = surveyEdges.find((e) => e.from === key(from) && e.to === key(to) && (!e.date || e.date === date));
  const room=from.facts.program?.publishedVenue;
  // A shared hall alone does not establish an identical room.
  if(!edge && room && from.facts.venue.disclosed && to.facts.venue.disclosed &&
     room===to.facts.program?.publishedVenue && specificVenue(room)){
    const sources=[from,to].map(a=>a.facts.sources[0]).filter(s=>!!s);
    if(sources.length===2)return {minutes:0,durationSource:sources[0],steps:[{text:'두 회차의 공식 발표실이 같습니다. 좌석은 회차별로 확인하십시오.',sources}]};
  }
  const shuttle = shuttleLeg(from,to,date,depart,start);
  const shuttleDetails = shuttle
    ? {text:shuttle.text, sources:[{label:'공식 셔틀 운행표',url:shuttle.url}]}
    : {text:'해당 일정 간격은 공식 셔틀 정규 운행시간 밖이거나 운행 시간과 겹치는 구간이 배차 간격보다 짧습니다. 대체 이동편을 확인하십시오.',
       sources:[{label:'공식 셔틀 운행표',url:shuttleSchedule.source}]};
  const steps = (edge?.steps ?? []).map((s) => {
    if (s.mode === '셔틀') return shuttleDetails;
    return {text:[s.text,s.note].filter(Boolean).join('. '),
      sources:s.sources.map((url,i) => ({label:i ? '상세 도면' : '구간 근거',url}))};
  });
  // 조사 구간이 없어도 두 캠퍼스 사이 이동이면 셔틀 운행 여부를 알린다(막차 이후에는 대체 이동편 확인이 필요하다).
  const crossCampus = !!shuttleCampus(from) && !!shuttleCampus(to) && shuttleCampus(from) !== shuttleCampus(to);
  if (!edge && (shuttle || crossCampus)) steps.push(shuttleDetails);
  return {minutes:edge?.minutes ?? null,steps,
    durationSource:edge?.durationSource ? {label:'전체 이동시간 근거',url:edge.durationSource} : undefined};
};
