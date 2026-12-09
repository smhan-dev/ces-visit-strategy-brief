import { appHref } from '../base.js';
import { DATE_SHORT } from '../data/labels.js';
import { usd } from '../engine/format.js';
import type { PassPlanPrice } from '../engine/passPlans.js';
import { planCesTripFromDraft } from '../events/ces2027/trip.js';
import type { ViewContext } from '../router.js';
import { getPassChoice, setPassChoice } from '../store.js';
import { h } from './dom.js';
import { activityTitle, itinerary, stopSummary, type VisitPlan } from './visitItinerary.js';
import { isLocalDemo, setConsultPlan } from './consultation.js';
import { moneyNode } from './shared.js';

type Trip = NonNullable<ReturnType<typeof planCesTripFromDraft>['trip']>;
type Plan = Trip['plans'][number];

export function priceText(price: PassPlanPrice) {
  if (price.knownLower === null) return price.state === 'no-route' ? '일정 없음' : '금액 확인 필요';
  if (price.unknown.length) return usd(price.knownLower) + ' + 추가금 미확인';
  return usd(price.knownLower) + (price.conditional ? ' (조건부)' : '');
}

export function purchaseConclusion(trip: Trip, limit: boolean) {
  const selected = trip.plans.find((p) => p.id === trip.recommendedPlanId);
  const compare = trip.plans.filter((p) => trip.decision.compareIds.includes(p.id));
  const requiredFees = trip.decision.unknownFees;
  const names = [
    ...new Set(
      compare.filter((p) => p.pass).map((p) => p.pass!.options.find((o) => !o.unavailable)?.label ?? p.label),
    ),
  ];
  const title =
    !trip.decision.fullWithinBudget && limit
      ? '예산 안에서 모든 필수 방문을 충족하는 안은 확인되지 않았습니다.'
      : !trip.decision.fullWithinBudget
        ? '모든 필수 방문을 함께 담을 수 있는 안은 확인되지 않았습니다.'
        : trip.recommendationState === 'check-price'
          ? names.join(' 또는 ') + '의 가격 확인이 필요합니다.'
          : selected
            ? selected.label +
              (selected.pass?.options.some((o) => o.id === 'held-standard' || o.id === 'held-premium')
                ? ' 사용을 권합니다.'
                : ' 구매안을 권합니다.')
            : '방문 조건을 확인하십시오.';
  const recovered =
    trip.decision.baseMissedGoals.filter((m) =>
      compare.some((p) => !p.missedMust.some((x) => x.id === m.id)),
    ) ?? [];
  const lines = [
    ...new Set(
      compare
        .filter((p) => p.pass)
        .map((p) => {
          const name = p.pass!.options.find((o) => !o.unavailable)?.label ?? p.label;
          return name + ' · ' + priceText(p.price);
        }),
    ),
  ];
  return h(
    'section',
    { class: 'trip-answer', 'aria-label': '패스 구매 판단' },
    h('h2', null, title),
    recovered.length
      ? h(
          'p',
          null,
          compare.length && compare.every((p) => !p.missedMust.length)
            ? recovered.map((m) => activityTitle(m.id)).join(', ') +
                ' 방문을 포함하려면 ' +
                names.join(' 또는 ') +
                ' 중에서 선택할 수 있습니다.'
            : '기본안에서 빠지는 필수 방문 · ' + recovered.map((m) => activityTitle(m.id)).join(', '),
        )
      : null,
    lines.length
      ? h(
          'ul',
          null,
          lines.map((line) => h('li', null, line)),
        )
      : null,
    !trip.decision.fullWithinBudget && limit
      ? trip.plans
          .filter((p) => trip.decision.fullPlanIds.includes(p.id))
          .map((p) =>
            h(
              'p',
              null,
              '필수 방문 충족 · ' +
                p.label +
                ' · ' +
                priceText(p.price) +
                (p.price.state === 'over-limit' ? ' · 상한 초과' : ' · 예산 충족 여부 미확인'),
            ),
          )
      : null,
    requiredFees.length
      ? h(
          'p',
          null,
          requiredFees.join(', ') +
            ' 확인이 필요합니다.' +
            (names.length > 1 ? ' 어느 쪽이 저렴한지는 아직 확정할 수 없습니다.' : ''),
        )
      : null,
  );
}

export function multiDayResult(
  trip: Trip,
  dayPlan: VisitPlan,
  signature: string,
  ctx: ViewContext,
  final: boolean,
) {
  const saved = getPassChoice();
  const remembered = saved?.viewedFor === signature || saved?.confirmedFor === signature ? saved.key : null;
  const lookup = (id: string | null | undefined) => trip.plans.find((p) => p.id === id);
  let current =
    lookup(remembered) ??
    lookup(trip.recommendedPlanId) ??
    lookup(trip.decision.compareIds[0]) ??
    trip.plans[0]!;
  if (final && (!current.pass || current.id !== saved?.key || saved?.confirmedFor !== signature))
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
      h('h2', null, (final ? '선택한 구매안 · ' : '현재 보는 안 · ') + p.label),
      h(
        'p',
        null,
        '출장 전체 1인 추가 입장비 · ' +
          priceText(p.price) +
          (p.price.state === 'over-limit' ? ' · 예산 상한 초과' : ''),
      ),
      ...(p.pass?.options ?? []).map((o) =>
        h('p', null, o.label, ' · ', moneyNode(o), o.conditional ? ' · ' + o.conditional : ''),
      ),
      ...p.separateTickets.map(t => h('p', {class:'small'}, DATE_SHORT[t.date]+' · '+t.label+' · '+
        (t.alreadyOwned?'기구매 티켓 · 추가금 $0':'별도 티켓 '+usd(t.additional)+' (출장 입장비에 포함)'))),
      ...(p.pass?.alreadyPurchased?.length ? [h('p', {class:'small'}, '보유 항목 · '+p.pass.alreadyPurchased.join(', '))] : []),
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
      ...(p.searchLimited
        ? [h('p', { class: 'small' }, '방문 후보가 많아 검토한 조합 중에서 제안합니다.')]
        : []),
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
                        title: '출장 방문안',
                        purchase: p.label,
                        cost: priceText(p.price),
                        stops: dateStops,
                        notes: p.missedMust.map((m) => m.reason),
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
                      setPassChoice(p.id, signature, signature);
                      ctx.navigate('/plan');
                    },
                  },
                  p.price.state === 'over-limit' ? '예산 초과 대안 자세히 보기' : '이 방문안 선택',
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
          h(
            'span',
            null,
            (p.id.endsWith('/within-limit') ? '예산 내 대안 · ' : '') +
              '빠진 필수 ' +
              p.missedMust.length +
              '건',
          ),
        ),
      );
  render(current);
  const title = final ? '최종 방문안' : '패스별 방문안 비교';
  return {
    title,
    node: h(
      'section',
      { class: 'wrap pc-page' },
      h('h1', null, title),
      final ? null : purchaseConclusion(trip, dayPlan.selection.brief.budgetPolicy === 'limit'),
      controls,
      detail,
    ),
  };
}
