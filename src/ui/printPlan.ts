import { BRAND, EVENT } from '../config.js';
import { DATE_LABELS } from '../data/labels.js';
import { rangeText, toHHMM } from '../engine/time.js';
import { movementSummary } from '../engine/movement.js';
import { h } from './dom.js';
import { sourceLink } from './links.js';
import type { ComparisonPlan } from './passDifferences.js';
import { activityTitle, stopNotes, stopPlace, stopQuestions, stopTimeLabel, visitName } from './visitItinerary.js';

type Visit = ComparisonPlan['days'][number]['stops'][number];

function visitDetails(stop: Visit, date: string) {
  const sources = new Map<string, string>();
  for (const proof of stop.evidence) sources.set(proof.source.source, proof.source.section);
  for (const ref of stop.sources) if (!sources.has(ref.url)) sources.set(ref.url, ref.label);
  const shuttle = stop.leg?.shuttle;
  if (shuttle) sources.set(shuttle.url, '셔틀 안내');
  const facts = new Set(stopNotes(stop));
  for (const proof of stop.evidence) {
    const categoryOnly = stop.courseBasis === 'category' || stop.courseBasis === 'general';
    if (categoryOnly && proof.goal === 'activities' && stop.courseReason) continue;
    if (!stop.courseReason?.includes(proof.source.text)) facts.add(proof.source.text);
  }
  if (!facts.size) stop.reasons.forEach(reason => facts.add(reason));
  return h('article', { class: 'brief-entry' },
    h('h4', null, h('b', null, date ? date + '　' : '', String(stop.number).padStart(2, '0')), visitName(stop, true)),
    [...facts].map(text => h('p', null, text)),
    stopQuestions(stop).map(question => h('p', { class: 'brief-question' }, h('strong', null, '현장 질문'), question)),
    shuttle ? h('p', null, shuttle.text) : null,
    stop.movement ? h('p', null, movementSummary(stop.movement)) : null,
    h('div', { class: 'brief-sources' }, '자료 확인 ', stop.checked,
      [...sources].map(([url, label]) => sourceLink(label, url))),
  );
}

interface PrintSummary {
  heading: string;
  company: string;
  purpose: string;
  price: string;
  cost: string;
  registration: string;
  priceSource: string;
  partyCost: string;
  checks: string[];
  blocked: string[];
}

export function printPlan(plan: ComparisonPlan, info: PrintSummary) {
  const stops = plan.days.flatMap(day => day.stops);
  const checks = new Set([...plan.review.filter(reason => !plan.missedMust.some(item => item.reason === reason)), ...info.checks]);
  const priceNote = info.cost.startsWith(info.price + ' · ') ? info.cost.slice(info.price.length) : ' · ' + info.cost;
  const longPlan = plan.days.length > 1 || stops.length > 6;
  const masthead = () => h('header', null, h('strong', null, BRAND.operatorName), EVENT.name, '   /   LAS VEGAS');
  function timetable() {
    return [
        h('h3', null, '방문 시간표', h('small', null, '라스베이거스 현지 시각')),
        plan.days.map(day => h('section', { class: 'brief-day-group' },
          h('h4', {class:'brief-day'}, DATE_LABELS[day.date]),
          day.stops.length ? day.stops.map(stop => h('div', {class:'brief-row'},
            h('b', null, String(stop.number).padStart(2, '0')),
            h('div', null, h('strong', null, rangeText(stop.start, stop.end)), h('small', null, stopTimeLabel(stop.timeKind))),
            h('div', null, h('strong', null, visitName(stop)),
              stop.isMust ? h('small', null, '필수 방문') : null),
            h('div', null, sourceLink(stopPlace(stop), stop.place.map || EVENT.officialMapUrl),
              stop.number > 1 && stop.movement?.minutes == null ? h('small', {class:'brief-warning'}, '이동시간 확인 필요') : null),
          )) : h('p', null, '배정된 방문이 없습니다.'),
          day.lunch ? h('p', {class:'brief-break'}, '점심 및 휴식　', rangeText(day.lunch.start, day.lunch.end)) : null,
          day.lunchWarning ? h('p', null, day.lunchWarning) : null,
        )),
    ];
  }
  return h('div', { class: longPlan ? 'print-plan brief-long' : 'print-plan' },
    masthead(),
    h('h2', null, EVENT.name, ' ', info.heading),
    h('p', { class: 'brief-purpose' }, [info.company, info.purpose].filter(Boolean).join('   /   ')),
    h('div', { class: 'brief-facts' },
      h('div', null, h('small', null, '선택한 입장권'), h('strong', null, plan.label)),
      h('div', null, h('small', null, '1인 추가 입장비 · USD'), h('strong', null, info.price)),
      h('div', null, h('small', null, '방문 일정'), h('strong', null, plan.days.length + '일 · ' + stops.length + '건'))),
    h('p', { class: 'brief-cost' }, info.registration, ' 등록 기준', priceNote),
    info.partyCost ? h('p', null, info.partyCost) : null,
    plan.missedMust.length ? h('p', { class: 'brief-warning' }, '필수 방문 ', plan.missedMust.length, '건이 일정에서 빠졌습니다.') : null,
    longPlan ? [
      h('h3', null, '날짜별 핵심 일정', h('small', null, '라스베이거스 현지 시각')),
      plan.days.map(day => {
        const first = day.stops[0];
        const last = day.stops.at(-1);
        return h('div', { class: 'brief-overview' },
          h('strong', null, DATE_LABELS[day.date]),
          first && last ? h('div', null,
            h('strong', null, toHHMM(first.start), '–', toHHMM(last.end), '　방문 ', day.stops.length, '건'),
            h('p', null, day.stops.slice(0, 2).map(stop => visitName(stop)).join(' → '),
              day.stops.length > 2 ? ' 외 ' + (day.stops.length - 2) + '건' : ''))
            : '배정된 방문이 없습니다.');
      }),
    ] : timetable(),
    plan.missedMust.map(item => h('p', { class: 'brief-warning' }, activityTitle(item.id), ' · ', item.reason)),
    info.blocked.map(text => h('p', null, text)),
    h('aside', null,
      h('strong', null, '방문 전 확인'),
      h('p', null, '시간표의 장소명을 누르면 공식 지도가 열립니다. 입장권 구매, 좌석 예약과 기업 미팅은 별도로 확인하십시오.'),
      stops.some(stop => stop.movement?.status === 'unknown')
        ? h('p', null, '이동시간이 미확인인 구간은 출발 전에 실제 소요시간을 확인하십시오.') : null,
      [...checks].map(text => h('p', null, text))),
    longPlan ? h('section', {class: 'brief-appendix'}, masthead(), timetable()) : null,
    h('section', {class:'brief-appendix'},
      masthead(),
      h('h2', null, '방문 근거와 현장 질문'),
      plan.days.filter(day => day.stops.length).map(day => h('section', null,
        h('h3', null, DATE_LABELS[day.date]), day.stops.map(stop => visitDetails(stop, plan.days.length > 1 ? day.date.slice(5).replace('-', '/') : '')))),
      h('section', { class: 'brief-purchase' },
        h('h3', null, '입장비 산정 근거'),
        h('p', null, plan.purchaseLabel || plan.label, '　', info.cost),
        plan.pass?.options.map(item => item.conditional ? h('p', null, item.conditional) : null),
        plan.separateTickets.map(ticket => h('p', null, ticket.label, ' · ', ticket.alreadyOwned ? '기구매' : '$' + ticket.additional)),
        sourceLink('CES 공식 패스 가격', info.priceSource)),
    ),
  );
}
