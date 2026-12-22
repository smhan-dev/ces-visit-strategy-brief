import { discoveryPanel } from './discovery.js';
import { useLabel } from './useLabels.js';
import { appHref } from '../base.js';
import { DATE_SHORT } from '../data/labels.js';
import { venueText } from '../engine/format.js';
import { CES_DATASET as ds } from '../events/ces2027/program.js';
import { cesChoices as c } from '../events/ces2027/choices.js';
import { CES_COMPANY_CATALOG } from '../events/ces2027/companyCatalog.js';
import { visitChoices } from '../events/ces2027/visits.js';
import { planCesRequest } from '../events/ces2027/firstPlan.js';
import { cesVersion, snapshotId } from '../events/ces2027/request.js';
import type { CourseId } from '../events/ces2027/courses.js';
import type { View, ViewContext } from '../router.js';
import { getActiveSlot, getDraft, saveDraft, read, write } from '../store.js';
import { h } from './dom.js';
import { button, choice, note, picks, restoreFocus, textInput, type Labels } from './input.js';
import { companyCards } from './companyCards.js';
import { commitDates, surveyRequest, surveySummary } from './survey.js';
import { activityTitle } from './visitItinerary.js';
import { sourceLink } from './links.js';
export type Trip = ReturnType<typeof planCesRequest>;
type Plan = Trip['plans'][number];
const labels: Labels = {
  investor: '투자자 접점',
  pitch: '피칭 기회',
  contract: '생산 위탁 고객',
  'co-develop': '공동 개발',
  license: '사용권 협의',
  meeting: '미팅 문의',
  other: '기타',
  ...c.topics,
  general: '산업 전반',
  ...Object.fromEntries(Object.entries(c.targets).map(([k, v]) => [k, v.label])),
};
const statuses: Labels = {
  scheduled: '일정 포함',
  limited: '추가 검토 필요',
  unplaced: '일정 미배정',
  check: '별도 확인 필요',
  'no-evidence': '근거 부족',
};
// The same booth may contain several registrations. Keep both identifiers.
const visitsById = new Map(
  CES_COMPANY_CATALOG.registrations.flatMap((c) => visitChoices(c.id)).map((v) => [v.id, v]),
);
const physicalId = (ref: string) => visitsById.get(ref)?.activityId ?? ref;
export function scopeRows(rows: Trip['objectives']) {
  return h(
    'section',
    { class: 'scope-rows', 'aria-label': '목적별 확인 범위' },
    rows
      .filter((r) => r.market || r.standard || r.requiredUse)
      .map((r) =>
        h(
          'div',
          null,
          h(
            'strong',
            null,
            [r.market, r.standard, useLabel(r.requiredUse), labels[r.target] ?? r.target]
              .filter(Boolean)
              .join(' · '),
          ),
          h('span', null, statuses[r.status]),
          r.status === 'scheduled' ? null : note(r.note),
        ),
      ),
  );
}

export function educationOptions(t: Trip) {
  const rows = t.checks.filter(
    (c) =>
      c.access.kind === 'separate-ticket' &&
      c.reasons.length &&
      !t.plans.some((p) => p.days.some((d) => d.activityIds.includes(c.id))),
  );
  if (!rows.length) return null;
  return h(
    'details',
    { class: 'pc-disclosure', open: !t.plans.length || (!!t.course && t.primaryStatus === 'unmet') },
    h('summary', null, '별도 유료 교육 ' + rows.length + '건'),
    rows.map((c) =>
      h(
        'p',
        null,
        c.timing.kind === 'fixed' ? DATE_SHORT[c.timing.date] + ' ' + c.timing.start + ' · ' : '',
        c.title,
        c.access.kind === 'separate-ticket' ? ' · $' + c.access.amount : '',
        ' · ',
        c.reasons.join(' '),
      ),
    ),
    h('a', { href: appHref('/booths'), 'data-link': true }, '교육 선택하기'),
  );
}

