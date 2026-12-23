import { courseNames } from '../events/ces2027/courses.js';
import { planPrimaryStatus } from '../api/contracts.js';
import { appHref } from '../base.js';
import { DATE_SHORT } from '../data/labels.js';
import { toHHMM } from '../engine/time.js';
import { usd } from '../engine/format.js';
import { CES_COMPANY_CATALOG } from '../events/ces2027/companyCatalog.js';
import { cesChoices } from '../events/ces2027/choices.js';
import type { Trip } from './refine.js';
import { h } from './dom.js';
import { shortPass, shortVisit, type ComparisonPlan as Plan } from './passDifferences.js';
import { stopPlace, stopTimeLabel, visitName } from './visitItinerary.js';

type Visit = Plan['days'][number]['stops'][number];
const productCompanies = new Set(CES_COMPANY_CATALOG.registrations.filter(c => !c.directoryOnly).map(c => c.id));
const companies = new Map(CES_COMPANY_CATALOG.registrations.map((c) => [c.id, c.name]));
const topics: Record<string, string> = { ...cesChoices.topics, general: '산업 전반' };

// Keep the same route and price as the engine's proposed plan. A lead visit need not be the first stop.
export function leadVisit(plan: Plan) {
  const stops = plan.days.flatMap((d) => d.stops);
  const primary = new Set(plan.objectives.filter((o) => o.rank === 1).flatMap((o) => o.activityIds));
  const matched = stops.filter((v) => primary.has(v.activityId));
  const candidates = matched.length ? matched : stops;
  const lead = candidates.find(v => v.place.booth && v.evidence.length)
    ?? candidates.find(v => v.place.booth && v.companyIds.some(id => productCompanies.has(id)))
    ?? candidates[0];
  return { lead, matched };
}

function companyTitle(stop: Visit, companyId?: string) {
  if (companyId && companies.has(companyId)) return companies.get(companyId)!;
  const names = Array.from(new Set(stop.companyIds.map((id) => companies.get(id)).filter(Boolean)));
  return names.length
    ? names.slice(0, 2).join(' · ') + (names.length > 2 ? ' 외 ' + (names.length - 2) + '곳' : '')
    : visitName(stop);
}
export function courseDescription(kind: NonNullable<Trip['course']>, stops: Visit[]) {
  const leads = stops.filter((stop) => stop.courseBasis === 'role');
  if (kind === 'business' && leads.length) {
    const names = leads.slice(0, 2).map(stop => companyTitle(stop)).join(' · ');
    return '거래 조건 문의 후보 · ' + names + (leads.length > 2 ? ' 외 ' + (leads.length - 2) + '곳' : '');
  }
  const hasBooth = stops.some((stop) => stop.place.booth);
  const hasSession = stops.some((stop) => !stop.place.booth);
  if (hasSession && !hasBooth) return '발표 일정으로 구성했습니다.';
  if (hasBooth && !hasSession) return '전시 부스 방문으로 구성했습니다.';
  return '전시 부스 방문과 발표로 구성했습니다.';
}

export function proposalSummary(trip: Trip, p: Plan) {
  const { lead } = leadVisit(p);

  if (!lead)
    return {
      title: '배정할 수 있는 일정이 없습니다.',
      description: trip.nextAction ?? '방문 조건을 확인하십시오.',
      status: '조건 확인',
    };
  if (trip.course) {
    const stops = p.days.flatMap(d => d.stops);
    const firstDay = p.days.find((day) => day.stops.length)!;
    const first = firstDay.stops[0]!;
    const when = DATE_SHORT[firstDay.date] + ' ' + toHHMM(first.start);
    return {
      title: courseNames[trip.course] + ' · 방문 ' + stops.length + '건',
      description: courseDescription(trip.course, stops),
      followUp: trip.nextAction ?? undefined,
      location: [trip.course === 'business' && first.courseBasis === 'product'
        ? '첫 방문지(제품 비교)' : '첫 방문지', when + ' ' + stopTimeLabel(first.timeKind), shortVisit(first), stopPlace(first)].join(' · '),
      status: trip.course === 'business' ? '사업 조건 확인' : '일정 제안',
    };
  }
  if (planPrimaryStatus(p) === 'unmet') {
    const additional = p.objectives.some((o) => o.rank > 1 && o.activityIds.length);
    return {
      title: additional ? '추가 목적에 맞는 일정입니다.' : '직접 선택한 방문 일정입니다.',
      description: trip.nextAction ?? '주목적을 충족할 근거가 부족합니다.',
      status: '주목적 미충족',
    };
  }
  const objective = p.objectives.find((o) => o.rank === 1 && o.activityIds.includes(lead.activityId));
  const date = p.days.find((d) => d.stops.includes(lead))!.date;
  const when = DATE_SHORT[date] + ' ' + toHHMM(lead.start);
  const status = p.missedMust.length
    ? '필수 방문 확인'
    : p.price.state === 'over-limit'
      ? '예산 상한 초과'
      : trip.suggestedDates.length
        ? '방문일 제안'
        : trip.recommendationState === 'check-price'
          ? '가격 확인 필요'
          : trip.recommendationState === 'review'
            ? '입장 조건 확인'
            : '방문안 검토';
  if (lead.place.booth) {
    const proof =
      lead.evidence.find(
        (e) =>
          e.goal === objective?.goal &&
          e.target === objective.target &&
          e.market === objective.market &&
          e.businessId === objective.businessId,
      ) ?? lead.evidence[0];
    const why = lead.mismatch ?? proof?.source.text ?? lead.reasons[0];
    return {
      title: companyTitle(lead, proof?.companyId),
      description: why || stopPlace(lead),
      status,
      location: when + ' 방문 제안 · ' + stopPlace(lead),
    };
  }
  const related = objective?.activityIds.length ?? 0;
  const topic = objective && topics[objective.target];
  if (topic && related > 1) {
    return {
      title: topic + ' 관련 프로그램 ' + related + '건',
      description: when + ' · ' + shortVisit(lead),
      status,
    };
  }
  return {
    title: shortVisit(lead),
    description: topic ? 'CES 공식 주제 · ' + topic : lead.reasons[0] || visitName(lead),
    location: when + ' · ' + stopPlace(lead),
    status,
  };
}

