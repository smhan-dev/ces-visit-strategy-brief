import { EVENT } from '../config.js';
import { activityLabel, venueText } from '../engine/format.js';
import { movementSummary } from '../engine/movement.js';
import { rangeText } from '../engine/time.js';
import type { Activity, RouteOption, Stop } from '../engine/types.js';
import type { planCesVisit } from '../events/ces2027/plan.js';
import { CES_DATASET } from '../events/ces2027/program.js';
import { scheduledBoothIds } from '../events/ces2027/companyCatalog.js';
import { h } from './dom.js';
import { sourceLink } from './links.js';
import { mapLegend, renderMap } from './map.js';

export type VisitPlan = ReturnType<typeof planCesVisit>;
const activities = new Map(CES_DATASET.activities.map(a => [a.id, a]));

export function activityTitle(id: string) {
  const a = activities.get(id);
  if (!a) return '활동명 확인 필요';
  return a.type === 'booth' ? activityLabel(a, CES_DATASET) : a.facts.title;
}

function matchForStop(plan: Pick<VisitPlan,'companyMatches'|'visits'>, a: Activity) {
  const companyIds = new Set([
    ...plan.visits.filter(v => v.activityId === a.id).map(v => v.companyId),
    ...(a.facts.program?.registrations ?? []).map(r => r.id),
  ]);
  return [...plan.companyMatches.priority, ...plan.companyMatches.conditional]
    .filter(m => companyIds.has(m.company.id) || scheduledBoothIds[m.company.id] === a.id);
}

export function stopZone(st: Stop) {
  return activities.get(st.activityId)?.facts.venue.zone;
}

export function stopPlace(st: Stop) {
  return venueText(activities.get(st.activityId)!);
}

export function stopSummary(st: Stop) {
  const a = activities.get(st.activityId)!;
  return `${st.number}. ${rangeText(st.start, st.end)} · ${st.timeKind === 'official' ? '공식 시각' : '제안 시각'} · ${activityTitle(a.id)} · ${venueText(a)}`;
}

export function stopQuestions(plan: Pick<VisitPlan,'companyMatches'|'visits'>, st: Stop): string[] {
  const matches = matchForStop(plan, activities.get(st.activityId)!);
  return matches.length ? matches.map(m => m.company.name + ' · ' + m.capability.question) : [st.question];
}

