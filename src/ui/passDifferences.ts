import { concise } from './phone.js';
import { sessionTopics } from '../events/ces2027/introduction.js';
import { DATE_SHORT } from '../data/labels.js';
import { usd } from '../engine/format.js';
import { toHHMM } from '../engine/time.js';
import type { Trip } from './refine.js';
import { h } from './dom.js';
import { visitName, stopPlace } from './visitItinerary.js';

export type ComparisonPlan = Trip['plans'][number];
type Day = ComparisonPlan['days'][number];
type Visit = Day['stops'][number];

function placements(plan: ComparisonPlan) {
  return plan.days.flatMap((day) =>
    day.stops.map((stop) => ({
      date: day.date,
      stop,
      // A changed appointment or different exhibitor at the same shared booth is a different visit.
      key: JSON.stringify([
        day.date,
        stop.activityId,
        stop.start,
        stop.end,
        stop.place.id,
        [...stop.companyIds].sort(),
      ]),
    })),
  );
}
type Placement = ReturnType<typeof placements>[number];

export function compareSchedules(plans: ComparisonPlan[]) {
  const rows = plans.map((p) => ({ plan: p, visits: placements(p) }));
  const keys = rows.map((r) => new Set(r.visits.map((v) => v.key)));
  const common = rows.length > 1 ? rows[0]!.visits.filter((v) => keys.every((set) => set.has(v.key))) : [];
  const shared = new Set(common.map((v) => v.key));
  const variants = rows.map((row) => ({ ...row, changes: row.visits.filter((v) => !shared.has(v.key)) }));
  const slot = variants[0]?.changes[0];
  const sameTime =
    rows.length > 1 &&
    slot &&
    variants.every(
      (v) =>
        v.changes.length === 1 &&
        v.changes[0]!.date === slot.date &&
        v.changes[0]!.stop.start === slot.stop.start &&
        v.changes[0]!.stop.timeKind === 'official',
    );
  const multipleDates = new Set(plans.flatMap((p) => p.days.map((day) => day.date))).size > 1;
  const identical = common.length > 0 && variants.every((v) => !v.changes.length);
  return { common, variants, multipleDates, identical, slot: sameTime ? slot : undefined };
}
export type Differences = ReturnType<typeof compareSchedules>;

