import type {Activity, Brief, DateId} from '../../engine/types.js';
import {DATE_SHORT, ZONE_LABELS} from '../../data/labels.js';
import {SAMPLE_DATASET} from '../../data/sample.js';
import {PASS_SOURCES} from '../../data/sources.js';
import {CES_COMPANY_CATALOG, scheduledBoothIds} from './companyCatalog.js';
import {exhibitHours, shuttle, visitFacts} from './visitFacts.js';

export interface VisitChoice {
  id: string;
  companyId: string;
  companyName: string;
  label: string;
  note: string;
  sources: {label: string; url: string}[];
  activityId?: string;
  shared?: boolean;
}

/**
 * 같은 건물의 구역 이름을 하나로 맞춘다. 이동 여유(같은 건물 10분·같은 행사장의 다른 건물 30분·다른 행사장 60분)와 건물 이동 횟수는 이 값으로 판정한다.
 * Venetian Expo의 Hall G(1층)와 Halls A–D(2층) 부스, Venetian Expo 회차는 같은 건물이다. 층·홀 표기는 건물 설명에 남는다.
 */
export function buildingZone(zone: string): string {
  if (/^Venetian Expo\b/.test(zone)) return 'Venetian Expo';
  if (/^Mandalay Bay\b/.test(zone)) return 'Mandalay Bay';
  return zone;
}

const choices = new Map<string, VisitChoice[]>();
const stops = new Map<string, Activity>();
const catalog = new Map(CES_COMPANY_CATALOG.registrations.map((c) => [c.id, c]));
for (const record of visitFacts) {
  const company = catalog.get(record.id);
  if (!company) continue;
  const list: VisitChoice[] = [];
  for (const place of record.places) {
    const location = place.pavilion || (place.shared ? '공동 배정 장소' : place.zone ? '전시 부스' : '배정 장소');
    const label = location + ' ' + place.number;
    const sources = [{label: '기업 등록', url: company.directory}];
    if (place.map) sources.push({label: '행사장 도면', url: place.map});
    if (place.pavilionSource) sources.push({label: '공동관 참가 명단', url: place.pavilionSource});
    const id = ['ces27', record.id, place.floor ?? place.site, place.level ?? '', place.number].join('/');
    // The original activity alias belongs to one verified location, not every future booth.
    const alias = scheduledBoothIds[record.id];
    const legacy = alias && SAMPLE_DATASET.activities.some(a => a.id === alias &&
      a.facts.venue.zone === place.zone && a.facts.venue.booth === '#' + place.number) ? alias : undefined;
    const activityId = place.zone ? legacy ?? ['ces27-exhibit', place.floor, place.level ?? '', place.number].join('-') : undefined;
    list.push({id, companyId: record.id, companyName: company.name, label,
      note: place.site + (place.zone ? place.shared ? ' · 공동 배정 위치까지 안내합니다. 기업별 상담 위치와 담당자 참석은 미확인입니다.' : ' · 전시 구역 방문이 가능합니다. 담당자 참석은 미확인입니다.'
        : ' · 개별 입장 조건과 방문 시각은 주최 측 또는 기업에 확인해야 합니다.'),
      sources, activityId, shared: place.shared});
    if (activityId && place.zone && !legacy && !stops.has(activityId)) {
      const title = place.shared ? label : company.name + ' · ' + label;
      stops.set(activityId, {id: activityId, type: 'booth', facts: {
        title, descriptionKo: place.shared ? '여러 기업이 함께 배정된 장소입니다. 기업별 미팅은 별도 확인이 필요합니다.' : '공식 전시사 명부에 배정된 부스입니다.',
        venue: {zone: buildingZone(place.zone), building: place.site, booth: place.number, disclosed: true},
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

export interface InactiveVisit extends VisitChoice {
  reason: string;
}

/**
 * 고객이 담았지만 현재 조건에서는 계산에 쓰지 않는 기업 활동. 고객의 원래 선택은 지우지 않고,
 * 목적을 되돌리면 같은 선택과 필수·선택 상태가 다시 반영된다.
 */
export function inactiveVisits(brief: Brief, eligible: ReadonlySet<string>, excludedCompanies: ReadonlySet<string>): InactiveVisit[] {
  const byId = new Map([...choices.values()].flat().map((v) => [v.id, v]));
  return [...new Set(brief.companyVisits ?? [])].flatMap((id) => {
    const v = byId.get(id);
    if (!v || eligible.has(v.companyId)) return [];
    return [{ ...v, reason: excludedCompanies.has(v.companyId)
      ? '제외한 기업이라 이번 일정과 견적에서 뺐습니다. 제외를 취소하면 다시 반영합니다.'
      : '현재 제품·상대 유형 조건에서는 추천 기업이 아니어서 이번 일정과 견적에서 뺐습니다. 조건을 되돌리면 다시 반영합니다.' }];
  });
}

/** 9번 셔틀이 잇는 두 캠퍼스(LVCC·Venetian). 다른 장소는 null */
export function shuttleCampus(a: Activity): 'lvcc' | 'venetian' | null {
  const zone = a.facts.venue.zone ?? '';
  if (/^(lvcc-|LVCC\b)/i.test(zone)) return 'lvcc';
  if (zone === 'Venetian' || /^Venetian Expo\b/.test(zone)) return 'venetian';
  return null;
}

export function shuttleLeg(from: Activity, to: Activity, date: string, depart: number, arrive: number) {
  const campus = shuttleCampus;
  const a = campus(from), b = campus(to);
  if (!a || !b || a === b) return null;
  const window = shuttle.windows.find((w) => w.dates.includes(date));
  if (!window) return null;
  // 일정 사이 시간과 운행 시간이 겹치는 구간이 배차 간격보다 짧으면 정규 운행으로 안내하지 않는다(첫차 전·막차 뒤 경계).
  const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
  const overlap = Math.min(arrive, toMinutes(window.end)) - Math.max(depart, toMinutes(window.start));
  if (overlap < shuttle.headway) return null;
  const stops = a === 'lvcc' ? shuttle.stops : [...shuttle.stops].reverse();
  // 승차장은 Central Plaza라 다른 LVCC 홀에서는 승차장까지 가는 구간이 하나 더 있다(내부 구역 ID 대신 공식 건물명을 표시).
  const lvccHall = (x: Activity) => {
    const z = x.facts.venue.zone ?? '';
    return campus(x) === 'lvcc' && !/Central/i.test(z) ? (ZONE_LABELS[z] ?? z) : null;
  };
  const hall = a === 'lvcc' ? lvccHall(from) : lvccHall(to);
  const extra = hall ? (a === 'lvcc' ? ` 출발 건물(${hall})에서 Central Plaza 승차장까지의 경로는 확인하지 않았습니다.` : ` Central Plaza에서 도착 건물(${hall})까지의 경로는 확인하지 않았습니다.`) : '';
  return {stops, window, headwayMinutes:shuttle.headway, totalMinutes:null,
    text: `${shuttle.number}번 ${shuttle.name}: ${stops.join(' → ')}. ${DATE_SHORT[date]} 운행 ${window.start}–${window.end}, 배차 ${shuttle.headway}분입니다. 승차장까지의 이동·대기·주행·하차 후 이동시간은 미확인입니다.${extra}`, url: shuttle.source};
}
