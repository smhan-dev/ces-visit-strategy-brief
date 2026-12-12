import { appHref } from '../base.js';
import { DATE_SHORT } from '../data/labels.js';
import { usd } from '../engine/format.js';
import type { PassPlanPrice } from '../engine/passPlans.js';
import { planCesTripFromDraft } from '../events/ces2027/trip.js';
import type { ViewContext } from '../router.js';
import { getPassChoice, setPassChoice, openPlanDetail } from '../store.js';
import { h } from './dom.js';
import { activityTitle, itinerary, stopSummary, type VisitPlan } from './visitItinerary.js';
import { isLocalDemo, setConsultPlan } from './consultation.js';
import { moneyNode } from './shared.js';

type Trip = NonNullable<ReturnType<typeof planCesTripFromDraft>['trip']>;
type Plan = Trip['plans'][number];

export function priceText(price: PassPlanPrice) {
  if (price.knownLower === null) return price.state === 'no-route' ? '일정 없음' : '금액 확인 필요';
  if (price.unknown.length)
    return usd(price.knownLower) + (price.conditional ? ' (조건부)' : '') + ' + 추가금 미확인';
  return usd(price.knownLower) + (price.conditional ? ' (조건부)' : '');
}

export function budgetLabel(price: PassPlanPrice) {
  return {
    confirmed: '금액 확인',
    unconfirmed: '가격·조건 확인 필요',
    unavailable: '구매 가능 여부 확인 필요',
    'over-limit': '예산 상한 초과',
    'over-target': '희망 예산 초과',
    'no-route': '방문 일정 없음',
  }[price.state];
}

export function reviewOnly(trip: Trip, plan: Plan) {
  return trip.decision.limit && plan.price.state !== 'confirmed';
}

export function actionLabel(trip: Trip, plan: Plan) {
  if (!reviewOnly(trip, plan)) return '이 방문안 선택';
  return plan.price.state === 'over-limit' ? '예산 초과 대안 자세히 보기' : '가격 미확인 대안 자세히 보기';
}

export function planHeading(trip: Trip, plan: Plan) {
  if (!reviewOnly(trip, plan)) return '최종 방문안';
  return plan.price.state === 'over-limit' ? '예산 초과 대안' : '가격 미확인 대안';
}

function purchaseName(p: Plan) {
  return p.pass?.options.find((o) => !o.unavailable)?.label ?? p.label;
}

export function costSummary(trip: Trip, plan: Plan) {
  const { budgetUsd, limit } = trip.decision;
  return [
    priceText(plan.price),
    budgetLabel(plan.price),
    budgetUsd === null ? '' : (limit ? '상한 ' : '희망 예산 ') + usd(budgetUsd),
    plan.withExternal
      ? '외부 행사 포함 시 ' + priceText(plan.withExternal) + ' · ' + budgetLabel(plan.withExternal)
      : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

export function outstanding(trip: Trip) {
  return [
    ...trip.pendingChecks.map((m) => m.reason),
    ...trip.externalTickets.map(
      (t) =>
        DATE_SHORT[t.date] +
        ' · ' +
        t.title +
        ' · ' +
        (t.owned ? '기구매' : '별도 티켓 ' + usd(t.additional)) +
        (t.approved ? ' · 자격 확보 입력' : ' · 입장 자격 확인 필요'),
    ),
  ];
}

export function pendingNotice(trip: Trip, p: Plan) {
  const checks = outstanding(trip);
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
          '외부 행사까지 참여할 경우의 입장비 · ',
          priceText(p.withExternal),
          ' · ',
          budgetLabel(p.withExternal),
        )
      : null,
  );
}

