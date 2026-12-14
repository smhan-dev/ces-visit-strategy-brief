import { appHref } from '../base.js';
import { productKeys } from '../engine/companyMatch.js';
import type { Brief } from '../engine/types.js';
import { CES_COMPANY_CATALOG, cesCompanyRequest } from '../events/ces2027/companyCatalog.js';
import { marketsOf } from '../events/ces2027/objectives.js';
import { planCesRequest } from '../events/ces2027/firstPlan.js';
import { cesVersion, type CesRequest } from '../events/ces2027/request.js';
import { cesChoices } from '../events/ces2027/choices.js';
import { validateCesTripDraft } from '../events/ces2027/trip.js';
import type { View, ViewContext } from '../router.js';
import { getActiveSlot, getDraft, isSubmitted, getPassChoice } from '../store.js';
import { h } from './dom.js';
import { historyPanel, savedPlan } from './selection.js';
import { missing } from './refine.js';
import { surveyRequest } from './survey.js';
import { multiDayResult, pendingPlan } from './tripComparison.js';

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
let lastResult: { key: string; trip: ReturnType<typeof planCesRequest> } | undefined;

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
  const signature = JSON.stringify([cesVersion, submitted ?? draft]);
  if (final && previous?.signature !== signature) {
    const choice = getPassChoice();
    if (choice?.confirmedFor !== signature && choice?.previewFor !== signature) return pendingPlan();
  }
  const { days, errors } = submitted ? { days: [], errors: [] } : validateCesTripDraft(draft);
  if (!submitted && errors.length) return empty(errors[0]!.message);
  const request = submitted ?? requestForDays(days, getActiveSlot());
  let trip;
  try {
    const key = JSON.stringify([request, draft.unlisted]);
    if (lastResult?.key === key) trip = lastResult.trip;
    else {
      trip = planCesRequest(request);
      for (const check of trip.pendingChecks) {
        if (!check.id.startsWith('unlisted/')) continue;
        const item = days[0]?.unlisted[Number(check.id.split('/')[1])];
        if (item) check.reason = item.name + ' · ' + check.reason;
      }
      lastResult = { key, trip };
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return empty(
      error.message.replace(/^[a-zA-Z]+ · /, '').replace(/ (?:CES27-|ces27-|session-|booth-)\S+$/, ''),
    );
  }
  if (!trip.plans.length && submitted) return missing(trip, ctx);
  if (!trip.plans.length) return empty(trip.nextAction ?? '현재 조건에서 방문 가능한 활동이 없습니다.');
  const companyMatches = {
    edition: CES_COMPANY_CATALOG.edition,
    version: CES_COMPANY_CATALOG.version,
    reviewed: CES_COMPANY_CATALOG.registrations.length,
    priority: trip.goals.flatMap((g) => g.direct),
    conditional: trip.goals.flatMap((g) => g.conditional),
  };
  return multiDayResult(trip, { companyMatches, visits: trip.companyVisits }, signature, ctx, final, first);
}

export const compareView: View = (ctx) => display(ctx, false);
export const finalView: View = (ctx) => display(ctx, true);

export const recommendView: View = (ctx) => display(ctx, false, true);
