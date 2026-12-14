import { getActiveSlot, read, write } from '../store.js';
import { h } from './dom.js';
import { appHref } from '../base.js';
import { sourceLink } from './links.js';
import { cesVersion } from '../events/ces2027/request.js';
import type { Trip } from './refine.js';
import { DATE_SHORT } from '../data/labels.js';
import { activityTitle, stopSummary } from './visitItinerary.js';
type Plan = Trip['plans'][number];
type Saved = {
  key: string;
  signature: string;
  review: boolean;
  version: string;
  date: string;
  purpose: string;
  label: string;
  amount: string;
  warnings: string[];
  rows: { id: string; when: string; summary: string; url: string }[];
};
const key = () => 'itinerary.' + getActiveSlot();
// Hosted reloads may redirect /plan to /plan/ and lose history.state.
// Keep just the current day and stop in this tab, bound to the saved plan.
export function fieldPosition(plan: string) {
  const position = read<{ plan: string; day: string; stop: string }>(key() + '.position');
  return position?.plan === plan && typeof position.day === 'string' && typeof position.stop === 'string'
    ? position
    : null;
}

export function savePosition(plan: string, day: string, stop?: string) {
  write(key() + '.position', { plan, day, stop: stop ?? '' });
}

export function savedPlan() {
  const v = read<Saved>(key());
  return v && typeof v.label === 'string' && Array.isArray(v.rows) && Array.isArray(v.warnings) ? v : null;
}
export function savePlan(p: Plan, signature: string, review: boolean, amount: string, purpose: string) {
  const next: Saved = {
    key: p.id,
    signature,
    review,
    version: JSON.stringify(cesVersion),
    date: new Date().toISOString(),
    purpose,
    label: p.label,
    amount,
    warnings: [...p.review, ...p.missedMust.map((m) => activityTitle(m.id) + ' · ' + m.reason)],
    rows: p.days.flatMap((d) =>
      d.stops.map((s) => ({
        id: s.activityId,
        when: DATE_SHORT[d.date],
        summary:
          stopSummary(s) + (s.movement?.minutes == null && s.number > 1 ? ' · 이동시간 확인 필요' : ''),
        url: s.sources[0]?.url ?? '',
      })),
    ),
  };
  write(key() + '.position', null);
  const old = savedPlan();
  if (old && !old.review && review) {
    write(key() + '.review', next);
    return;
  }
  if (old && (old.key !== next.key || old.signature !== signature)) write(key() + '.previous', old);
  write(key(), next);
}
export function historyPanel(current = false) {
  const v = current ? savedPlan() : read<Saved>(key() + '.previous');
  if (!v || !Array.isArray(v.rows)) return null;
  return h(
    'details',
    { class: 'pc-disclosure no-print', open: current },
    h(
      'summary',
      null,
      (current ? '저장한 ' : '이전에 저장한 ') + (v.review ? '검토안' : '방문안') + ' · ' + v.label,
    ),
    h('p', null, v.purpose),
    h('p', null, v.amount),
    v.warnings.map((w) => h('p', null, w)),
    v.rows.map((r) => h('p', null, r.when, ' · ', r.summary, ' ', r.url ? sourceLink('원문', r.url) : null)),
    v.version !== JSON.stringify(cesVersion)
      ? h('p', null, '행사 자료가 변경되었습니다. 현재 위치와 가격은 다시 확인하십시오.')
      : null,
    current ? h('a', { href: appHref('/compare'), 'data-link': true }, '현재 조건의 방문안 비교') : null,
  );
}