export function purchaseConclusion(trip: Trip) {
  const d = trip.decision;
  const lookup = (id: string) => trip.plans.find((p) => p.id === id)!;
  const selected = trip.recommendedPlanId ? lookup(trip.recommendedPlanId) : null;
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
  if (noRoute)
    title = hasMust ? '현재 조건에서 필수 방문을 배치할 수 없습니다.' : '방문할 기업이나 발표를 선택하십시오.';
  else if (!complete.length) title = '검토한 일정에서는 필수 방문을 모두 담지 못했습니다.';
  else if (d.limit && !d.fullWithinBudget)
    title = hasMust
      ? '예산 안에서 모든 필수 방문을 충족하는 안은 확인되지 않았습니다.'
      : '예산 안에서 가능한 방문안의 금액을 확인해야 합니다.';
  else if (trip.recommendationState === 'check-price') title = '구매 전 가격 확인이 필요합니다.';
  else if (selected) {
    const held = selected.pass?.options.some((o) => o.id === 'held-standard' || o.id === 'held-premium');
    if (selected.price.state === 'over-target')
      title = purchaseName(selected) + ' 이용 시 희망 예산을 초과합니다.';
    else if (held)
      title = selected.separateTickets.some((t) => !t.alreadyOwned)
        ? '보유 패스에 별도 티켓을 추가해야 합니다.'
        : '보유 패스로 방문할 수 있습니다.';
    else title = purchaseName(selected) + ' 구매를 권합니다.';
  } else title = '방문 조건을 확인하십시오.';
  const recovered = d.baseMissedGoals.filter((m) => options.some((p) => !p.missedMust.some((x) => x.id === m.id)));

  const lines = [
    ...new Set(
      options.map((p) => {
        const price =
          p.price.conditional && p.price.confirmedUpper !== null
            ? priceText(p.price) + ' / 일반 등록 ' + usd(p.price.confirmedUpper)
            : priceText(p.price);
        return purchaseName(p) + ' · ' + price + ' · ' + budgetLabel(p.price);
      }),
    ),
  ];
  return h(
    'section',
    { class: 'trip-answer', 'aria-label': '패스 구매 판단' },
    h('h2', null, title),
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
    lines.length
      ? h(
          'ul',
          null,
          lines.map((line) => h('li', null, line)),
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
              '추가금 합계가 ' + usd(check.maxAdditional) + ' 이하면 상한 안에서 이 일정을 이용할 수 있습니다.',
            )
          : null,
    ),
    d.limit && !d.fullWithinBudget && d.partialIds.length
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
}