export function proposalHeader(
  trip: Trip,
  p: Plan,
  options: { purpose: string; recommended: boolean; amount: string; extra: string; compare: boolean },
) {
  const { title, description, followUp, location, status } = proposalSummary(trip, p);
  const { budgetUsd, limit } = trip.decision;
  const held = p.pass?.options.some((o) => ['held-standard', 'held-premium'].includes(o.id));
  const label =
    p.purchasePlanId === 'held-external'
      ? '별도 입장'
      : options.recommended
        ? held
          ? '보유 패스'
          : '추천 패스'
        : '검토 중인 패스';
  const product = shortPass(p);
  const passName = held && product.startsWith('보유 ') ? product.slice(3) : product;
  return h(
    'section',
    { class: 'trip-answer pass-verdict proposal-verdict' },
    h(
      'div',
      { class: 'wrap verdict-layout' },
      h(
        'div',
        { class: 'verdict-text' },
        h(
          'div',
          { class: 'verdict-kicker' },
          options.recommended && trip.primaryStatus === 'partial'
            ? '일부 목적 충족'
            : options.recommended && trip.primaryStatus !== 'unmet'
              ? 'BNP 추천'
              : status,
          options.purpose ? h('span', null, options.purpose) : null,
        ),
        h('h1', null, title),
        h('p', null, description),
        followUp && followUp !== description ? h('p', null, followUp) : null,
        location ? h('p', { class: 'proposal-place' }, location) : null,
      ),
      p.pass
        ? h(
            'div',
            { class: 'verdict-cost' },
            h('span', { class: 'proposal-product' }, label, ' · ', passName),
            h(
              'div',
              { class: 'proposal-amount' },
              h(
                'strong',
                { class: 'ux-amount' + (options.amount.length >= 8 ? ' long-amount' : '') },
                options.amount,
              ),
              h('span', null, '1인 추가 입장비'),
            ),
            options.extra
              ? h('span', { class: 'proposal-extra' }, options.extra.trim().replace(/^· /, ''))
              : null,
            budgetUsd !== null
              ? h(
                  'small',
                  {
                    class:
                      options.recommended && budgetUsd === p.price.knownLower && p.price.state === 'confirmed'
                        ? 'wide-copy'
                        : '',
                  },
                  limit ? '예산 상한 ' : '희망 예산 ',
                  usd(budgetUsd),
                )
              : null,
            options.compare
              ? h(
                  'a',
                  { href: appHref('/compare'), 'data-link': true, 'aria-label': '패스별 비교' },
                  '패스별 비교',
                )
              : null,
          )
        : null,
    ),
  );
}
export function scheduleTitle(plan: Plan, company: string, edit: HTMLElement) {
  const stops = plan.days.flatMap((d) => d.stops);
  const counts = [
    plan.days.length > 1 ? plan.days.length + '일' : null,
    stops.length ? '방문 ' + stops.length + '건' : null,
  ].filter(Boolean);
  return h(
    'div',
    { class: 'matrix-heading itinerary-heading' },
    h(
      'div',
      null,
      h('h2', null, '방문 일정'),
      h('span', null, [company, ...counts].filter(Boolean).join(' · ')),
    ),
    edit,
  );
}
