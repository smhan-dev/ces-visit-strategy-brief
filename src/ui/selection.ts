import { getActiveSlot, read, write, getDraft, resetCurrentPlan, saveDraft } from '../store.js';
import type { View } from '../router.js';
import { registrationToday } from '../config.js';
import { h } from './dom.js';
import { appHref } from '../base.js';
import { sourceLink } from './links.js';
import { receiptTracks } from '../events/ces2027/program.js';
import { isIsoDate } from '../engine/time.js';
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
  requestId?: string;
  registrationDate?: string;
  rows: {
    id: string;
    when: string;
    summary: string;
    url: string;
    evidence?: {
      companyId: string;
      text: string;
      section: string;
      source: string;
      checked?: string;
      market?: string;
    }[];
  }[];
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
export function savePlan(
  trip: Trip,
  p: Plan,
  signature: string,
  review: boolean,
  amount: string,
  purpose: string,
) {
  const next: Saved = {
    key: p.id,
    requestId: trip.requestId,
    registrationDate: trip.registrationDate,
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
        evidence: s.evidence.map((e) => ({ companyId: e.companyId, market: e.market, ...e.source })),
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
    v.registrationDate ? h('p', null, v.registrationDate, ' 등록 기준') : null,
    v.warnings.map((w) => h('p', null, w)),
    v.rows.map((r) =>
      h(
        'div',
        null,
        h('p', null, r.when, ' · ', r.summary, ' ', r.url ? sourceLink('원문', r.url) : null),
        r.evidence?.map((e) =>
          h(
            'p',
            { class: 'small' },
            e.market ? e.market + ' · ' : '',
            e.text,
            ' ',
            sourceLink(e.section, e.source),
            e.checked ? ' · ' + e.checked : '',
          ),
        ),
      ),
    ),
    v.version !== JSON.stringify(cesVersion)
      ? h('p', null, '행사 자료가 변경되었습니다. 현재 위치와 가격은 다시 확인하십시오.')
      : null,
    current && v.version === JSON.stringify(cesVersion)
      ? h('a', { href: appHref('/compare'), 'data-link': true }, '현재 조건의 방문안 비교')
      : null,
  );
}

// Check the original snapshot before a stored activity ID reaches the current catalogue.
export function withCurrentEdition(view: View): View {
  return (ctx) => {
    const slot = getActiveSlot();
    const version = JSON.stringify(cesVersion);
    const marker = 'edition.' + slot;
    const previous = savedPlan();
    const submitted =
      slot === 'own' || slot === 'visit-example' ? read<{ request?: { version?: unknown } }>('ces2027.answers.submitted')?.request : null;
    const cached = read<string>(marker);
    if (
      (!cached || cached === version) &&
      (!previous || previous.version === version) &&
      (!submitted || JSON.stringify(submitted.version) === version)
    ) {
      if (!cached) write(marker, version);
      return view(ctx);
    }
    const title = '행사 자료가 변경되었습니다.';
    const restart = () => {
      const draft = getDraft();
      const answers = read<Record<string, unknown>>('ces2027.answers');
      const sameEdition = [cached, previous?.version, submitted?.version].every(marker => {
        if (!marker) return true;
        try {
          const value = typeof marker === 'string' ? JSON.parse(marker) : marker;
          return value?.editionId === cesVersion.editionId;
        } catch { return false; }
      });
      const registrationDate = (pass: unknown, date: unknown) =>
        sameEdition && (pass === 'standard' || pass === 'premium') && typeof date === 'string' && isIsoDate(date)
          ? date : registrationToday();
      resetCurrentPlan(cesVersion.editionId);
      if (previous) write(key() + '.previous', previous);
      if (slot === 'own') {
        saveDraft({
          ...draft,
          targets: [],
          companyVisits: [],
          optionalCompanyVisits: [],
          excludedSessions: [],
          excludedBooths: [],
          heldPass: sameEdition ? draft.heldPass : 'none',
          ownedTracks: sameEdition ? receiptTracks(draft.ownedTracks) : [],
          ownedTickets: [],
          confirmedAccess: [],
          deniedAccess: [],
          registrationDate: registrationDate(draft.heldPass, draft.registrationDate),
        });
        if (answers)
          write('ces2027.answers', {
            ...answers,
            pass: sameEdition ? answers.pass : '',
            tracks: sameEdition ? receiptTracks(answers.tracks) : [],
            tickets: [],
            date: registrationDate(answers.pass, answers.date),
          });
      }
      write(marker, version);
      ctx.navigate(slot === 'visit-example' ? '/visit-example' : '/brief');
    };
    return {
      title,
      node: h(
        'section',
        { class: 'wrap pc-page plan-pending' },
        h('h1', null, title),
        h(
          'p',
          null,
          slot === 'own'
            ? '이전 일정과 금액은 저장 당시 기준입니다. 방문 조건과 확인 가능한 보유 트랙을 유지합니다. 활동, 별도 티켓과 승인 내역을 다시 확인하십시오.'
            : '이전 예시의 일정과 가격은 저장 당시 기준입니다. 새 자료로 예시를 다시 시작할 수 있습니다.',
        ),
        historyPanel(true),
        h(
          'button',
          { type: 'button', class: 'btn btn-primary', onclick: restart },
          slot === 'own' ? '최신 자료로 방문 조건 확인' : '최신 예시로 다시 시작',
        ),
      ),
    };
  };
}