export function multiDayResult(
  trip: Trip,
  dayPlan: Pick<VisitPlan, 'companyMatches' | 'visits'>,
  signature: string,
  ctx: ViewContext,
  final: boolean,
) {
  const saved = getPassChoice();
  const remembered = saved?.viewedFor === signature || saved?.confirmedFor === signature ? saved.key : null;
  const lookup = (id: string | null | undefined) => trip.plans.find((p) => p.id === id);
  let current =
    lookup(remembered) ??
    lookup(trip.decision.previewPlanId) ??
    lookup(trip.decision.compareIds[0]) ??
    trip.plans[0]!;
  if (
    final &&
    (!current.pass ||
      current.id !== saved?.key ||
      (reviewOnly(trip, current) ? saved?.previewFor : saved?.confirmedFor) !== signature)
  )
    return {
      title: '방문안 선택',
      node: h(
        'section',
        { class: 'wrap pc-page' },
        h('h1', null, '방문안을 선택하십시오'),
        nav('/compare', '패스별 방문안 비교'),
      ),
    };
  const controls = h('div', { class: 'pc-choices', 'aria-label': '비교할 구매안' });
  const detail = h('section', { class: 'pc-selected' });
  function nav(path: string, label: string) {
    return h('a', { class: 'btn btn-secondary', href: appHref(path), 'data-link': true }, label);
  }
  function render(p: Plan) {
    current = p;
    detail.dataset.currentChoice = p.id;
    controls
      .querySelectorAll('button')
      .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.passChoice === p.id)));
    const dateStops = p.days.flatMap((d) => d.stops.map((s) => DATE_SHORT[d.date] + ' · ' + stopSummary(s)));
    detail.replaceChildren(
      h('h2', null, (final && !reviewOnly(trip, p) ? '선택한 구매안 · ' : '현재 보는 안 · ') + p.label),
      h('p', null, '출장 전체 1인 추가 입장비 · ' + costSummary(trip, p)),
      ...(p.pass?.options ?? []).map((o) =>
        h('p', null, o.label, ' · ', moneyNode(o), o.conditional ? ' · ' + o.conditional : ''),
      ),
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
      ...p.days.map((d) =>
        h(
          'section',
          { 'aria-label': d.date },
          h('h2', null, DATE_SHORT[d.date] + ' · ' + d.availStart + '–' + d.availEnd),
          d.stops.length
            ? itinerary(
                dayPlan,
                {
                  stops: d.stops,
                  lunch: d.lunch,
                  moves: d.stops.filter((s) => s.transition === 'cross-zone').length,
                },
                final,
              )
            : h('p', null, '배정된 방문이 없습니다.'),
          d.lunchWarning ? h('p', null, d.lunchWarning) : null,
        ),
      ),
      h('p', null, '빠진 필수 방문 · ' + (p.missedMust.length ? p.missedMust.length + '건' : '없음')),
      ...p.missedMust.map((m) => h('p', null, activityTitle(m.id) + ' · ' + m.reason)),
      ...(p.searchLimited ? [h('p', { class: 'small' }, '방문 후보가 많아 검토한 조합 중에서 제안합니다.')] : []),
      final
        ? h(
            'div',
            { class: 'pc-actions no-print' },
            nav('/compare', '패스 비교로 돌아가기'),
            h(
              'button',
              { type: 'button', class: 'btn btn-secondary', onclick: () => window.print() },
              '인쇄 / PDF 저장',
            ),
            isLocalDemo()
              ? h(
                  'button',
                  {
                    type: 'button',
                    class: 'btn btn-primary',
                    onclick: () => {
                      setConsultPlan({
                        title: planHeading(trip, p),
                        purchase: p.label,
                        cost: costSummary(trip, p),
                        stops: dateStops,
                        notes: [
                          ...outstanding(trip),
                          ...p.missedMust.map((m) => activityTitle(m.id) + ' · ' + m.reason),
                        ],
                      });
                      ctx.navigate('/consult');
                    },
                  },
                  'BLT 상담 신청',
                )
              : null,
          )
        : h(
            'div',
            { class: 'pc-actions' },
            p.pass
              ? h(
                  'button',
                  {
                    class: 'btn btn-primary',
                    type: 'button',
                    onclick: () => {
                      openPlanDetail(p.id, signature, reviewOnly(trip, p));
                      ctx.navigate('/plan');
                    },
                  },
                  actionLabel(trip, p),
                )
              : null,
            nav('/booths', '기업·활동 수정'),
          ),
    );
  }
  if (!final)
    for (const p of trip.plans)
      controls.append(
        h(
          'button',
          {
            class: 'pc-choice',
            type: 'button',
            'data-pass-choice': p.id,
            onclick: () => {
              setPassChoice(p.id, null, signature);
              render(p);
            },
          },
          h('strong', null, p.label),
          h('span', null, priceText(p.price)),
          h('span', null, budgetLabel(p.price)),
          h(
            'span',
            null,
            (p.id.endsWith('/within-limit') ? '예산 내 대안 · ' : '') + '빠진 필수 ' + p.missedMust.length + '건',
          ),
        ),
      );
  render(current);
  const title = final ? planHeading(trip, current) : '패스별 방문안 비교';
  return {
    title,
    node: h(
      'section',
      { class: 'wrap pc-page' },
      h('h1', null, title),
      final ? null : purchaseConclusion(trip),
      controls,
      detail,
    ),
  };
}