export function exactPrice(p: ComparisonPlan) {
  const price = p.price;
  return p.pass && !price.conditional && !price.unknown.length && price.confirmedUpper === price.knownLower
    ? price.knownLower
    : null;
}
export function difference(p: ComparisonPlan, base: ComparisonPlan) {
  const n = exactPrice(p),
    b = exactPrice(base);
  return n === null || b === null ? null : Math.round((n - b) * 100) / 100;
}
export function shortPass(p: ComparisonPlan) {
  // Keep the complete product name on the purchase disclosure and schedule.
  return p.purchasePlanId === 'tracks' && p.label.split(' + ').length === 2
    ? p.label.split(': ')[0]!
    : p.label;
}
export function shortVisit(stop: Visit) {
  const title = visitName(stop);
  if (stop.place.booth) {
    const number = stop.place.booth.replace(/^#/, '');
    const label = title.endsWith(number) ? title.slice(0, -number.length).replace(/\s*#?$/, '') : title;
    return label.trim() || title;
  }
  const presenter = title.match(/, presented by ([^,]{1,28})$/i)?.[1];
  if (presenter) return presenter + ' 발표';
  return title.split(': ')[0] || title;
}
function when(v: Placement, multi: boolean) {
  return (multi ? DATE_SHORT[v.date] + ' ' : '') + toHHMM(v.stop.start);
}
function where(s: Visit) {
  if (s.place.booth) return stopPlace(s).replace(' 부스 #', ' #');
  if (s.place.room && s.place.building)
    return s.place.building.replace(/^LVCC,? /, '') + ' · ' + s.place.room;
  return stopPlace(s);
}
function visitLabel(v: Placement, multi: boolean) {
  return when(v, multi) + '  ' + shortVisit(v.stop);
}
function commonVisits(info: Differences) {
  if (!info.common.length) return null;
  const [first, ...rest] = info.common;
  const line = (v: Placement) => h('span', null, visitLabel(v, info.multipleDates), ' · ', where(v.stop));
  return h(
    'div',
    { class: 'shared-visits' },
    h('strong', { class: 'wide-copy' }, '패스를 바꿔도 같은 일정'),
    rest.length
      ? h(
          'details',
          null,
          h(
            'summary',
            null,
            concise(
              visitLabel(first!, info.multipleDates) + ' 외 ' + rest.length + '건',
              info.identical
                ? '모든 패스에서 같은 일정 ' + info.common.length + '건'
                : '패스를 바꿔도 유지되는 일정 ' + info.common.length + '건',
            ),
          ),
          info.common.map((v) => h('p', null, line(v))),
        )
      : [
          h('span', { class: 'wide-copy' }, line(first!)),
          h(
            'span',
            { class: 'phone-only same-time' },
            h('strong', null, visitLabel(first!, info.multipleDates)),
            first!.stop.place.booth
              ? ' 방문은 패스를 바꿔도 그대로입니다.'
              : ' 일정은 패스를 바꿔도 그대로입니다.',
          ),
        ],
  );
}
function representative(info: Differences, row: Differences['variants'][number]) {
  if (info.identical) return h('span', { class: 'row-visit' }, '동일한 일정');
  const visits = row.changes;
  const main = visits[0];
  if (!main) return h('span', { class: 'row-visit' }, row.visits.length ? '공통 일정만 포함' : '일정 없음');
  const full = visitName(main.stop);
  const title = shortVisit(main.stop);
  // Editorial short labels are tied to individual published sessions; retain their full titles in the itinerary.
  const plain = sessionTopics[main.stop.activityId];
  const collision = info.variants.some((v) =>
    v.changes.some((x) => x.stop.activityId !== main.stop.activityId && shortVisit(x.stop) === title),
  );
  return h(
    'span',
    { class: 'row-visit', title: full },
    h(
      'span',
      { class: 'visit-brief' },
      plain ? concise(collision ? full : title, plain) : collision ? full : title,
    ),
    visits.length > 1 ? h('b', null, ' 외 ' + (visits.length - 1) + '건') : null,
    h(
      'small',
      { class: info.slot ? 'slot-place' : '' },
      info.slot ? where(main.stop) : when(main, info.multipleDates),
    ),
  );
}
export function visitReason(info: Differences, base: ComparisonPlan, standardIncluded = false) {
  const visits = info.variants.find((v) => v.plan.id === base.id)?.visits ?? [];
  if (!visits.length) return '';
  const lead = visits.find((v) => v.stop.place.booth) ?? visits[0]!;
  const other = visits.find((v) => v !== lead);
  const subject = shortVisit(lead.stop);
  const more = other ? shortVisit(other.stop) : '';
  if (visits.length === 2 && subject.length + more.length < 62 && subject !== more) {
    if (subject.endsWith('부스') && more.endsWith('발표'))
      return (
        subject + '와 ' + more + (standardIncluded ? '에 별도 요금이 없습니다.' : ' 모두 이 안에 포함됩니다.')
      );
    return '방문 일정에 두 활동이 포함됩니다. ' + subject + ' · ' + more;
  }
  if (visits.length === 1) return '방문 예정 · ' + subject;
  return subject + ' 외 ' + (visits.length - 1) + '건을 포함한 일정입니다.';
}
export function commonTimeLabel(info: Differences) {
  if (!info.slot) return '';
  return when(info.slot, info.multipleDates) + ' 회차';
}

export interface TableInput {
  info: Differences;
  baseline: ComparisonPlan;
  recommendation: string | null;
  stored: string | null;
  budget: number | null;
  onPick: (p: ComparisonPlan) => void;
  price: (p: ComparisonPlan) => { amount: string; extra: string };
  status: (p: ComparisonPlan) => string;
}
export function comparisonTable({
  info,
  baseline,
  recommendation,
  stored,
  budget,
  onPick,
  price,
  status,
}: TableInput) {
  const controls = h('div', {
    class: 'pc-choices pass-rows',
    role: 'group',
    'aria-label': '패스별 방문 일정 보기',
  });
  const baseLabel =
    baseline.label.length < 20 && info.variants.filter((v) => v.plan.label === baseline.label).length === 1
      ? baseline.label + ' 대비'
      : '기준안 대비';
  const heading = commonTimeLabel(info) || (info.identical ? '방문 일정' : '달라지는 방문');
  const headers = h(
    'div',
    { class: 'pass-grid pass-columns', 'aria-hidden': 'true' },
    h('span', null, '패스'),
    h('span', null, '1인 추가 입장비'),
    h('span', null, baseLabel),
    h('span', null, heading),
  );
  for (const row of info.variants) {
    const p = row.plan;
    const name = info.variants.some(
      (v) => v.plan !== p && shortPass(v.plan) === shortPass(p) && v.plan.label !== p.label,
    )
      ? p.label
      : shortPass(p);
    const label = p.id === recommendation ? '추천' : '';
    const badges = [
      label,
      p.id === stored ? '저장한 안' : '',
      p.budgetAlternative ? '예산 내 대안' : '',
      p.id.includes('/conflict/') ? '필수 방문 교체' : '',
    ].filter(Boolean);
    const { amount, extra } = price(p);
    const delta = difference(p, baseline);
    const state = p.price.state === 'confirmed' ? (budget === null ? '' : '예산 이내') : status(p);
    const change = !p.pass
      ? '비교 불가'
      : p.id === baseline.id
        ? '기준안'
        : delta === null
          ? '차액 미정'
          : delta === 0
            ? '동일 금액'
            : (delta > 0 ? '+' : '−') + usd(Math.abs(delta));
    const required = row.visits.filter((v) => v.stop.isMust).length;
    const count = required + p.missedMust.length;
    const visits = representative(info, row);
    const button = h(
      'button',
      {
        type: 'button',
        class: 'pc-choice pass-grid pass-row',
        'data-reference': p.id === baseline.id ? 'yes' : 'no',
        'data-pass-choice': p.id,
        'aria-label': [
          ...badges,
          p.label,
          amount + extra,
          change,
          state,
          row.changes[0]
            ? [visitLabel(row.changes[0], info.multipleDates), sessionTopics[row.changes[0].stop.activityId]]
                .filter(Boolean)
                .join(' · ')
            : visits.textContent,
          count ? '필수 ' + required + '/' + count : '',
        ]
          .filter(Boolean)
          .join(' · '),
        onclick: () => onPick(p),
      },
      h(
        'span',
        { class: 'row-name' },
        h('span', { class: 'radio-mark', 'aria-hidden': 'true' }),
        h(
          'span',
          null,
          h(
            'strong',
            { class: 'full-pass-name' },
            name.includes(' + ')
              ? [
                  name.slice(0, name.indexOf(' + ')),
                  h(
                    'span',
                    { class: 'track-name' },
                    concise(name.slice(name.indexOf(' + ')), name.slice(name.indexOf(' + ') + 3) + ' 추가'),
                  ),
                ]
              : name,
          ),
          badges.length ? h('small', { class: 'row-note' }, badges.join(' · ')) : null,
        ),
      ),
      h(
        'span',
        { class: 'pc-price' },
        amount,
        extra
          ? h(
              'small',
              null,
              p.price.unknown.length
                ? concise(extra, ' + 추가 요금 미확인')
                : extra.trim().replace(/^· /, ''),
            )
          : null,
      ),
      h(
        'span',
        { class: 'row-delta' + (delta === null && state ? ' uncertain' : '') },
        h('span', { class: 'delta-value' + (p.id === baseline.id && p.pass ? ' wide-copy' : '') }, change),
        change && state && state !== amount
          ? h('small', { class: p.price.state === 'confirmed' ? 'wide-copy' : 'attention' }, state)
          : null,
      ),
      h(
        'span',
        { class: 'visit-cell' },
        visits,
        count
          ? h(
              'small',
              { class: 'pc-counts' + (p.missedMust.length ? ' attention' : '') },
              '필수 ' + required + '/' + count,
            )
          : null,
      ),
    );
    controls.append(button);
  }
  return {
    controls,
    node: h(
      'section',
      { class: 'pass-matrix', 'aria-labelledby': 'matrix-title' },
      h(
        'div',
        { class: 'matrix-heading' },
        h(
          'h2',
          { id: 'matrix-title' },
          concise(
            '패스별 차이',
            info.slot
              ? when(info.slot, info.multipleDates) + ' 발표 비교'
              : info.identical
                ? '패스별 입장료'
                : '패스별 일정 비교',
          ),
        ),
        h('span', null, concise('1인 기준 · 미국 달러', '1인 기준 · USD')),
      ),
      headers,
      controls,
      commonVisits(info),
    ),
  };
}