export function objectiveDetails(t: Trip, p?: Plan) {
  const rows = p?.objectives ?? t.objectives;
  const additionalOnly =
    rows.some((row) => row.rank > 1 && row.activityIds.length) &&
    !rows.some((row) => row.rank === 1 && row.activityIds.length);
  const related = t.goals.filter((g) => g.conditional.length);
  const pending = t.goals
    .flatMap((g) => g.direct)
    .filter((m) => !p?.days.some((d) => d.stops.some((s) => s.companyIds.includes(m.company.id))));
  return h(
    'div',
    { class: 'ux-more' },
    rows.length
      ? h(
          'details',
          { class: 'pc-disclosure', open: additionalOnly },
          h('summary', null, '목적별 추천 근거'),
          rows.map((r, i) =>
            h(
              'p',
              null,
              h(
                'strong',
                null,
                r.rank === 1 ? '주목적 · ' : '추가 목적 · ',
                [
                  r.market,
                  r.standard,
                  useLabel(r.requiredUse),
                  t.goals[i]?.categoryLabel ?? labels[r.target] ?? r.target,
                ]
                  .filter(Boolean)
                  .join(' · '),
              ),
              ' — ',
              statuses[r.status],
              h('br'),
              r.note,
            ),
          ),
        )
      : null,
    pending.length
      ? h(
          'details',
          { class: 'pc-disclosure', open: !p },
          h('summary', null, '일정에 넣지 못한 기업'),
          companyCards('추가 방문 검토', pending),
        )
      : null,
    related.length
      ? h(
          'details',
          { class: 'pc-disclosure', open: !p && !pending.length },
          h('summary', null, '추가 확인이 필요한 기업'),
          related.map((g) =>
            companyCards(
              [g.market, labels[g.target], g.standard, useLabel(g.requiredUse)].filter(Boolean).join(' · ') ||
                '거래 조건이나 역할을 먼저 확인하십시오.',
              g.conditional,
            ),
          ),
        )
      : null,
  );
}
export function datesPanel(t: Trip, ctx: ViewContext) {
  if (!t.suggestedDates.length) return null;
  return h(
    'section',
    { class: 'suggested-dates' },
    h('h2', null, '추천 방문일'),
    t.dateShortfall ? note('요청 일수보다 ' + t.dateShortfall + '일 적게 배정할 수 있습니다.') : null,
    t.suggestedDates.slice(0, 3).map((row) =>
      h(
        'div',
        { class: 'ux-summary' },
        h(
          'div',
          null,
          h('strong', null, row.dates.map((d) => DATE_SHORT[d]).join(' · ')),
          note(row.activityIds.slice(0, 2).map(activityTitle).join(' · ')),
        ),
        button('이 날짜로 다시 계산', () => {
          commitDates(row.dates);
          ctx.navigate('/recommend');
        }),
      ),
    ),
  );
}
export function missing(t: Trip, ctx: ViewContext) {
  const q = surveyRequest();
  const distribution =
    q?.primary.goal === 'distribute' && !t.goals.some((g) => g.rank === 1 && g.direct.length);
  const gap = distribution
    ? '판매 대행사를 확인할 근거가 부족합니다.'
    : t.goals.some((g) => g.direct.length && !g.activityIds.length)
      ? '기업은 확인했지만 방문 장소는 미확인입니다.'
      : '방문안을 구성하려면 확인이 필요합니다.';
  const unmet = distribution ? gap :
    q?.primary.goal === 'buy' || q?.primary.goal === 'supply'
      ? '해당 제품을 구매할 의사가 확인된 기업은 아직 찾지 못했습니다.'
      : t.goals.some(g => g.rank === 1 && g.direct.length && !g.activityIds.length)
        ? '목적에 맞는 기업은 확인했지만 공개 방문 장소는 미확인입니다.'
        : t.nextAction ?? '방문 날짜와 입장 조건을 확인하십시오.';
  const title = !t.discovery ? gap : t.discovery.outside ? '전시장 운영일과 시간을 확인하십시오.'
    : t.discovery.general ? 'CES 주요 전시 분야를 살펴보십시오.'
    : '관련 제품을 살펴볼 부스 ' + t.discovery.picks.length + '곳입니다.';
  const detail = distribution
    ? [q?.primary.markets?.join('·'), q?.primary.products?.map((k) => labels[k]).join('·')]
        .filter(Boolean)
        .join(' · ')
    : '';
  return {
    title,
    node: h(
      'div',
      { class: 'pass-report proposal-report' },
      h(
        'section',
        { class: 'trip-answer pass-verdict' },
        h(
          'div',
          { class: 'wrap verdict-layout' },
          h(
            'div',
            { class: 'verdict-text' },
            h(
              'div',
              { class: 'verdict-kicker' },
              '방문 조건 검토',
              h('span', null, detail || surveySummary()),
            ),
            h('h1', null, title),
            h('p', null, t.discovery ? unmet : t.nextAction ?? '방문 날짜와 입장 조건을 확인하십시오.'),
          ),
        ),
      ),
      h(
        'div',
        { class: 'wrap pc-page pc-proposal no-matches' },
        discoveryPanel(t, ctx, !!q),
        h('div', { class: 'matrix-heading' }, h('h2', null, '방문 조건 조정')),
        t.decision.baseMissedGoals.map((r) => h('p', null, activityTitle(r.id), ' · ', r.reason)),
        h(
          'div',
          { class: 'pc-actions' },
          button('방문 목적 수정', () => ctx.navigate('/purpose'), true),
          button('날짜·예산 수정', () => ctx.navigate('/brief')),
          button('방문지 수정', () => ctx.navigate('/booths')),
          h('a', { href: appHref('/program'), 'data-link': true }, '전체 일정 보기'),
        ),
        t.objectives.length > 1 || !distribution ? scopeRows(t.objectives) : null,
        educationOptions(t),
        objectiveDetails(t),
      ),
    ),
  };
}
export function excludedCompanies() {
  return read<string[]>('excluded.' + cesVersion.editionId) ?? [];
}
export const visitEditor: View = (ctx) => {
  const q = surveyRequest();
  if (!q) return { title: '방문 조건', node: button('방문 조건 입력', () => ctx.navigate('/brief'), true) };
  const draft = getDraft();
  let trip: Trip | undefined;
  try {
    const current = read<{key:string; id:CourseId}>('ces2027.course.' + getActiveSlot());
    const course = current?.key === snapshotId([cesVersion, q.requestId]) && current.id !== 'direct' &&
      q.mode !== 'manual' && ['industry','business','overview'].includes(current.id) ? current.id : undefined;
    trip = planCesRequest({...q, course});
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
  }
  const focus = new Set([
    ...(trip?.plans.flatMap((p) => p.days.flatMap((d) => d.activityIds)) ?? []),
    ...(trip?.checks.filter((c) => c.access.kind === 'separate-ticket').map((c) => c.id) ?? []),
    ...draft.targets.map((t) => physicalId(t.refId)),
    ...draft.excludedSessions,
  ]);
  const rows = ds.activities
    .map((a) => {
      const t = a.facts.timing;
      const names =
        a.type === 'booth'
          ? [...visitsById.values()]
              .filter((v) => v.activityId === a.id)
              .map((v) => ({ id: v.companyId, name: v.companyName, ref: v.id }))
          : [];
      const title = activityTitle(a.id);
      const place = venueText(a);
      return {
        a,
        title,
        place,
        names,
        when: t.kind === 'fixed' ? DATE_SHORT[t.date] + ' ' + t.start + '–' + t.end : '전시 부스',
        key: [title, place, ...names.map((n) => n.name)].join(' ').toLowerCase(),
      };
    })
    .sort((a, b) => Number(focus.has(b.a.id)) - Number(focus.has(a.a.id)));
  const result = h('div', { class: 'edit-list' });
  const query = h('input', {
    type: 'search',
    placeholder: '기업명, 부스 번호, 발표명',
    'aria-label': '방문지 검색',
    oninput: () => {
      limit = 15;
      draw();
    },
  });
  let limit = 15;
  const filterBar = h('div', { class: 'editor-tabs', role: 'group', 'aria-label': '방문지 유형' });
  let filter = 'all';
  for (const [id, label] of [
    ['all', '전체'],
    ['focus', '추천·지정'],
    ['booth', '부스'],
    ['session', '발표·행사'],
    ['out', '제외'],
  ] as const) {
    filterBar.append(
      h(
        'button',
        {
          type: 'button',
          'data-filter': id,
          onclick: () => {
            filter = id;
            limit = 15;
            draw();
          },
        },
        label,
      ),
    );
  }
  const mode = h('div');
  const windows = [...(q.externalWindows ?? [])];
  const exclusions = new Set(excludedCompanies());
  const update = () => {
    saveDraft(draft);
    if (!draft.targets.length) write('ces2027.manual', false);
    for (const w of [...windows]) {
      if (
        !draft.targets.some((t) => t.refId === w.activityId) ||
        !draft.confirmedAccess.includes(w.activityId)
      )
        windows.splice(windows.indexOf(w), 1);
    }
    write('ces2027.externalWindows', windows);
    write('excluded.' + cesVersion.editionId, [...exclusions]);
  };
  function draw() {
    mode.replaceChildren(
      ...(draft.targets.length
        ? [
            picks(
              'manual',
              { only: '직접 지정한 방문지만으로 일정 구성' },
              read<boolean>('ces2027.manual') ? ['only'] : [],
              (v) => write('ces2027.manual', !!v.length),
            ),
          ]
        : []),
    );
    for (const b of filterBar.querySelectorAll('button'))
      b.setAttribute('aria-pressed', String(filter === b.dataset.filter));
    const term = query.value.trim().toLowerCase();
    const shown = rows.filter((r) => {
      if (!r.key.includes(term)) return false;
      const excluded = draft.excludedSessions.includes(r.a.id) || r.names.some((n) => exclusions.has(n.id));
      if (filter === 'out') return excluded;
      if (filter === 'focus')
        return focus.has(r.a.id) || draft.targets.some((t) => physicalId(t.refId) === r.a.id);
      return filter === 'all' || (filter === 'booth' ? r.a.type === 'booth' : r.a.type !== 'booth');
    });
    result.replaceChildren(
      note('검색 결과 ' + shown.length + '건'),
      ...shown.slice(0, limit).map(({ a, title, when, place, names }) => {
        const targets = draft.targets.filter((t) => physicalId(t.refId) === a.id);
        const target = targets[0];
        const status = draft.excludedSessions.includes(a.id) ? 'out' : (target?.priority ?? '');
        function choose(v: string, refs = targets.map((t) => t.refId)) {
          draft.targets = draft.targets.filter((t) => physicalId(t.refId) !== a.id);
          draft.excludedSessions = draft.excludedSessions.filter((k) => k !== a.id);
          if (v === 'out') draft.excludedSessions.push(a.id);
          if (v === 'nice' || v === 'must') {
            for (const refId of refs.length ? refs : [a.id])
              draft.targets.push({ kind: a.type === 'booth' ? 'booth' : 'session', priority: v, refId });
            if (names.length && names.every((n) => exclusions.has(n.id)))
              names.forEach((n) => exclusions.delete(n.id));
          }
          update();
          restoreFocus(draw);
        }
        const companies = names.map((n) => {
          const excluded = exclusions.has(n.id);
          const action = excluded ? '제외 취소' : '기업 제외';
          function toggleExclusion() {
            if (excluded) exclusions.delete(n.id);
            else exclusions.add(n.id);
            if (!excluded && targets.some((t) => t.refId === n.ref)) {
              const remaining = targets.filter((t) => t.refId !== n.ref);
              choose(remaining.length ? status : '', remaining.map((t) => t.refId));
            } else if (names.every((n) => exclusions.has(n.id))) choose('');
            else {
              update();
              restoreFocus(draw);
            }
          }
          return h('div', { class: 'edit-company' + (excluded ? ' is-excluded' : '') },
            h('span', null, n.name),
            h('button', {
              class: 'text-action', type: 'button', id: 'exclude-' + n.ref,
              'aria-label': n.name + ' ' + action, onclick: toggleExclusion,
            }, action),
          );
        });
        const admission = a.facts.access;
        const time = a.facts.timing;
        const external = a.facts.program?.externalFee;
        const owned = q?.ownedTickets?.includes(a.id);
        const window = windows.find((w) => w.activityId === a.id);
        const canSetTime = external != null && !!target && owned && draft.confirmedAccess.includes(a.id);
        const canConfirm =
          ['invite-only', 'conditional'].includes(admission.kind) || !!a.facts.program?.conditions.length;
        return h(
          'article',
          { class: 'edit-row' },
          h(
            'div',
            null,
            note(when + ' · ' + place),
            h('h3', null, title),
            admission.kind === 'separate-ticket'
              ? note(owned ? '별도 교육권 보유' : '별도 유료 교육 · $' + admission.amount)
              : null,
            external != null
              ? note(
                  owned
                    ? '외부 행사 티켓 보유'
                    : '별도 외부 티켓 · $' + external + ' · 구매했다면 방문 조건에서 티켓을 선택하십시오.',
                )
              : null,
            names.length > 1
              ? note('여러 기업이 함께 쓰는 부스입니다. 방문 우선순위를 정한 뒤 기업을 지정할 수 있습니다.')
              : null,
            names.length > 1
              ? h('details', {
                  class: 'ux-expand',
                  open: document.getElementById('companies-' + a.id)?.hasAttribute('open') ||
                    (!!term && names.some((n) => n.name.toLowerCase().includes(term))) || filter === 'out',
                  id: 'companies-' + a.id,
                },
                h('summary', null, '참가 기업 ' + names.length + '곳'),
                h('div', { class: 'edit-companies' }, companies))
              : companies,
            h(
              'details',
              { class: 'edit-evidence' },
              h('summary', null, '입장 조건과 장소 확인'),
              a.facts.program ? note(a.facts.program.admission) : null,
              a.facts.sources.map((s) => sourceLink(s.label, s.url)),
              [
                ...new Map(
                  names
                    .flatMap((n) => visitsById.get(n.ref)?.sources ?? [])
                    .filter((s) => s.label.includes('도면') && !a.facts.sources.some((source) => source.url === s.url))
                    .map((s) => [s.url, s]),
                ).values(),
              ].map((s) => sourceLink(s.label, s.url)),
            ),
          ),
          h(
            'div',
            null,
            choice(
              'pick-' + a.id,
              '방문 우선순위',
              { nice: '가능하면 방문', must: '꼭 방문', out: '제외' },
              status,
              (v) => choose(v),
              '추천에 맡기기',
              false,
            ),
            names.length > 1 && target
              ? h(
                  'details',
                  { class: 'ux-expand', open: target.refId !== a.id ||
                    document.activeElement?.getAttribute('name') === 'occupant-' + a.id },
                  h(
                    'summary',
                    null,
                    target.refId === a.id ? '부스 전체 · 기업 지정' : '지정 기업 ' + targets.length + '곳',
                  ),
                  note('선택을 모두 해제하면 제외한 기업을 뺀 부스 전체를 방문합니다.'),
                  picks(
                    'occupant-' + a.id,
                    Object.fromEntries(
                      names.filter((n) => !exclusions.has(n.id)).map((n) => [n.ref, n.name]),
                    ),
                    targets.filter((t) => t.refId !== a.id).map((t) => t.refId),
                    (v) => choose(status, v),
                  ),
                )
              : null,
            canConfirm
              ? choice(
                  'access-' + a.id,
                  external != null ? '주최자 승인' : '별도 입장 자격',
                  { yes: '확보', no: '거절' },
                  draft.confirmedAccess.includes(a.id)
                    ? 'yes'
                    : draft.deniedAccess.includes(a.id)
                      ? 'no'
                      : '',
                  (v) => {
                    draft.confirmedAccess = draft.confirmedAccess.filter((k) => k !== a.id);
                    draft.deniedAccess = draft.deniedAccess.filter((k) => k !== a.id);
                    if (v === 'yes') draft.confirmedAccess.push(a.id);
                    if (v === 'no') draft.deniedAccess.push(a.id);
                    update();
                    if (external != null) restoreFocus(draw);
                  },
                  '미확인',
                  false,
                )
              : null,
            canSetTime && time.kind === 'fixed'
              ? h(
                  'div',
                  { class: 'external-time' },
                  note('참석 시간 · 라스베이거스 기준'),
                  (['start', 'end'] as const).map((k) =>
                    textInput(
                      k + '-' + a.id,
                      k === 'start' ? '시작' : '종료',
                      window?.[k] ?? time[k],
                      (value) => {
                        let row = windows.find((w) => w.activityId === a.id);
                        if (!row) {
                          row = { activityId: a.id, start: time.start, end: time.end };
                          windows.push(row);
                        }
                        row[k] = value;
                        update();
                      },
                      { type: 'time', min: time.start, max: time.end },
                    ),
                  ),
                )
              : null,
          ),
        );
      }),
      ...(shown.length > limit
        ? [
            button('더 보기', () => {
              limit += 20;
              draw();
            }),
          ]
        : []),
    );
  }
  draw();
  return {
    title: '방문지 수정',
    node: h(
      'section',
      { class: 'survey-wrap ux-form editor-screen' },
      h('h1', null, '방문지 수정'),
      note('원하는 방문지만 변경하면 일정과 비용을 다시 계산합니다.'),
      mode,
      query,
      filterBar,
      h(
        'div',
        { class: 'ux-form-actions' },
        button('직접 지정·제외 초기화', () => {
          draft.targets = [];
          draft.excludedSessions = [];
          exclusions.clear();
          windows.length = 0;
          update();
          draw();
        }),
        button('방문안 다시 계산', () => ctx.navigate('/recommend'), true),
      ),
      result,
    ),
  };
};
