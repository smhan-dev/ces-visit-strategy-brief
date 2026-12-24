import { exhibitHours } from '../events/ces2027/visitFacts.js';
import { printPlan } from './printPlan.js';
import { CES_DATASET } from '../events/ces2027/program.js';
import { courseNames, coursePreview } from '../events/ces2027/courses.js';
import { discoveryPanel } from './discovery.js';
import { api, errorText, getAccess, serverMode } from '../api/client.js';
import { planPrimaryStatus, reviewRequired } from '../api/contracts.js';
import { plannerSteps } from './layout.js';
import { concise, dayPicker, phoneWidth } from './phone.js';
import { itineraryText, phoneExport } from './phoneExport.js';
import { proposalHeader, scheduleTitle, leadVisit } from './recommendation.js';
import {
  compareSchedules,
  comparisonTable,
  difference,
  shortPass,
  shortVisit,
  visitReason,
  type Differences,
} from './passDifferences.js';
import { datesPanel, objectiveDetails, scopeRows, educationOptions } from './refine.js';
import { surveyRequest, surveySummary } from './survey.js';
import { fieldPosition, historyPanel, savePlan, savePosition, savedPlan } from './selection.js';
import { compareVisits } from '../events/ces2027/firstPlan.js';
import { button, note } from './input.js';
import { getActiveSlot, getDraft, read, setStep, write } from '../store.js';
import { printWidgetPlan, contactLink } from '../imweb/output.js';
import { recordPlan } from '../imweb/record.js';
import { appHref, imweb } from '../base.js';
import { DATE_SHORT, COUNTERPART_LABELS, PRODUCT_LABELS } from '../data/labels.js';
import { toHHMM } from '../engine/time.js';
import { usd } from '../engine/format.js';
import type { PassPlanPrice } from '../engine/passPlans.js';
import type { planCesRequest } from '../events/ces2027/firstPlan.js';
import { cesIntroduction, sessionTopics } from '../events/ces2027/introduction.js';
import { stopQuestions, stopZone, visitName } from './visitItinerary.js';
import { sourceLink } from './links.js';
import type { ViewContext } from '../router.js';
import { getPassChoice, setPassChoice, openPlanDetail } from '../store.js';
import { h } from './dom.js';
import { listPages } from './listPages.js';
import { activityTitle, itinerary, stopPlace, stopSummary } from './visitItinerary.js';
import { demo, setConsultPlan } from './consultation.js';
import { moneyNode } from './shared.js';

type Trip = ReturnType<typeof planCesRequest>;
type Plan = Trip['plans'][number];

function dayHours(date: string) {
  const hours = exhibitHours.find(row => row.date === date);
  return hours ? '전시 ' + hours.start + '–' + hours.end : '전시 개장 전 · 행사별 참가 자격 확인';
}

function priceParts(price: PassPlanPrice) {
  if (price.knownLower === null) {
    return { amount: price.state === 'no-route' ? '일정 없음' : '금액 확인 필요', extra: '' };
  }
  if (price.knownLower === 0 && price.unknown.length) return { amount: '금액 확인 필요', extra: '' };
  return {
    amount: usd(price.knownLower) + (price.conditional ? ' (조건부)' : ''),
    extra: price.unknown.length
      ? ' + 추가금 미확인'
      : price.conditional && price.confirmedUpper !== null
        ? ' · 일반 등록 ' + usd(price.confirmedUpper)
        : '',
  };
}

export function priceText(price: PassPlanPrice) {
  const { amount, extra } = priceParts(price);
  return amount + extra;
}

export function budgetLabel(price: PassPlanPrice) {
  if (price.conditional && price.state === 'over-target') return '일반 등록 시 희망 예산 초과';
  return {
    confirmed: '금액 확인',
    unconfirmed: '가격·조건 확인 필요',
    unavailable: '구매 가능 여부 확인 필요',
    'over-limit': '예산 상한 초과',
    'over-target': '희망 예산 초과',
    'no-route': '방문 일정 없음',
  }[price.state];
}

export const reviewOnly = reviewRequired;

export function actionLabel(trip: Trip, plan: Plan) {
  if (!reviewOnly(trip, plan)) return '이 방문안 선택';
  if (plan.price.state === 'confirmed' || plan.price.state === 'over-target') return '검토안 자세히 보기';
  return plan.price.state === 'over-limit' ? '예산 초과 대안 자세히 보기' : '가격 미확인 대안 자세히 보기';
}

export function planHeading(trip: Trip, plan: Plan) {
  if (!reviewOnly(trip, plan)) return '최종 방문안';
  if (plan.price.state === 'confirmed' || plan.price.state === 'over-target') return '검토 방문안';
  return plan.price.state === 'over-limit' ? '예산 초과 대안' : '가격 미확인 대안';
}

function purchaseName(p: Plan) {
  return p.pass?.options.find((o) => !o.unavailable)?.label ?? p.label;
}

function publicDifference(trip: Trip, plan: Plan) {
  return plan.publicOverBy
    ? '일반 등록 시 ' +
        (trip.decision.limit ? '상한' : '희망액') +
        '보다 ' +
        usd(plan.publicOverBy) +
        ' 높습니다.'
    : '';
}