export function itinerary(plan: Pick<VisitPlan,'companyMatches'|'visits'>, option: Pick<RouteOption, 'stops' | 'moves' | 'lunch'>, fieldMode = false) {
  const timeline = h('ol', { class: 'pc-timeline' });
  const caption = h('p', { class:'pc-caption map-selection', 'aria-live':'polite' });
  const fieldStop = h('section',{class:'pc-field-stop no-print', 'aria-label':'현장 방문 순서'});
  function selectStop(n: number) {
    const st = option.stops.find(s => s.number === n);
    if (!st) return;
    for (const el of [...timeline.querySelectorAll('button[data-stop]'), ...map.querySelectorAll('.pin')]) {
      const selected = el.getAttribute('data-stop') === String(n);
      el.classList.toggle('is-selected', selected);
      el.setAttribute('aria-pressed', String(selected));
    }
    caption.textContent = `${st.number}번 · ${rangeText(st.start,st.end)} · ${stopPlace(st)}`;
    if (fieldMode) {
      const index = option.stops.indexOf(st);
      const prev = option.stops[index-1];
      const next = option.stops[index+1];
      const a = activities.get(st.activityId)!;
      fieldStop.replaceChildren(h('span', {class:'pc-caption'}, '현장 방문 순서 · '+st.number+' / '+option.stops.length),
        h('h2',null,activityTitle(a.id)), h('p',null,rangeText(st.start,st.end),' · ',
          st.timeKind === 'official' ? '공식 시각' : '방문 제안', ' · ',venueText(a)),
        ...((st.movement?.steps ?? []).map(step=>h('p',{class:'pc-leg'},step.text))),
        h('div',{class:'pc-field-actions'},
          prev ? h('button',{type:'button',class:'btn btn-secondary',onclick:()=>selectStop(prev.number)},'이전 방문지') : null,
          next ? h('button',{type:'button',class:'btn btn-secondary',onclick:()=>selectStop(next.number)},'다음 방문지') : null));
    }
  }
  const map = renderMap(option, selectStop, true);
  const first = option.stops[0];
  if (first) selectStop(first.number);
  for (const st of option.stops) {
    const a = activities.get(st.activityId)!;
    const previous = option.stops[option.stops.indexOf(st) - 1];
    const names=[...new Set(matchForStop(plan,a).map(m=>m.company.name))].filter(name=>!activityTitle(a.id).includes(name));
    timeline.append(h('li', { class: 'pc-stop', 'data-activity-id': st.activityId },
      h('button', { type:'button', class:'pc-number' + (st === first ? ' is-selected' : ''), 'data-stop':st.number,
        'aria-label':`${st.number}번 방문지 지도에서 확인`, 'aria-pressed':String(st === first), onclick:() => selectStop(st.number) }, st.number),
      h('div', {class:'pc-stop-copy'},
        h('p', {class:'pc-time'}, rangeText(st.start, st.end), h('span',null,st.timeKind === 'official' ? '공식 시각' : '방문 제안')),
        h('h3',null,names.length&&a.type==='booth'?names.join(' · ')+' · ':'',activityTitle(a.id)),
        h('p',{class:'pc-venue'},venueText(a)),
        previous && (st.movement?.minutes == null)
          ? h('div',{class:'pc-leg'},h('strong',null,'이동시간 확인 필요'),
              st.movement ? h('small',null,`일정 간격 ${st.movement.gap}분`, st.movement.status === 'insufficient' ? ' · 여유 부족' : '') : null)
          : st.movement ? h('p',{class:'pc-leg'},movementSummary(st.movement)) : null,
        h('details',null,h('summary',null,'방문 이유와 현장 정보'),
          previous && st.movement?.minutes == null ? h('p',null,stopPlace(previous),' → ',stopPlace(st),
            st.movement ? h('small',{class:'block'},movementSummary(st.movement)) : null) : null,
          st.reasons.map(text => h('p',null,text)),
          matchForStop(plan,a).map(m=>h('p',null,m.company.name,' · ',m.capability.evidence.text,' ',
            sourceLink(m.capability.evidence.section,m.capability.evidence.source))),
          stopQuestions(plan,st).map(q => h('p',null,h('strong', null,'현장 질문 '),q)),
          st.meetingNote ? h('p',null,'기업 담당자와의 미팅은 사전 확인이 필요합니다.') : null,
          st.movement?.steps.map(step => h('p', null,step.text,' ', step.sources.map(s => sourceLink(s.label,s.url)))),
          h('p',null,a.facts.sources.map(s => sourceLink(s.label,s.url)),' · 확인일 ',a.facts.verifiedAt)))));
  }
  return h('section', {class:'pc-itinerary'},fieldMode ? fieldStop : null,
    h('div', {class:'pc-agenda'},h('h2',null,'방문 시간표'),h('p',{class:'pc-caption'},'라스베이거스 현지 시각'),timeline,
      option.lunch ? h('p',{class:'pc-caption'},'점심·휴식 ',rangeText(option.lunch.start,option.lunch.end)) : null),
    h('div',{class:'pc-venue-map'},h('h2',null,'방문 동선'),h('p',{class:'pc-caption'},map.dataset.mapMode === 'order'
        ? '실내 위치 미확인 · 방문 순서만 표시합니다.' : '방문 순서와 구역을 표시한 개략도입니다.'),
      map,mapLegend(map),caption,sourceLink('CES 공식 행사장 지도 ↗', EVENT.officialMapUrl)));
}
