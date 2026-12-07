import type {Activity, Brief, DateId} from '../../engine/types.js';
import {DATE_SHORT} from '../../data/labels.js';
import {PASS_SOURCES} from '../../data/sources.js';
import {CES_COMPANY_CATALOG, scheduledBoothIds} from './companyCatalog.js';
import {exhibitHours, shuttle, visitFacts} from './visitFacts.js';
import {toHHMM} from '../../engine/time.js';

export interface VisitChoice {
  id: string;
  companyId: string;
  companyName: string;
  label: string;
  note: string;
  sources: {label: string; url: string}[];
  activityId?: string;
}

const choices = new Map<string, VisitChoice[]>();
const stops = new Map<string, Activity>();
const catalog = new Map(CES_COMPANY_CATALOG.registrations.map((c) => [c.id, c]));
for (const record of visitFacts) {
  const company = catalog.get(record.id)!;
  const list: VisitChoice[] = [];
  for (const place of record.places) {
    const location = place.pavilion || (place.shared ? '공동 배정 장소' : place.zone ? '전시 부스' : '배정 장소');
    const label = location + ' ' + place.number;
    const sources = [{label: '기업 등록', url: company.directory}];
    if (place.map) sources.push({label: '행사장 도면', url: place.map});
    if (place.pavilionSource) sources.push({label: '공동관 참가 명단', url: place.pavilionSource});
    const id = ['ces27', record.id, place.floor ?? place.site, place.level ?? '', place.number].join('/');
    const legacy = scheduledBoothIds[record.id];
    const activityId = place.zone ? legacy ?? ['ces27-exhibit', place.floor, place.level ?? '', place.number].join('-') : undefined;
    list.push({id, companyId: record.id, companyName: company.name, label,
      note: place.site + (place.zone ? place.shared ? ' · 공동 배정 위치까지 안내합니다. 기업별 상담 위치와 담당자 참석은 미확인입니다.' : ' · 전시 구역 방문이 가능합니다. 담당자 참석은 미확인입니다.'
        : ' · 개별 입장 조건과 방문 시각은 주최 측 또는 기업에 확인해야 합니다.'),
      sources, activityId});
    if (activityId && place.zone && !legacy && !stops.has(activityId)) {
      const title = place.shared ? label : company.name + ' · ' + label;
      stops.set(activityId, {id: activityId, type: 'booth', facts: {
        title, descriptionKo: place.shared ? '여러 기업이 함께 배정된 장소입니다. 기업별 미팅은 별도 확인이 필요합니다.' : '공식 전시사 명부에 배정된 부스입니다.',
        venue: {zone: place.zone, building: place.site, booth: place.number, disclosed: true},
        companyIds: [], access: {kind:'standard'}, verifiedAt: company.checked,
        timing: {kind: 'flexible', dates: exhibitHours.map((h) => h.date as DateId), hours: exhibitHours},
        sources: [...(place.shared ? sources.filter((s) => s.label !== '기업 등록') : sources),
          {label:'전시장 운영시간',url:exhibitHours[0]!.source}, ...PASS_SOURCES],
      }, planner: {topics: [], roles: [], outcomes: [], question: {default: '현장에서 확인할 수 있는 제품과 후속 상담 절차는 무엇입니까?'}}});
    }
  }
  if (record.demo && !record.demoOccurrences.length && company.participation) list.push({
    id: record.id + '/demo', companyId: record.id, companyName: company.name, label: '현장 시연 확인',
    note: company.participation.text, sources: [{label: company.participation.section, url: company.participation.source}],
  });
  if (record.meetingChannel === '행사 면담 요청' && company.meeting) list.push({
    id: record.id + '/meeting', companyId: record.id, companyName: company.name, label: '미팅 신청 준비',
    note: company.meeting.text + ' 방문 계획에 담은 후 기업에 직접 신청할 수 있습니다.',
    sources: [{label: '기업의 미팅 안내', url: record.meetingUrl ?? company.meeting.source}],
  });
  choices.set(record.id, list);
}

export const companyBooths = [...stops.values()];
export function visitChoices(companyId: string) {
  return choices.get(companyId) ?? [];
}
export function selectedVisits(brief: Brief, eligible: ReadonlySet<string>) {
  const wanted = new Set(brief.companyVisits);
  return [...eligible].flatMap((id) => visitChoices(id).filter((item) => wanted.has(item.id)));
}

export function shuttleLeg(from: Activity, to: Activity, date: string, depart: number, arrive: number) {
  const campus = (a: Activity) => {
    const zone = a.facts.venue.zone ?? '';
    if (/^(lvcc-|LVCC\b)/i.test(zone)) return 'lvcc';
    if (zone === 'Venetian' || /^Venetian Expo\b/.test(zone)) return 'venetian';
    return null;
  };
  const a = campus(from), b = campus(to);
  if (!a || !b || a === b) return null;
  const window = shuttle.windows.find((w) => w.dates.includes(date));
  if (!window || toHHMM(depart) >= window.end || toHHMM(arrive) <= window.start) return null;
  const stops = a === 'lvcc' ? shuttle.stops : [...shuttle.stops].reverse();
  return {text: `${shuttle.number}번 ${shuttle.name}: ${stops.join(' → ')}. ${DATE_SHORT[date]} 운행 ${window.start}–${window.end}, 배차 ${shuttle.headway}분입니다. 승차장까지의 이동·대기·주행·하차 후 이동시간은 미확인입니다.`, url: shuttle.source};
}
