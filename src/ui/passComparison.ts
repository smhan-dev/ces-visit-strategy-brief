import { appHref, imweb } from '../base.js';
import { recordRecommendation } from '../imweb/record.js';
import { productKeys } from '../engine/companyMatch.js';
import type { Brief } from '../engine/types.js';
import { CES_COMPANY_CATALOG, cesCompanyRequest } from '../events/ces2027/companyCatalog.js';
import { marketsOf } from '../events/ces2027/objectives.js';
import { courseNames, coursePreview, planCesCourses, type CourseId } from '../events/ces2027/courses.js';
import { coursePicker, type CourseChoice } from './coursePicker.js';
import { visitName } from './visitItinerary.js';
import { courseDescription } from './recommendation.js';
import { cesVersion, snapshotId, type CesRequest } from '../events/ces2027/request.js';
import { cesChoices } from '../events/ces2027/choices.js';
import { validateCesTripDraft } from '../events/ces2027/trip.js';
import type { View, ViewContext } from '../router.js';
import { getActiveSlot, getDraft, isSubmitted, getPassChoice, read, write } from '../store.js';
import { h } from './dom.js';
import { historyPanel, savedPlan } from './selection.js';
import { missing } from './refine.js';
import { surveyRequest } from './survey.js';
import { multiDayResult, pendingPlan, priceText, reviewOnly } from './tripComparison.js';

function intent(b: Brief): CesRequest['primary'] {
  const request = cesCompanyRequest(b);
  const products = [...productKeys(CES_COMPANY_CATALOG, request)];
  return { goal: request.goal, products, markets: marketsOf(request.requiredMarket) };
}

export function requestForDays(days: Brief[], slot: string): CesRequest {
  const b = days[0]!;
  const primary = intent(b);
  const additional = (b.additionalObjectives ?? []).map((objective, i) => ({
    ...intent({ ...b, ...objective }),
    rank: i + 2,
  }));
  const topics = new Set<string>();
  for (const key of b.interests) {
    if (Object.hasOwn(cesChoices.topics, key)) topics.add(key);
    else if (key === 'physical-ai') topics.add('Robotics');
    else if (key === 'sdv' || key === 'simulation' || key === 'mobility-business')
      topics.add('Vehicle Tech & Advanced Mobility');
    else if (key === 'ai-engineering') topics.add('Artificial Intelligence');
  }
  const wantsTopics = topics.size > 0;
  const selected = b.targets.length || b.companyVisits?.length;
  const byActivity = !primary.products?.length && selected && !wantsTopics && primary.goal === 'explore';
  const byTopic = !primary.products?.length && wantsTopics && ['explore', 'other'].includes(primary.goal);
  const trends = { goal: 'trends' as const, topics: [...topics] };
  if (wantsTopics && !byTopic) additional.push({ ...trends, rank: additional.length + 2 });
  const optional = new Set(b.optionalCompanyVisits);
  const excluded = cesCompanyRequest(b).excluded;
  const prefix = cesVersion.editionId + '/';
  return {
    requestId: slot,
    version: cesVersion,
    primary: byActivity ? { goal: 'activities' } : byTopic ? trends : primary,
    additional,
    role: b.role,
    visitDays: days.map(({ date, availStart, availEnd }) => ({ date, availStart, availEnd })),
    registrationDate: b.registrationDate,
    heldPass: b.heldPass,
    ownedTracks: b.ownedTracks,
    ownedTickets: b.ownedTickets,
    budgetPolicy: b.budgetUsd === null ? undefined : b.budgetPolicy,
    budgetUsd: b.budgetUsd,
    delegation: b.delegation,
    confirmedAccess: b.confirmedAccess,
    deniedAccess: b.deniedAccess,
    excludedCompanies: excluded.filter((id) => id.startsWith(prefix)).map((id) => id.slice(prefix.length)),
    excludedActivities: [
      ...b.excludedBooths.filter((id) => !id.startsWith(prefix)),
      ...(b.excludedSessions ?? []),
    ],
    targets: [
      ...b.targets,
      ...(b.companyVisits ?? []).map((refId) => ({
        kind: 'booth' as const,
        refId,
        priority: optional.has(refId) ? ('nice' as const) : ('must' as const),
      })),
      ...b.unlisted.map((v, i) => ({ kind: v.kind, refId: 'unlisted/' + i, priority: v.priority })),
    ],
  };
}

function empty(message: string) {
  return {
    title: '방문 조건 확인',
    node: h(
      'section',
      { class: 'wrap pc-page' },
      h('h1', null, '방문 조건 확인'),
      h('p', null, message),
      h(
        'div',
        { class: 'pc-actions' },
        h('a', { class: 'btn btn-primary', href: appHref('/brief'), 'data-link': true }, '방문 조건 수정'),
        isSubmitted()
          ? h(
              'a',
              { class: 'btn btn-secondary', href: appHref('/booths'), 'data-link': true },
              '기업·활동 수정',
            )
          : null,
      ),
    ),
  };
}