export function costSummary(trip: Trip, plan: Plan) {
  const { budgetUsd, limit } = trip.decision;
  return [
    priceText(plan.price),
    budgetLabel(plan.price),
    publicDifference(trip, plan),
    budgetUsd === null ? '' : (limit ? '상한 ' : '희망 예산 ') + usd(budgetUsd),
    plan.withExternal
      ? '외부 행사 포함 시 ' + priceText(plan.withExternal) + ' · ' + budgetLabel(plan.withExternal)
      : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

export function outstanding(trip: Trip, plan: Plan) {
  return [
    ...trip.pendingChecks.map((m) => (m.id.endsWith('/meeting') ? '미팅 신청 준비 · ' : '') + m.reason),
    ...trip.externalTickets
      .filter((t) => !plan.days.some((d) => d.activityIds.includes(t.activityId)))
      .map(
        (t) =>
          DATE_SHORT[t.date] +
          ' · ' +
          t.title +
          ' · ' +
          (t.owned ? '기구매' : '별도 티켓 ' + usd(t.additional)) +
          (t.approved ? ' · 주최자 승인 완료' : ' · 주최자 승인 확인 필요') +
          (plan.externalConflicts
            .find((c) => c.id === t.activityId)
            ?.overlaps.map((id) => ' · ' + activityTitle(id) + ' 일정과 겹쳐 합계에서 제외했습니다.')
            .join('') ?? ''),
      ),
  ];
}

export function pendingNotice(trip: Trip, p: Plan) {
  const checks = outstanding(trip, p);
  if (!checks.length) return null;
  return h(
    'section',
    { class: 'pc-disclosure' },
    h('h3', null, '일정과 별도로 확인할 요청'),
    h(
      'ul',
      null,
      checks.map((text) => h('li', null, text)),
    ),
    p.withExternal
      ? h(
          'p',
          null,
          '겹치지 않는 외부 행사 포함 시 입장비 · ',
          priceText(p.withExternal),
          ' · ',
          budgetLabel(p.withExternal),
        )
      : null,
  );
}

export function purchaseConclusion(
  trip: Trip,
  comparison?: { info: Differences; purpose: string; baseline: Plan },
) {
  const d = trip.decision;
  const lookup = (id: string) => trip.plans.find((p) => p.id === id)!;
  const proposal = trip.recommendedPlanId ? lookup(trip.recommendedPlanId) : null;
  const selected = proposal && !reviewOnly(trip, proposal) ? proposal : null;
  const complete = d.fullPlanIds.map(lookup);
  const compare = d.compareIds.map(lookup);
  const relevant = complete.length ? complete : compare;
  const options = relevant.filter((p) => p.pass);
  const names = [...new Set(options.map(purchaseName))];
  const noRoute = !trip.plans.some((p) => p.pass);
  const hasMust = trip.plans.some(
    (p) => p.missedMust.length || p.days.some((day) => day.stops.some((s) => s.isMust)),
  );

  let title: string;
  if (selected?.purchasePlanId === 'held-external') title = '보유한 외부 행사 티켓으로 참여할 수 있습니다.';
  else if (trip.course && trip.primaryStatus === 'unmet' && !noRoute && !d.baseMissedGoals.length)
    title = courseNames[trip.course] + '에 필요한 입장 조건입니다.';
  else if (trip.additionalOnly) title = '기준안은 추가 목적만 충족합니다.';
  else if (trip.recommendationState === 'partial' && !d.baseMissedGoals.length)
    title = trip.nextAction ?? '방문 조건을 확인하십시오.';
  else if (noRoute)
    title = hasMust
      ? '현재 조건에서 필수 방문을 배치할 수 없습니다.'
      : '방문할 기업이나 발표를 선택하십시오.';
  else if (!complete.length) title = '검토한 일정에서는 필수 방문을 모두 담지 못했습니다.';
  else if (trip.recommendationState === 'review')
    title = trip.suggestedDates.length ? '방문일을 먼저 선택하십시오.' : '보유 패스를 확인하십시오.';
  else if (!selected && trip.primaryStatus === 'unmet') title = '주목적에 맞는 방문을 확인할 수 없습니다.';
  else if (d.limit && trip.plans.every((p) => !p.pass || p.price.state === 'over-limit'))
    title = '예산 상한 안에서 가능한 안이 없습니다.';
  else if (d.limit && !d.fullWithinBudget)
    title = hasMust
      ? '예산 안에서 모든 필수 방문을 충족하는 안은 확인되지 않았습니다.'
      : '예산 안에서 가능한 방문안의 금액을 확인해야 합니다.';
  else if (trip.recommendationState === 'check-price') title = '구매 전 가격 확인이 필요합니다.';
  else if (selected) {
    const held = selected.pass?.options.some((o) => o.id === 'held-standard' || o.id === 'held-premium');
    if (selected.price.conditional) title = '할인 자격에 따라 입장료가 달라집니다.';
    else if (selected.price.state === 'over-target')
      title = purchaseName(selected) + ' 이용 시 희망 예산을 초과합니다.';
    else if (held)
      title = selected.separateTickets.some((t) => !t.alreadyOwned)
        ? '보유 패스에 별도 티켓을 추가해야 합니다.'
        : '보유 패스로 방문할 수 있습니다.';
    else title = shortPass(selected) + ' 구매를 권합니다.';
  } else title = '방문 조건을 확인하십시오.';
  const recovered = d.baseMissedGoals.filter((m) =>
    options.some((p) => !p.missedMust.some((x) => x.id === m.id)),
  );

  const required = selected?.days.flatMap((day) => day.stops).filter((stop) => stop.isMust) ?? [];
  const reason = comparison && selected ? visitReason(comparison.info, selected) : null;
  const slot = comparison?.info.slot;
  const alternatives =
    slot && selected
      ? comparison.info.variants
          .filter((row) => row.plan.id !== selected.id)
          .map((row) => shortVisit(row.changes[0]!.stop))
      : [];
  const swap =
    slot &&
    alternatives.length &&
    new Set(alternatives).size === 1 &&
    alternatives[0] !== shortVisit(slot.stop)
      ? '다른 패스에서 선택할 수 있는 발표 · ' + toHHMM(slot.stop.start) + ' ' + alternatives[0]
      : null;
  const sample = getActiveSlot() !== 'own';
  const ordinary =
    selected?.price.state === 'confirmed' &&
    selected.pass?.options.some((o) => o.id === 'standard') &&
    !selected.price.conditional &&
    !selected.price.unknown.length &&
    !selected.separateTickets.length;
  const simpleReason = ordinary && comparison ? visitReason(comparison.info, selected!, true) : reason;
  const body = h(
    'div',
    { class: 'verdict-text' },
    comparison
      ? h(
          'div',
          { class: 'verdict-kicker' },
          concise(
            selected?.purchasePlanId === 'held-external'
              ? '외부 행사'
              : selected
                ? 'BNP 추천'
                : '구매 전 확인',
            (selected?.purchasePlanId === 'held-external'
              ? '외부 행사'
              : selected
                ? '추천 입장권'
                : '구매 전 확인') + (sample ? ' · 예시' : ''),
          ),
          comparison.purpose ? h('span', { class: trip.course && !selected ? 'visit-purpose' : 'wide-copy' }, comparison.purpose) : null,
        )
      : null,
    comparison
      ? h('h1', null, ordinary ? concise(title, shortPass(selected!) + ' 패스') : title)
      : h('h2', null, title),
    reason
      ? h('p', null, simpleReason && simpleReason !== reason ? concise(reason, simpleReason) : reason)
      : null,
    swap ? h('p', { class: 'wide-copy' }, swap) : null,
    !selected &&
      trip.nextAction &&
      title !== trip.nextAction &&
      trip.recommendationState !== 'check-price' &&
      trip.nextAction !== '입장 예산 상한을 확인하십시오.'
      ? h('p', null, trip.nextAction)
      : null,
    recovered.length && complete.length
      ? h(
          'p',
          null,
          '필수 방문 ‘' +
            recovered.map((m) => activityTitle(m.id)).join('·') +
            '’에 필요한 구매안은 ' +
            names.join(' 또는 ') +
            '입니다.',
        )
      : null,
    selected && required.length && !selected.missedMust.length && !recovered.length
      ? h(
          'p',
          null,
          required.length === 1
            ? '필수 방문 · ' + activityTitle(required[0]!.activityId)
            : `필수 방문 ${required.length}건을 모두 포함합니다.`,
        )
      : null,
    !complete.length && d.baseMissedGoals.length
      ? h(
          'p',
          null,
          '기본안에서 빠지는 필수 방문 · ' + d.baseMissedGoals.map((m) => activityTitle(m.id)).join(', '),
        )
      : null,
    d.unknownFees.length
      ? h(
          'p',
          null,
          d.unknownFees.join(', ') +
            ' 확인이 필요합니다.' +
            (names.length > 1 ? ' 어느 쪽이 저렴한지는 아직 확정할 수 없습니다.' : ''),
        )
      : null,
    d.priceChecks.map((check) =>
      check.breakEven !== null
        ? h(
            'p',
            null,
            '추가금 합계가 ' +
              usd(check.breakEven) +
              ' 미만이면 ' +
              purchaseName(lookup(check.id)) +
              ' 쪽이 더 저렴합니다.',
          )
        : check.maxAdditional !== null
          ? h(
              'p',
              null,
              '추가금 합계가 ' +
                usd(check.maxAdditional) +
                ' 이하면 상한 안에서 이 일정을 이용할 수 있습니다.',
            )
          : null,
    ),
    d.limit && !d.fullWithinBudget && d.partialIds.length && lookup(d.partialIds[0]!).missedMust.length
      ? h(
          'p',
          null,
          '예산 내 일부 방문 가능 · ' +
            purchaseName(lookup(d.partialIds[0]!)) +
            ' (필수 ' +
            lookup(d.partialIds[0]!).missedMust.length +
            '건 제외)',
        )
      : null,
    trip.pendingChecks.length
      ? h('p', null, '일정과 별도로 확인할 요청 ' + trip.pendingChecks.length + '건이 있습니다.')
      : null,
  );

  if (!comparison) return h('section', { class: 'trip-answer', 'aria-label': '패스 구매 판단' }, body);
  const cost = selected ?? comparison.baseline;
  const parts = priceParts(cost.price);
  return h(
    'section',
    { class: 'trip-answer pass-verdict', 'aria-label': '패스 구매 판단' },
    h(
      'div',
      { class: 'wrap verdict-layout' },
      body,
      h(
        'div',
        { class: 'verdict-cost' },
        h(
          'span',
          null,
          ordinary
            ? concise('1인 추가 입장비', '1인 입장료')
            : selected
              ? '1인 추가 입장비'
              : '검토 기준 · ' + shortPass(cost),
        ),
        h('strong', { class: parts.amount.length >= 8 ? 'long-amount' : '' }, parts.amount),
        parts.extra ? h('span', null, parts.extra) : null,
        d.budgetUsd !== null
          ? h(
              'small',
              {
                class:
                  selected && cost.price.knownLower === d.budgetUsd && cost.price.state === 'confirmed'
                    ? 'wide-copy'
                    : '',
              },
              (d.limit ? '예산 상한 ' : '희망 예산 ') + usd(d.budgetUsd),
            )
          : null,
      ),
    ),
  );
}
function spendChange(choice: Plan, base: Plan) {
  if (!choice.pass || !base.pass) return '비교할 일정 없음';
  const change = difference(choice, base);
  if (change === null) return '차액 확인 필요';
  return change ? usd(Math.abs(change)) + (change > 0 ? ' 추가' : ' 절감') : '차이 없음';
}

export function planChanges(choice: Plan, base: Plan, info: Differences) {
  const isBase = choice.id === base.id;

  const moved = compareVisits(base, choice).moved;
  const compact = !!info.slot && !isBase;
  const currentRow = info.variants.find((r) => r.plan === choice);
  const sameVisits = info.variants.find(
    (r) =>
      r !== currentRow &&
      currentRow &&
      r.visits.length > 0 &&
      r.visits.length === currentRow.visits.length &&
      r.visits.every((v, i) => v.key === currentRow.visits[i]!.key),
  );
  const must = currentRow?.visits.filter((v) => v.stop.isMust).length ?? 0;
  const total = must + choice.missedMust.length;
  const commonKeys = new Set(info.common.map((v) => v.key));
  const transfer =
    !isBase &&
    currentRow?.visits.find(
      (v) =>
        commonKeys.has(v.key) &&
        v.stop.leg?.shuttle &&
        !info.variants.find((r) => r.plan === base)?.visits.find((b) => b.key === v.key)?.stop.leg?.shuttle,
    );
  const multiple = choice.days.length > 1;
  const changes = choice.days.flatMap((day) => {
    const before = base.days.find((d) => d.date === day.date);
    const added = day.stops.filter((stop) => !before?.activityIds.includes(stop.activityId));
    const lost = before?.stops.filter((stop) => !day.activityIds.includes(stop.activityId)) ?? [];
    const row = (label: string, stop: (typeof day.stops)[number]) =>
      h(
        'div',
        { class: 'switch-event', 'data-change': label },
        h('span', null, label),
        h(
          'time',
          null,
          multiple ? h('span', { class: 'block' }, DATE_SHORT[day.date]!.split('(')[0]) : null,
          toHHMM(stop.start),
        ),
        h(
          'strong',
          { title: activityTitle(stop.activityId) },
          compact && sessionTopics[stop.activityId]
            ? concise(shortVisit(stop), sessionTopics[stop.activityId]!)
            : compact
              ? shortVisit(stop)
              : activityTitle(stop.activityId),
        ),
        h('small', null, compact && stop.place.room ? stop.place.room : stopPlace(stop)),
      );
    return [
      ...added.filter((s) => !moved.some((m) => m.id === s.activityId)).map((stop) => row('추가', stop)),
      ...lost
        .filter((s) => !moved.some((m) => m.id === s.activityId))
        .map((stop) =>
          row(
            added.some((other) => other.start < stop.end && stop.start < other.end) ? '겹쳐 제외' : '제외',
            stop,
          ),
        ),
    ];
  });
  return h(
    'div',
    { class: 'pc-diff' + (compact ? ' compact-switch' : '') },
    h(
      'div',
      { class: 'switch-facts', 'aria-live': 'polite', 'aria-atomic': 'true' },
      h('h2', null, shortPass(choice) + ' 방문 일정'),
      info.variants.length === 1 && total
        ? h('span', { class: 'pc-counts' }, '필수 ' + must + '/' + total)
        : null,
      info.variants.length > 1
        ? h(
            'p',
            { class: isBase && choice.price.state === 'confirmed' ? 'wide-copy' : '' },
            isBase ? null : h('span', { class: 'wide-copy' }, '기준안 대비 '),
            h('strong', null, isBase ? priceText(choice.price) : spendChange(choice, base)),
          )
        : null,
    ),
    choice.missedMust.length
      ? h(
          'p',
          { class: 'switch-missed' },
          h('strong', null, '빠지는 필수 방문 '),
          choice.missedMust.map((m) => activityTitle(m.id)).join(' · '),
        )
      : null,
    changes,
    transfer
      ? h(
          'p',
          { class: 'transfer-notice' },
          multiple ? DATE_SHORT[transfer.date] + ' ' : '',
          toHHMM(transfer.stop.start),
          ' 방문 전 캠퍼스 간 이동 · 이동시간 확인 필요',
        )
      : null,
    compact && sameVisits && sameVisits.plan !== base && sameVisits.plan.label !== choice.label
      ? h('p', { class: 'pc-caption' }, shortPass(sameVisits.plan) + ' 안과 방문 일정이 같습니다.')
      : null,
    moved.map((m) =>
      h(
        'div',
        { class: 'switch-event' },
        h('span', null, '시간 변경'),
        h(
          'time',
          null,
          DATE_SHORT[m.before!.date] +
            ' ' +
            toHHMM(m.before!.start) +
            ' → ' +
            DATE_SHORT[m.after.date] +
            ' ' +
            toHHMM(m.after.start),
        ),
        h('strong', null, activityTitle(m.id)),
      ),
    ),
    !moved.length && !isBase && choice.pass && base.pass && !changes.length
      ? h('p', { class: 'pc-caption' }, '기준안과 방문 활동이 같습니다.')
      : null,
  );
}

function nav(path: string, label: string) {
  return h(
    'a',
    { class: 'btn btn-secondary', href: appHref(path), 'aria-label': label, 'data-link': true },
    label,
  );
}

export function pendingPlan() {
  const stored = savedPlan();
  return {
    title: '최종 방문안',
    node: h(
      'section',
      { class: 'wrap pc-page plan-pending' },
      h('p', { class: 'section-label' }, '최종 방문안'),
      h('h1', null, stored ? '방문 조건이 변경되었습니다.' : '아직 선택한 방문안이 없습니다.'),
      h(
        'p',
        null,
        stored
          ? '이전에 저장한 일정은 아래에서 확인할 수 있습니다.'
          : '추천 일정이나 패스별 일정을 확인한 후 방문안을 선택하면 이곳에 저장됩니다.',
      ),
      h(
        'div',
        { class: 'pc-actions' },
        h(
          'a',
          { class: 'btn btn-primary', href: appHref('/recommend'), 'data-link': true },
          '추천 방문안 보기',
        ),
        nav('/compare', '패스별 방문안 비교'),
      ),
      historyPanel(true),
    ),
  };
}

export function multiDayResult(
  trip: Trip,
  signature: string,
  ctx: ViewContext,
  final: boolean,
  firstView = false,
  picker?: HTMLElement,
) {
  const saved = getPassChoice();
  const stored = savedPlan();
  const survey = surveyRequest();
  const draft = getDraft();
  const originalPurpose = survey
    ? surveySummary()
    : getActiveSlot() !== 'own'
      ? [
          draft.productCategory && PRODUCT_LABELS[draft.productCategory],
          draft.counterpart && COUNTERPART_LABELS[draft.counterpart],
          '예시',
        ]
          .filter(Boolean)
          .join(' · ')
      : (draft.primaryNote ?? '');
  const purpose = trip.course ? [courseNames[trip.course], originalPurpose].filter(Boolean).join(' · ') : originalPurpose;
  const baseline = coursePreview(trip)!;
  const remembered = saved?.viewedFor === signature || saved?.confirmedFor === signature ? saved.key : null;
  const lookup = (id: string | null | undefined) => trip.plans.find((p) => p.id === id);
  let current = firstView
    ? baseline
    : ((final && saved?.previewFor !== signature && stored?.signature === signature
        ? lookup(stored.key)
        : lookup(remembered)) ??
      lookup(trip.decision.previewPlanId) ??
      lookup(trip.decision.compareIds[0]) ??
      trip.plans[0]!);
  if (
    final &&
    !(stored?.signature === signature && current.id === stored.key) &&
    (!current.pass ||
      current.id !== saved?.key ||
      (reviewOnly(trip, current) ? saved?.previewFor : saved?.confirmedFor) !== signature)
  )
    return pendingPlan();
  const comparing = !firstView && !final;
  const distinct = new Map<string, Plan>();
  for (const plan of trip.plans) {
    const { id, purchasePlanId: _group, ...details } = plan;
    const key = JSON.stringify(details);
    const prior = distinct.get(key);
    if (!prior || plan === baseline || (plan === current && prior !== baseline)) distinct.set(key, plan);
  }
  const plans = [...distinct.values()].sort((a, b) => Number(b === baseline) - Number(a === baseline));
  const info = compareSchedules(plans);
  const selectPlan = (p: Plan) => {
    setPassChoice(p.id, null, signature);
    render(p);
    if (window.matchMedia(phoneWidth).matches) {
      const diff = detail.querySelector<HTMLElement>('.pc-diff');
      if (diff && diff.getBoundingClientRect().bottom > window.innerHeight - 86) {
        // Keep the selected row, change summary and sticky action within reach.
        const active = table?.controls.querySelector('button[aria-pressed=true]');
        const top = active?.getBoundingClientRect().top ?? 0;
        window.scrollBy({
          top: Math.max(0, Math.min(top - 12, diff.getBoundingClientRect().bottom - window.innerHeight + 90)),
          behavior: 'instant',
        });
      }
    }
  };
  const table =
    comparing && plans.length > 1
      ? comparisonTable({
          info,
          baseline,
          budget: trip.decision.budgetUsd,
          recommendation: reviewOnly(trip, baseline) ? null : trip.recommendedPlanId,
          stored: stored?.signature === signature ? stored.key : null,
          onPick: selectPlan,
          price: (p) => priceParts(p.price),
          status: (p) => budgetLabel(p.price),
        })
      : null;
  const detail = h('section', { class: 'pc-selected' });

  const position = final ? fieldPosition(current.id) : null;
  const selectedStops = new Map<string, string>();
  if (position?.stop) selectedStops.set(position.day, position.stop);
  let activeDay = position?.day ?? '';
  function remember(day: string) {
    activeDay = day;
    if (final && window.matchMedia(phoneWidth).matches) {
      savePosition(current.id, day, selectedStops.get(day));
    }
  }
  function render(p: Plan) {
    current = p;
    const leadId = firstView ? leadVisit(p).lead?.activityId : undefined;
    if (!p.days.some((d) => d.date === activeDay))
      activeDay = (p.days.find((d) => d.stops.length) ?? p.days[0])?.date;
    const editConditions = () => {
      setStep(2);
      ctx.navigate('/brief');
    };
    function omissionLines() {
      const list = h('ul', { class: 'omitted-list' });
      const pages = listPages(list, 12, (entry: Plan['omitted'][number]) =>
        h('li', null,
          h('strong', null, activityTitle(entry.id)),
          h('p', null, entry.reasons.join(' ')),
        ),
      );
      pages.show(p.omitted, '');
      if (p.omitted.length <= 12) return list;
      const search = h('input', {
        type: 'search',
        placeholder: '기업명 또는 행사명 검색',
        'aria-label': '일정에서 빠진 활동 검색',
        oninput: () => {
          const query = search.value.trim().toLowerCase();
          const filtered = p.omitted.filter(({ id }) =>
            [activityTitle(id), sessionTopics[id]].join(' ').toLowerCase().includes(query),
          );
          pages.show(filtered, '검색 조건에 맞는 활동이 없습니다.');
        },
      });
      return h('div', { class: 'omitted-search' }, search, pages.status, list, pages.controls);
    }

    const feedback = h('p', { role: 'alert', class: 'portal-feedback' });
    const choose = async (event: Event) => {
      if (serverMode && getActiveSlot() === 'own') {
        const access = getAccess();
        if (!access || !survey) {
          feedback.textContent = '승인된 신청서와 방문 조건을 다시 확인하십시오.';
          return;
        }
        const control = event.currentTarget as HTMLButtonElement;
        if (control.disabled) return;
        control.disabled = true;
        feedback.textContent = '방문안을 저장하고 있습니다.';
        try {
          const { id } = await api<{ id: string }>('/plans', {
            applicationId: access.applicationId,
            version: access.version,
            request: trip.course ? { ...survey, course: trip.course } : survey,
            optionId: p.id,
          });
          if (!control.isConnected || getAccess() !== access) return;
          write('lastPlan', { id, signature, key: p.id });
        } catch (err) {
          feedback.textContent = errorText(err);
          control.disabled = false;
          return;
        }
      }
      const review = reviewOnly(trip, p);
      savePlan(trip, p, signature, review, costSummary(trip, p), purpose);
      if (imweb) recordPlan(survey, trip, p, costSummary(trip, p));
      openPlanDetail(p.id, signature, review);
      ctx.navigate('/plan');
    };
    detail.dataset.currentChoice = p.id;
    table?.controls
      .querySelectorAll('button')
      .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.passChoice === p.id)));
    const courseLabel = trip.course ? courseNames[trip.course] : '';
    const party = survey?.visitContext;
    const partyCost = party && party.partySize > 1 && p.price.confirmedUpper !== null &&
      !p.price.conditional && !p.price.unknown.length && p.price.knownLower === p.price.confirmedUpper
      ? party.partySize + '명 모두 같은 입장 조건일 때 추가 입장비 ' + usd(p.price.confirmedUpper * party.partySize) : '';
    const timeNotes = (survey?.blockedTimes ?? []).map(t => DATE_SHORT[t.date as keyof typeof DATE_SHORT] +
      ' · 기존 일정 ' + t.start + '–' + t.end);
    const dateStops = p.days.flatMap((d) => d.stops.map((s) => DATE_SHORT[d.date] + ' · ' + stopSummary(s)));
    const first = p.days.flatMap((d) => d.stops)[0];
    const photo = cesIntroduction.photo;
    detail.replaceChildren(
      final ? printPlan(p, {
        heading: planHeading(trip, p),
        company: survey ? draft.companyName : '',
        purpose,
        price: priceText(p.price),
        cost: costSummary(trip, p),
        registration: trip.registrationDate,
        priceSource: trip.priceEvidence.passSource,
        partyCost,
        checks: outstanding(trip, p),
        blocked: timeNotes,
      }) : '',
      final
        ? h(
            'section',
            { class: 'final-cover' },
            h(
              'div',
              { class: 'pc-selected-head' },
              h('h2', null, trip.course ? courseNames[trip.course] + ' · ' + p.label : p.label),
              h(
                'div',
                { class: 'final-price' },
                h('strong', null, priceText(p.price)),
                h('span', null, '1인 추가 입장비'),
                p.price.state !== 'confirmed' ? h('span', null, budgetLabel(p.price)) : null,
                trip.decision.budgetUsd !== null
                  ? h(
                      'span',
                      null,
                      (trip.decision.limit ? '상한 ' : '희망액 ') + usd(trip.decision.budgetUsd),
                    )
                  : null,
                p.withExternal
                  ? h(
                      'span',
                      null,
                      '외부 행사 포함 시 ' + priceText(p.withExternal) + ' · ' + budgetLabel(p.withExternal),
                    )
                  : null,
              ),
              first
                ? h(
                    'div',
                    { class: 'final-first' },
                    h('span', null, '첫 방문지 · ' + toHHMM(first.start)),
                    h('strong', null, visitName(first)),
                    h('p', null, stopPlace(first)),
                  )
                : null,
            ),
            !imweb && p.days.some((d) => d.stops.some((stop) => stopZone(stop) === 'lvcc-west'))
              ? h(
                  'figure',
                  { class: 'final-photo' },
                  h('img', { src: appHref('/assets/images/' + photo.file), alt: photo.alt }),
                  h('figcaption', null, photo.caption),
                )
              : null,
          )
        : firstView
          ? ''
          : (planChanges(p, baseline, info) ?? ''),
      partyCost ? note(partyCost) : '',
      party && party.totalBudgetUsd !== undefined && p.price.knownLower !== null &&
        party.totalBudgetUsd < p.price.knownLower * party.partySize
        ? note('일행의 입장 조건이 같다면 입장비만으로 전체 출장 예산을 초과합니다. 인원별 보유권과 예산을 확인하십시오.') : '',
      !final && survey ? (datesPanel(trip, ctx) ?? '') : '',
      !firstView && survey?.mode === 'manual' && planPrimaryStatus(p) === 'unmet'
        ? note('직접 지정한 활동으로 구성했습니다. 주목적에 맞는 방문은 확인되지 않았습니다.')
        : '',
      p.noExtraBenefit && !firstView && !final ? note('더 저렴한 안과 비교해 추가되는 방문이 없습니다.') : '',
      p.budgetAlternative ? note('예산에 맞추기 위해 일부 방문을 조정한 안입니다.') : '',
      p.preferenceReason && (survey?.preference || survey?.density) ? note(p.preferenceReason) : '',
      p.price.conditional
        ? note(p.pass?.options.find((o) => o.conditional)?.conditional ?? '할인 적용 조건을 확인해야 합니다.')
        : '',
      p.publicOverBy ? h('p', { class: 'price-warning' }, publicDifference(trip, p)) : '',
      p.pass?.pendingTrackIds?.length
        ? note(
            '개별 판매 상품이 확인되지 않은 발표입니다. ' +
              p.pass.pendingTrackIds.map(activityTitle).join(' · '),
          )
        : '',
      p.overBy === null && p.minimumOverBy
        ? note('최소 초과액 · ' + usd(p.minimumOverBy) + ' · 추가금 확인 필요')
        : '',
      p.price.state === 'over-limit' && p.overBy === null && !p.minimumOverBy
        ? note('상한 초과 · 추가금 확인 필요')
        : '',
      firstView &&
        trip.nextAction &&
        trip.externalTickets.length &&
        p.days.some((d) => d.stops.length) &&
        !trip.additionalOnly &&
        trip.primaryStatus !== 'unmet'
        ? h('p', { class: 'pc-caption' }, trip.nextAction)
        : '',
      ...[...new Set(p.review)]
        .filter(
          (reason) =>
            !((firstView || (comparing && !trip.recommendedPlanId && trip.recommendationState !== 'check-price')) &&
              trip.course && reason === trip.nextAction) &&
            !p.missedMust.some((m) => m.reason === reason) &&
            !(
              (reason === '추가 입장비가 절대 상한을 초과합니다.' &&
                p.price.state === 'over-limit' &&
                (p.overBy !== null || p.minimumOverBy === null)) ||
              (reason === '구매 조건과 추가 금액을 확인해야 합니다.' &&
                p.price.state === 'over-limit' &&
                p.overBy === null &&
                !p.minimumOverBy)
            ),
        )
        .map((reason) => h('p', { class: 'pc-caption' }, reason)),

      ...(p.overBy
        ? [
            h(
              'p',
              { class: 'price-warning' },
              (trip.decision.limit ? '예산 상한 초과 · ' : '희망액 초과 · ') + usd(p.overBy),
            ),
          ]
        : []),
      ...p.separateTickets.map((t) =>
        h(
          'p',
          { class: 'small' },
          DATE_SHORT[t.date] +
            ' · ' +
            t.label +
            ' · ' +
            (t.alreadyOwned
              ? '기구매 티켓 · 추가금 $0'
              : '별도 티켓 ' + usd(t.additional) + ' (출장 입장비에 포함)'),
        ),
      ),
      ...(p.pass?.alreadyPurchased?.length
        ? [h('p', { class: 'small' }, '보유 항목 · ' + p.pass.alreadyPurchased.join(', '))]
        : []),
      pendingNotice(trip, p) ?? '',
      !final && trip.discovery && planPrimaryStatus(p) === 'unmet'
        ? h('details', { class: 'discovery-more no-print', open: !p.days.some(d => d.stops.length) },
            h('summary', null, '둘러볼 만한 부스 ' + trip.discovery.picks.length + '곳 보기'),
            discoveryPanel(trip, ctx, !!survey))
        : '',
      p.objectives.some((o) => o.market || o.standard || o.requiredUse) ? scopeRows(p.objectives) : '',
      survey && !final ? (educationOptions(trip) ?? '') : '',
      firstView
        ? scheduleTitle(p, survey ? getDraft().companyName : '', nav('/booths', '기업·활동 수정'))
        : '',
      dayPicker(p, detail, activeDay, remember),
      ...p.days.map((d) =>
        h(
          'section',
          { 'aria-label': d.date, class: 'route-day' + (d.date === activeDay ? '' : ' phone-inactive') },
          h(
            'h2',
            null,
            h('strong', null, DATE_SHORT[d.date]),
            h(
              'span',
              null,
              d.availStart === '00:00' && d.availEnd === '23:59' ? '종일' : d.availStart + '–' + d.availEnd,
            ),
            h('small', null, imweb ? dayHours(d.date) + ' · 현지 시각' : '라스베이거스 현지 시각'),
          ),
          final && d.stops.some(stop => stop.movement?.status === 'unknown')
            ? note('이동시간 확인 필요 · 일정에 반영한 이동 여유는 실제 소요시간과 다를 수 있습니다.')
            : null,
          ...(survey?.blockedTimes ?? []).filter(t=>t.date===d.date).map(t=>
            h('p',{class:'visit-reserved'},'기존 일정 · '+t.start+'–'+t.end+'　추천에서 제외했습니다.')),
          d.stops.length
            ? itinerary(
                {
                  stops: d.stops,
                  lunch: d.lunch,
                  moves: d.stops.filter((s) => s.transition === 'cross-zone').length,
                },
                final,
                selectedStops.get(d.date) ?? leadId,
                (id) => {
                  selectedStops.set(d.date, id);
                  if (d.date === activeDay) remember(d.date);
                },
                firstView,
              )
            : h('p', null, '배정된 방문이 없습니다.'),
          d.stops.length && d.availEnd >= '16:00' && d.stops.at(-1)!.end < 13 * 60
            ? note('오후 1시 이후에 배정된 방문이 없습니다. 기존 약속과 이동 여유를 확인한 뒤 ‘기업·활동 수정’에서 방문지를 조정할 수 있습니다.')
            : null,
          d.lunchWarning ? h('p', null, d.lunchWarning) : null,
        ),
      ),
      ...(p.missedMust.length ? [h('h3', null, '빠진 필수 방문 ' + p.missedMust.length + '건')] : []),
      ...p.missedMust.map((m) => h('p', null, activityTitle(m.id) + ' · ' + m.reason)),
      ...(p.searchLimited
        ? [h('p', { class: 'small' }, '방문 후보가 많아 검토한 조합 중에서 제안합니다.')]
        : []),
      final
        ? phoneExport(
            itineraryText(
              p,
              planHeading(trip, p),
              costSummary(trip, p),
              trip.registrationDate,
              [...(courseLabel ? ['목적별 방문안 · ' + courseLabel] : []), ...timeNotes, ...(partyCost?[partyCost]:[]), ...outstanding(trip, p)],
            ),
          )
        : '',
      final ? note('입장권 구매와 좌석 예약, 기업 미팅은 별도 확인이 필요합니다.') : '',
      ...(p.pass
        ? [
            h(
              'details',
              { class: 'pc-disclosure' },
              h(
                'summary',
                null,
                firstView
                  ? '입장료 상세'
                  : comparing
                    ? concise('구매 항목과 금액', p.omitted.length ? '입장료와 제외된 일정' : '입장료 상세')
                    : '구매 항목과 금액',
              ),
              p.purchaseLabel ? h('p', null, p.purchaseLabel) : null,
              firstView ? note('행사 자료 확인일 ' + CES_DATASET.verifiedAt) : null,
              p.purchasePlanId === 'held-external'
                ? note('외부 행사 입장권입니다. CES 패스는 포함되지 않습니다.')
                : h(
                    'p',
                    null,
                    trip.registrationDate,
                    ' 등록 기준 · ',
                    sourceLink('공식 패스 가격', trip.priceEvidence.passSource),
                  ),
              p.pass.options.map((o) =>
                h('p', null, o.label, ' · ', moneyNode(o), o.conditional ? ' · ' + o.conditional : ''),
              ),
              comparing
                ? h(
                    'div',
                    { class: 'phone-only price-notes' },
                    trip.decision.budgetUsd !== null
                      ? h(
                          'p',
                          null,
                          trip.decision.limit ? '예산 상한 ' : '희망 예산 ',
                          usd(trip.decision.budgetUsd),
                        )
                      : null,
                    h('p', null, '행사 자료 확인일 ', CES_DATASET.verifiedAt),
                    p.omitted.length ? [h('strong', null, '일정에서 빠진 이유'), omissionLines()] : null,
                  )
                : null,
            ),
          ]
        : []),
      survey || p.objectives.some((o) => o.market) ? objectiveDetails(trip, p) : '',
      ...(p.omitted.length
        ? [
            h(
              'details',
              { class: 'pc-disclosure' + (comparing && p.pass ? ' wide-copy' : '') },
              h(
                'summary',
                null,
                '다른 방문 후보와 제외 사유',
              ),
              omissionLines(),
            ),
          ]
        : []),
      final && serverMode && survey && getActiveSlot() === 'own'
        ? h('p', { class: 'consult-intro no-print' },
            '방문할 기업이나 미팅 준비에 관해 BLT & Partners에 상담을 요청할 수 있습니다.')
        : '',
      serverMode && survey && getActiveSlot() === 'own' ? feedback : '',
      final
        ? h(
            'div',
            { class: 'pc-actions no-print' },
            serverMode && survey && getActiveSlot() === 'own'
              ? button('상담 신청', () => {
                  const saved = read<{ id: string; signature: string; key: string }>('lastPlan');
                  const matches = saved?.signature === signature && saved.key === p.id;
                  ctx.navigate(matches ? '/consult?plan=' + saved.id : '/consult');
                }, true)
              : null,
            demo()
              ? h(
                  'button',
                  {
                    type: 'button',
                    class: 'btn btn-primary',
                    onclick: () => {
                      setConsultPlan({
                        title: [planHeading(trip, p), courseLabel].filter(Boolean).join(' · '),
                        purchase: p.label,
                        cost: costSummary(trip, p),
                        stops: dateStops,
                        notes: [
                          ...outstanding(trip, p),
                          ...p.review,
                          ...p.days.flatMap((d) => d.stops.flatMap((st) => stopQuestions(st))),
                          ...p.missedMust.map((m) => activityTitle(m.id) + ' · ' + m.reason),
                        ],
                      });
                      ctx.navigate('/consult');
                    },
                  },
                  '상담 신청 체험',
                )
              : null,
            imweb ? contactLink() : null,
            nav('/compare', '패스 비교로 돌아가기'),
            h(
              'button',
              { type: 'button', class: 'btn btn-secondary', onclick: imweb ? printWidgetPlan : () => window.print() },
              '인쇄 / PDF 저장',
            ),
          )
        : h(
            'div',
            { class: 'pc-actions' },
            p.pass
              ? h(
                  'button',
                  {
                    class: 'btn btn-primary phone-confirm',
                    type: 'button',
                    onclick: choose,
                  },
                  actionLabel(trip, p),
                )
              : null,

            comparing &&
              p !== baseline &&
              trip.recommendedPlanId === baseline.id &&
              !reviewOnly(trip, baseline)
              ? button('추천안으로 돌아가기', () => {
                  selectPlan(baseline);
                  table?.controls.querySelector<HTMLButtonElement>('button[aria-pressed=true]')?.focus();
                })
              : null,
            firstView ? null : nav('/booths', '기업·활동 수정'),
            button('조건 수정', editConditions),
            survey || firstView
              ? button('목적 수정', () => {
                  setStep(1);
                  ctx.navigate(survey ? '/purpose' : '/brief');
                })
              : null,
            comparing && getActiveSlot() !== 'own' && (serverMode || demo())
              ? h(
                  'a',
                  { class: 'phone-only try-own', href: appHref('/apply'), 'data-link': true },
                  '내 방문 계획 신청',
                )
              : null,
          ),
    );
  }
  render(current);
  const title = final ? planHeading(trip, current) : firstView ? '추천 방문안' : '패스별 방문안 비교';
  if (!final) {
    const example = getActiveSlot() !== 'own';
    const hero = firstView
      ? proposalHeader(trip, baseline, {
          purpose: originalPurpose,
          recommended: baseline.id === trip.recommendedPlanId && !reviewOnly(trip, baseline),
          ...priceParts(baseline.price),
          compare: plans.length > 1,
        })
      : purchaseConclusion(trip, { info, purpose, baseline });
    return {
      title,
      node: h(
        'div',
        { class: firstView ? 'pass-report proposal-report' : 'pass-report' },
        hero,
        h(
          'div',
          {
            class:
              'wrap pc-page ' + (firstView ? 'pc-proposal' : table ? 'pc-compare' : 'pc-compare single-pass'),
          },
          picker,
          table?.node,
          detail,
          example
            ? h(
                'div',
                { class: 'example-foot no-print' + (comparing ? ' wide-copy' : '') },
                firstView && current.pass && !survey
                  ? null
                  : note(
                      '방문안 예시 · ' +
                        trip.registrationDate +
                        ' 등록 기준 · 행사 자료 ' +
                        CES_DATASET.verifiedAt,
                    ),
                serverMode || demo() ? nav('/apply', '내 방문 계획 신청') : null,
              )
            : null,
        ),
      ),
    };
  }
  return {
    title,
    navigation: reviewOnly(trip, current)
      ? h('ol', { class: 'stepper' }, plannerSteps('/plan', undefined, '검토 방문안'))
      : undefined,
    node: h(
      'section',
      { class: 'wrap pc-page pc-final' },
      h(
        'div',
        { class: 'plan-title' },
        h(
          'div',
          null,
          h('h1', null, title),
          purpose
            ? h('p', { class: 'ux-purpose' }, [survey ? getDraft().companyName : '', purpose].filter(Boolean).join(' · '))
            : null,
        ),
        getActiveSlot() !== 'own'
          ? h(
              'div',
              { class: 'ux-sample no-print' },
              serverMode || demo() ? h('a', { href: appHref('/apply'), 'data-link': true }, '내 방문 계획 신청') : null,
              h(
                'details',
                null,
                h('summary', null, '예시 조건'),
                note(
                  '방문안 예시 · ' +
                    trip.registrationDate +
                    ' 등록 기준 · 행사 자료 ' +
                    CES_DATASET.verifiedAt,
                ),
              ),
            )
          : null,
      ),
      detail,
      historyPanel(),
    ),
  };
}