// Only reuse the last computation in this tab. Never reuse a saved choice or a rendered screen.
type Results = ReturnType<typeof planCesCourses>;
let lastResult: { key: string; options: Results } | undefined;
function summary({id, trip}: Results[number]): CourseChoice {
  const plan = coursePreview(trip)!;
  const stops = plan.days.flatMap(d => d.stops);
  return {
    id, label: courseNames[id], description: id === 'direct'
      ? '방문 목적과 직접 지정한 활동을 우선합니다.'
      : id === 'business' ? '현장에서 거래 조건을 확인할 기업을 살펴봅니다.' : courseDescription(id, stops),
    stops: stops.map(s => {
      const purpose = id !== 'business' ? '' : s.courseBasis === 'role' ? '거래 조건 문의 · '
        : s.courseBasis === 'product' ? '제품 비교 · ' : '';
      return purpose + visitName(s).split(' · 전시 부스')[0]!;
    }),
    cost: priceText(plan.price) + (plan.price.state === 'over-limit' ? ' · 상한 초과' : ''),
    days: plan.days.filter(d => d.stops.length).length, review: reviewOnly(trip, plan),
  };
}

function display(ctx: ViewContext, final: boolean, first = false) {
  const previous = savedPlan();
  const changed = previous && previous.version !== JSON.stringify(cesVersion);
  if (final && previous && (changed || !isSubmitted()))
    return {
      title: '저장한 방문안',
      node: h(
        'section',
        { class: 'wrap pc-page' },
        h('h1', null, '저장한 방문안'),
        historyPanel(true),
        h('a', { href: appHref('/brief'), 'data-link': true }, '조건 다시 설정'),
      ),
    };
  if (!isSubmitted()) return empty('방문일과 목적을 입력하십시오.');
  const draft = getDraft();
  const submitted = surveyRequest();
  const originalKey = JSON.stringify([cesVersion, submitted ?? draft]);
  const storeKey = 'ces2027.course.' + getActiveSlot();
  const chosen = read<{key:string; id:CourseId; requestId?:string; explicit?:boolean}>(storeKey);
  const courseKey = snapshotId([cesVersion, submitted ?? draft]);
  const { days, errors } = submitted ? { days: [], errors: [] } : validateCesTripDraft(draft);
  if (!submitted && errors.length) return empty(errors[0]!.message);
  const request = submitted ?? requestForDays(days, getActiveSlot());
  let options: Results;
  try {
    const key = JSON.stringify([request, draft.unlisted]);
    if (lastResult?.key === key) options = lastResult.options;
    else {
      options = planCesCourses(request);
      for (const {trip} of options) for (const check of trip.pendingChecks) {
        if (!check.id.startsWith('unlisted/')) continue;
        const item = days[0]?.unlisted[Number(check.id.split('/')[1])];
        if (item) check.reason = item.name + ' · ' + check.reason;
      }
      lastResult = { key, options };
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return empty(
      error.message.replace(/^[a-zA-Z]+ · /, '').replace(/ (?:CES27-|ces27-|session-|booth-)\S+$/, ''),
    );
  }
  const sameRequest = !!submitted && chosen?.requestId === submitted.requestId;
  const remember = chosen?.key === courseKey || (sameRequest && chosen?.explicit);
  const retained = remember ? options.find(option => option.id === chosen?.id) : undefined;
  const active = retained ?? options[0]!;
  const changedCourse = first && sameRequest && chosen?.id !== active.id;
  const { trip } = active;
  if (imweb && first && submitted) recordRecommendation(submitted, options, active.id);
  if (!final && first) write(storeKey, {
    key: courseKey, id: active.id, requestId: submitted?.requestId, explicit: !!retained && chosen?.explicit,
  });
  const signatureFor = (result: Results[number]) =>
    result.trip.course ? JSON.stringify([originalKey, result.trip.course]) : originalKey;
  const signature = signatureFor(active);
  if (final && previous?.signature !== signature) {
    const choice = getPassChoice();
    if (choice?.confirmedFor !== signature && choice?.previewFor !== signature) return pendingPlan();
  }
  if (!trip.plans.length && (submitted || trip.discovery)) return missing(trip, ctx);
  if (!trip.plans.length) return empty(trip.nextAction ?? '현재 조건에서 방문 가능한 활동이 없습니다.');
  if (!first) return multiDayResult(trip, signature, ctx, final, first);

  // Switching between results for the same request should not restart the page at the heading.
  const choices = options.map(summary);
  function showCourse(selected: Results[number]) {
    const picker = coursePicker(choices, selected.id, (id) => {
      const next = options.find((option) => option.id === id);
      if (!next || next === selected) return;
      const selector = '[data-course="' + id + '"]';
      const top = picker.querySelector(selector)!.getBoundingClientRect().top;
      const replacement = showCourse(next);
      write(storeKey, { key: courseKey, id, requestId: submitted?.requestId, explicit:true });
      result.node.replaceWith(replacement.node);
      const button = replacement.node.querySelector<HTMLElement>(selector)!;
      button.focus({ preventScroll: true });
      window.scrollBy({ top: button.getBoundingClientRect().top - top, behavior: 'instant' });
    });
    const result = multiDayResult(selected.trip, signatureFor(selected), ctx, false, true, picker);
    return result;
  }
  const result = options.length > 1 ? showCourse(active) : multiDayResult(trip, signature, ctx, final, first);
  if (changedCourse) result.node.prepend(h('p', {class:'wrap', role:'status'},
    '방문지 변경에 맞춰 ‘' + courseNames[active.id] + '’ 코스를 먼저 표시합니다.'));
  return result;
}

export const compareView: View = (ctx) => display(ctx, false);
export const finalView: View = (ctx) => display(ctx, true);

export const recommendView: View = (ctx) => display(ctx, false, true);
