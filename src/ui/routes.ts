import { DATA_VERIFIED_AT, EVENT } from '../config.js';
import { EXAMPLE_LABEL } from '../data/examples.js';
import { COUNTERPART_LABELS, DATE_LABELS, NEXT_STEP_LABELS, OUTCOME_LABELS, PRODUCT_LABELS, ROLE_LABELS, TOPIC_LABELS } from '../data/labels.js';
import { PRICING } from '../data/pricing.js';
import { SAMPLE_DATASET } from '../data/sample.js';
import { COMMON_SOURCES, DELEGATION_SOURCES, PASS_SOURCES } from '../data/sources.js';
import { activityLabel, usd, venueText } from '../engine/format.js';
import { buildMemo } from '../engine/memo.js';
import { planFromBrief } from '../engine/plan.js';
import { rangeText } from '../engine/time.js';
import type { Activity, Brief, CostBreakdown, CostRowStatus, PassOption, Recommendation, RouteOption, SourceRef } from '../engine/types.js';
import { validateAll } from '../engine/validate.js';
import { clearAll, getActiveSlot, getDraft, getUi, isSubmitted, loadExample, saveDraft, setActiveSlot, setStep, setUi } from '../store.js';
import { pruneDroppedPicks } from './booths.js';
import { sourceLink } from './links.js';
import type { View, ViewContext } from '../router.js';
import { h, srOnly, type Child } from './dom.js';
import { productTitle } from './layout.js';
import { appHref } from '../base.js';
import { mapLegend, renderMap } from './map.js';

const ds = SAMPLE_DATASET;
const act = (id: string): Activity => ds.activities.find((a) => a.id === id)!;

const STATUS_TEXT: Record<CostRowStatus, string> = {
  known: '확인',
  conditional: '조건부',
  unknown: '미확인',
  unestimated: '미산정',
  excluded: '미포함',
};

function sourceLinks(sources: SourceRef[], verifiedAt: string): HTMLElement {
  return h(
    'p',
    { class: 'sources' },
    sources.map((src, i) => [i > 0 ? ' · ' : '', sourceLink(src.label, src.url)]),
    h('span', { class: 'muted' }, ` (확인일 ${verifiedAt})`),
  );
}

function spendText(o: PassOption): string {
  if (o.unavailable) return '구매 불가(판매 기간 밖)';
  const unknown = o.spend.unknown.map((u) => `${u.label.replace(/ 트랙 추가금$/, '')} 추가금`.replace('Premium 업그레이드 정산 금액 추가금', '업그레이드 정산 금액'));
  const base = usd(o.spend.known);
  const tail = unknown.length ? ` + ${unknown.join(', ')} 미확인` : '';
  const cond = o.conditional ? ' (대표단 조건부)' : '';
  return `${base}${tail}${cond}`;
}

function accessText(a: Activity): string {
  const ac = a.facts.access;
  if (ac.kind === 'standard') return 'Standard로 입장';
  if (ac.kind === 'track') return `${ds.tracks.find((t) => t.id === ac.trackId)?.name ?? ac.trackId} 트랙 또는 Premium${a.facts.seating === 'first-come' ? ', 좌석 선착순' : ''}`;
  return '초청 전용';
}

function profileSummary(brief: Brief): HTMLElement {
  const targetText = (p: 'must' | 'nice') =>
    brief.targets
      .filter((t) => t.priority === p && t.kind !== 'meeting')
      .map((t) => {
        const a = ds.activities.find((x) => x.id === t.refId);
        return a ? activityLabel(a, ds) : t.refId;
      })
      .join(', ') || '없음';
  const meetings =
    brief.targets
      .filter((t) => t.kind === 'meeting')
      .map((t) => `${ds.companies.find((c) => c.id === t.refId)?.name ?? t.refId}(${t.priority === 'must' ? '필수' : '관심'})`)
      .join(', ') || '없음';
  const interests = [...brief.interests.map((t) => TOPIC_LABELS[t]), ...(brief.interestOther ? [`기타: ${brief.interestOther}`] : [])].join(', ') || '선택 안 함';
  const row = (k: string, v: string) => [h('dt', null, k), h('dd', null, v)];
  return h(
    'dl',
    { class: 'profile' },
    row('회사', brief.companyName || '이름 미입력'),
    row('우리 제품', `${PRODUCT_LABELS[brief.productCategory]}${brief.productName ? ` · ${brief.productName}` : ''}`),
    row('만날 상대·다음 단계', `${COUNTERPART_LABELS[brief.counterpart]} · ${NEXT_STEP_LABELS[brief.nextStep]}`),
    row('역할·성과', `${ROLE_LABELS[brief.role]} · ${OUTCOME_LABELS[brief.outcome]}`),
    row('관심 기술', interests),
    row('담은 부스·필수 발표', targetText('must')),
    row('관심 발표', targetText('nice')),
    row('미팅 희망', meetings),
    row('방문', `${DATE_LABELS[brief.date]} · 현지 ${brief.availStart}–${brief.availEnd}`),
    row(
      '패스 조건',
      `등록 예정 ${brief.registrationDate} · 보유 ${brief.heldPass === 'none' ? '없음' : brief.heldPass === 'standard' ? 'Standard' : 'Premium'} · 대표단 ${
        brief.delegation === 'none' ? '없음' : brief.delegation === 'reviewing' ? '검토 중' : '확보'
      }`,
    ),
    row('입장 예산', brief.budgetUsd === null ? '미정' : `${usd(brief.budgetUsd)} (1인)`),
  );
}

function emptyState(ctx: ViewContext, kind: 'none' | 'draft' | 'invalid', message?: string) {
  const title = kind === 'invalid' ? '입력에 확인할 항목이 있습니다.' : kind === 'draft' ? '작성 중인 브리프가 있습니다.' : '아직 비교할 브리프가 없습니다.';
  const body =
    message ??
    (kind === 'invalid'
      ? '조건을 수정하면 추천 루트를 다시 계산합니다.'
      : kind === 'draft'
        ? '3단계까지 입력하고 ‘부스 후보 보기’에서 부스를 고른 뒤 루트 비교로 오면 결과가 나타납니다.'
        : '회사 브리프를 작성하거나, 가상 모빌리티 팀 예시로 결과 화면을 먼저 볼 수 있습니다.');
  const node = h(
    'section',
    { class: 'band-paper page' },
    h(
      'div',
      { class: 'wrap narrow' },
      h('p', { class: 'kicker' }, '루트 비교'),
      h('h1', { class: 'page-title' }, title),
      h('p', { class: 'lead-sm' }, body),
      h(
        'div',
        { class: 'cta-row' },
        h(
          'a',
          {
            class: 'btn btn-primary',
            href: appHref('/brief'),
            onclick: (e: Event) => {
              e.preventDefault();
              ctx.navigate('/brief');
            },
          },
          kind === 'none' ? '우리 회사 루트 설계' : kind === 'draft' ? '이어서 작성' : '조건 수정',
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn-secondary',
            onclick: () => {
              loadExample();
              ctx.rerender({ focusMain: true });
            },
          },
          '모빌리티 팀 예시 보기',
        ),
      ),
    ),
  );
  return { title: `루트 비교 · ${productTitle()}`, node };
}

export const routesView: View = (ctx) => {
  const slot = getActiveSlot();
  let draft = getDraft(slot);
  if (!isSubmitted(slot)) {
    const started = draft.role !== '' || draft.interests.length > 0 || draft.targets.length > 0 || draft.companyName !== '';
    return emptyState(ctx, started ? 'draft' : 'none');
  }
  const v = validateAll(draft);
  if (!v.brief) return emptyState(ctx, 'invalid', v.errors.map((e) => e.message).join(' '));
  // 부스 발견과 같은 계산 경로: 발견 → 담은 부스 정리 → 루트 계산
  const plan = planFromBrief(v.brief);
  const { rec, selection } = plan;
  const brief = selection.brief;
  if (selection.dropped.length) {
    draft = pruneDroppedPicks(draft, selection.dropped.map((d) => d.activityId));
    saveDraft(draft, slot);
  }
  const ui = getUi();
  let option: RouteOption | null = rec.options.find((o) => o.id === ui.optionId) ?? rec.options[0] ?? null;
  let selectedStop: number | null = option && ui.stopNumber !== null && option.stops.some((s) => s.number === ui.stopNumber) ? ui.stopNumber : null;

  const editBrief = (e: Event) => {
    e.preventDefault();
    setStep(2);
    ctx.navigate('/brief');
  };

  /* ---------- 상단: 결론 ---------- */
  const header = h(
    'header',
    { class: 'result-head' },
    slot === 'example'
      ? h(
          'div',
          { class: 'notice no-print' },
          h('p', null, `${EXAMPLE_LABEL}입니다. 미리 만든 화면이 아니라 이 입력을 추천 엔진에 넣어 계산했습니다. ‘조건 수정’에서 목표를 바꿔 보세요.`),
          h(
            'button',
            {
              type: 'button',
              class: 'btn btn-secondary',
              onclick: () => {
                setActiveSlot('own');
                ctx.navigate('/brief');
              },
            },
            '내 회사로 새로 시작',
          ),
        )
      : null,
    h('p', { class: 'kicker' }, `추천 결과 · ${DATE_LABELS[brief.date]} · 현지 ${brief.availStart}–${brief.availEnd} · ${ROLE_LABELS[brief.role]} · ${OUTCOME_LABELS[brief.outcome]}`),
    h(
      'p',
      { class: 'muted small scope-line' },
      `지원 범위: CES 2027 1월 6일·7일 중 하루, 1인 기준 · ${ds.label}(확인일 ${DATA_VERIFIED_AT}) · 전체 일정·실시간 정보 아님`,
    ),
    h('h1', { class: 'verdict' }, rec.headline),
    h('p', { class: 'lead-sm verdict-reason' }, rec.reason),
    h(
      'div',
      { class: 'cta-row no-print' },
      h('a', { class: 'btn btn-secondary', href: appHref('/brief'), onclick: editBrief }, '조건 수정'),
      h(
        'button',
        {
          type: 'button',
          class: 'btn btn-text',
          onclick: () => {
            clearAll();
            ctx.rerender({ focusMain: true });
          },
        },
        '입력 지우기',
      ),
    ),
    h(
      'section',
      { class: 'selection-box', 'aria-label': '루트에 넣은 부스' },
      h(
        'p',
        null,
        h('strong', null, '담은 부스 '),
        selection.picked.length
          ? selection.picked.map((id) => activityLabel(act(id), ds)).join(', ')
          : plan.discovery.status === 'insufficient'
            ? '없음 — 검증된 후보 부족(세션 중심 루트)'
            : '없음',
        selection.excluded.length ? h('span', { class: 'muted' }, ` · 제외 ${selection.excluded.length}곳`) : null,
        ' ',
        h(
          'a',
          {
            class: 'btn-text no-print',
            href: appHref('/booths'),
            onclick: (e: Event) => {
              e.preventDefault();
              ctx.navigate('/booths');
            },
          },
          '부스 다시 고르기',
        ),
      ),
      selection.dropped.length ? h('p', { class: 'muted small' }, selection.dropped.map((d) => `${d.name}: ${d.reason}`).join(' ')) : null,
    ),
    h('details', { class: 'profile-box', open: false }, h('summary', null, '이 결과에 쓴 입력'), profileSummary(brief)),
    h('div', { class: 'print-only' }, profileSummary(brief)),
  );

  /* ---------- 충돌 ---------- */
  const conflictBox =
    rec.conflicts.length > 0
      ? h(
          'section',
          { class: 'conflicts', 'aria-labelledby': 'conf-h' },
          h('h2', { id: 'conf-h' }, rec.options.length ? '모두 담지 못한 필수 목표' : '충돌 원인과 완화할 조건'),
          h(
            'ul',
            null,
            rec.conflicts.map((c) => h('li', null, h('p', null, c.text), c.relax ? h('p', { class: 'relax' }, h('strong', null, '완화 조건 '), c.relax) : null)),
          ),
        )
      : null;

  /* ---------- 비교표 ---------- */
  const detailHost = h('div', { class: 'detail-host' });
  const compareRows: HTMLTableRowElement[] = [];

  const selectOption = (id: string, focus: boolean) => {
    const o = rec.options.find((x) => x.id === id);
    if (!o) return;
    option = o;
    selectedStop = null;
    setUi({ optionId: o.id, stopNumber: null });
    updateCompareSelection();
    renderDetail();
    if (focus) {
      const hd = detailHost.querySelector<HTMLElement>('#detail-h');
      hd?.focus({ preventScroll: true });
      hd?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
  };

  function updateCompareSelection() {
    for (const tr of compareRows) {
      const on = tr.dataset.option === option?.id;
      tr.classList.toggle('is-selected', on);
      const btn = tr.querySelector<HTMLButtonElement>('button.view-btn');
      if (btn) {
        btn.setAttribute('aria-pressed', String(on));
        btn.textContent = on ? '보는 중' : '이 루트 자세히';
      }
    }
  }

  const compare =
    rec.options.length > 0
      ? h(
          'section',
          { class: 'compare-section no-print', 'aria-labelledby': 'cmp-h' },
          h('h2', { id: 'cmp-h' }, rec.options.length > 1 ? '실질적으로 다른 안 비교' : '유효한 안'),
          h(
            'p',
            { class: 'muted' },
            rec.options.length > 1
              ? '관점별로 실제 차이가 있는 안만 나란히 놓았습니다. 같은 활동을 순서만 바꾼 안은 뺐습니다.'
              : '조건 안에서 실질적으로 다른 안이 하나뿐이라 하나만 보여줍니다.',
          ),
          h(
            'table',
            { class: 'compare' },
            h('caption', { class: 'sr-only' }, '안별 필수 목표 충족, 포기하는 활동, 필요 패스, 1인 비용, 장소 이동 횟수'),
            h(
              'thead',
              null,
              h(
                'tr',
                null,
                h('th', { scope: 'col' }, '안'),
                h('th', { scope: 'col' }, '필수 목표 충족'),
                h('th', { scope: 'col' }, '포기하는 활동'),
                h('th', { scope: 'col' }, '필요 패스'),
                h('th', { scope: 'col' }, '1인 비용(입장비)'),
                h('th', { scope: 'col', class: 'num-col' }, '장소 이동'),
                h('th', { scope: 'col' }, srOnly('보기')),
              ),
            ),
            h(
              'tbody',
              null,
              rec.options.map((o, i) => {
                const tr = h(
                  'tr',
                  { 'data-option': o.id },
                  h(
                    'th',
                    { scope: 'row', 'data-label': '안' },
                    h('span', { class: 'opt-title' }, o.title),
                    i === 0 && !o.isPartial ? h('span', { class: 'tag tag-rec' }, '추천') : null,
                    o.isPartial ? h('span', { class: 'tag tag-partial' }, '부분 충족 대안') : null,
                  ),
                  h(
                    'td',
                    { 'data-label': '필수 목표 충족' },
                    o.mustTotal === 0 ? '지정 없음' : h('span', null, h('span', { class: 'num' }, `${o.mustMet.length}/${o.mustTotal}`), o.isPartial ? ' · 일부 포기' : ' · 모두 충족'),
                  ),
                  h(
                    'td',
                    { 'data-label': '포기하는 활동' },
                    o.skipped.length === 0
                      ? '없음'
                      : h(
                          'ul',
                          { class: 'cell-list' },
                          o.skipped.slice(0, 3).map((sk) => h('li', { class: sk.isMust ? 'must-drop' : '' }, sk.label)),
                          o.skipped.length > 3 ? h('li', { class: 'muted' }, `외 ${o.skipped.length - 3}개`) : null,
                        ),
                  ),
                  h('td', { 'data-label': '필요 패스' }, o.pass.phrase),
                  h(
                    'td',
                    { 'data-label': '1인 비용(입장비)' },
                    h(
                      'ul',
                      { class: 'cell-list' },
                      o.pass.options.map((p) => h('li', null, h('span', { class: 'cell-k' }, `${p.label}: `), h('span', { class: 'num' }, spendText(p)))),
                    ),
                  ),
                  h(
                    'td',
                    { 'data-label': '장소 이동', class: 'num-col' },
                    h('span', { class: 'num' }, `${o.moves}회`),
                    h('span', { class: 'muted small block' }, `같은 홀 안 ${o.sameZoneMoves}회`),
                  ),
                  h(
                    'td',
                    { 'data-label': '보기' },
                    h(
                      'button',
                      { type: 'button', class: 'btn btn-secondary view-btn', 'aria-pressed': 'false', 'aria-label': `${o.title} 자세히 보기`, onclick: () => selectOption(o.id, true) },
                      '이 루트 자세히',
                    ),
                  ),
                );
                compareRows.push(tr);
                return tr;
              }),
            ),
          ),
        )
      : null;

  /* ---------- 상세 ---------- */
  const copyStatus = h('p', { class: 'copy-status', role: 'status', 'aria-live': 'polite' });

  function costCard(c: CostBreakdown, p: PassOption, idx: number, total: number): HTMLElement {
    return h(
      'article',
      { class: 'cost-card' },
      h('h4', null, total > 1 ? `선택지 ${String.fromCharCode(65 + idx)} · ${c.passLabel}` : c.passLabel),
      h(
        'p',
        { class: 'cost-list-price' },
        p.listPrice
          ? ['패스 정가 ', h('span', { class: 'num' }, usd(p.listPrice.known)), p.listPrice.unknown.length ? ' + 트랙 추가금 미확인' : '', option?.pass.tier ? ` · ${option.pass.tier.label}` : '']
          : '보유 패스 · 다시 청구하지 않음',
      ),
      h(
        'table',
        { class: 'cost-table' },
        h('caption', { class: 'sr-only' }, `${c.passLabel} 1인 비용 구성`),
        h('thead', null, h('tr', null, h('th', { scope: 'col' }, '항목'), h('th', { scope: 'col', class: 'num-col' }, '금액'), h('th', { scope: 'col' }, '상태'))),
        h(
          'tbody',
          null,
          c.rows.map((r) =>
            h(
              'tr',
              { class: `row-${r.status}` },
              h('th', { scope: 'row' }, r.label, h('span', { class: 'row-note' }, r.note)),
              h('td', { class: 'num-col num' }, r.amount === null ? '—' : usd(r.amount)),
              h('td', null, h('span', { class: `status status-${r.status}` }, STATUS_TEXT[r.status])),
            ),
          ),
        ),
      ),
      h('p', { class: 'subtotal' }, c.subtotalLabel),
      h('p', { class: `budget budget-${p.budget.status}` }, h('strong', null, '입장 예산 비교 '), p.budget.text),
      p.notes.length ? h('ul', { class: 'notes' }, p.notes.map((n) => h('li', null, n))) : null,
    );
  }

  function selectStop(n: number, from: 'list' | 'map') {
    selectedStop = n;
    if (option) setUi({ optionId: option.id, stopNumber: n });
    detailHost.querySelectorAll<HTMLElement>('.stop').forEach((li) => {
      const on = li.dataset.stop === String(n);
      li.classList.toggle('is-selected', on);
      li.querySelector('.stop-num')?.setAttribute('aria-pressed', String(on));
      const mark = li.querySelector<HTMLElement>('.sel-mark');
      if (mark) mark.hidden = !on;
    });
    detailHost.querySelectorAll<SVGGElement>('.pin').forEach((g) => {
      const on = g.dataset.stop === String(n);
      g.classList.toggle('is-selected', on);
      g.setAttribute('aria-pressed', String(on));
    });
    const stop = option?.stops.find((x) => x.number === n);
    const cap = detailHost.querySelector<HTMLElement>('.map-caption');
    if (stop && cap) {
      const a = act(stop.activityId);
      cap.textContent = `선택: ${n}번 ${activityLabel(a, ds)} · ${stop.timeKind === 'official' ? '공식' : '방문 제안'} ${rangeText(stop.start, stop.end)} · ${venueText(a)}`;
    }
    if (from === 'map' && window.matchMedia('(min-width: 960px)').matches) {
      detailHost.querySelector(`.stop[data-stop="${n}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  function timeline(o: RouteOption): HTMLElement {
    const items: HTMLElement[] = [];
    o.stops.forEach((st, i) => {
      if (o.lunch && o.lunch.start >= (o.stops[i - 1]?.end ?? 0) && o.lunch.end <= st.start) {
        items.push(h('li', { class: 'pause' }, h('span', { class: 'num' }, rangeText(o.lunch.start, o.lunch.end)), ' 점심·휴식 여유 (장소 미지정, 계획용)'));
      }
      const a = act(st.activityId);
      const company = ds.companies.filter((c) => a.facts.companyIds.includes(c.id));
      const prev = o.stops[i - 1];
      const prevZone = prev ? act(prev.activityId).facts.venue.zone : null;
      const transition =
        st.transition === 'start'
          ? null
          : st.transition === 'same-zone'
            ? `같은 홀 안 이동 · 계획용 여유 ${st.bufferBeforeMin}분`
            : `건물 이동 ${prevZone ? venueText(act(prev!.activityId)).split(' ')[0] : ''} → ${venueText(a).split(' ')[0]} · 계획용 여유 ${st.bufferBeforeMin}분`;
      const tags = [st.isMust ? '필수' : st.isNice ? '관심' : '추천 후보'];
      items.push(
        h(
          'li',
          { class: `stop${selectedStop === st.number ? ' is-selected' : ''}`, 'data-stop': st.number, id: `stop-${st.number}` },
          transition ? h('p', { class: `transition ${st.transition}` }, transition, srOnly(' (실제 소요 시간 아님)')) : null,
          h(
            'div',
            { class: 'stop-head' },
            h(
              'button',
              {
                type: 'button',
                class: 'stop-num',
                'aria-pressed': String(selectedStop === st.number),
                'aria-label': `${st.number}번 정차지를 지도에서 표시`,
                onclick: () => selectStop(st.number, 'list'),
              },
              String(st.number),
            ),
            h(
              'div',
              { class: 'stop-headtext' },
              h(
                'p',
                { class: 'stop-time' },
                h('span', { class: `time-kind ${st.timeKind}` }, st.timeKind === 'official' ? '공식 시각' : '방문 제안'),
                h('span', { class: 'num' }, rangeText(st.start, st.end)),
                st.timeKind === 'proposed' ? h('span', { class: 'muted small' }, ' 공식 운영시간 아님') : null,
              ),
              h('h4', { class: 'stop-title' }, a.type === 'booth' ? activityLabel(a, ds) : a.facts.title, ' ', h('span', { class: `tag tag-${tags[0] === '필수' ? 'must' : 'soft'}` }, tags[0])),
              h('p', { class: 'stop-venue' }, venueText(a), ' · ', accessText(a)),
              h('p', { class: 'sel-mark', hidden: selectedStop !== st.number }, '지도에서 선택됨'),
            ),
          ),
          h(
            'dl',
            { class: 'stop-body' },
            h('dt', null, '기업'),
            h('dd', null, company.length ? company.map((c) => `${c.name}: ${c.intro}`).join(' ') : a.facts.descriptionKo),
            company.length ? [h('dt', null, '내용'), h('dd', null, a.facts.descriptionKo)] : null,
            h('dt', null, '추천 이유'),
            h('dd', null, st.reasons.join(' ') || '관심 주제와 일정이 맞는 활동입니다.'),
            h('dt', null, '현장 질문'),
            h('dd', { class: 'question' }, st.question),
            st.meetingNote ? [h('dt', null, '미팅'), h('dd', null, st.meetingNote)] : null,
            h('dt', null, '출처'),
            h('dd', null, sourceLinks(a.facts.sources, a.facts.verifiedAt)),
          ),
        ),
      );
    });
    if (o.lunch && o.stops.length && o.lunch.start >= o.stops[o.stops.length - 1]!.end) {
      items.push(h('li', { class: 'pause' }, h('span', { class: 'num' }, rangeText(o.lunch.start, o.lunch.end)), ' 점심·휴식 여유 (장소 미지정, 계획용)'));
    }
    return h('ol', { class: 'timeline' }, items);
  }

  function renderDetail() {
    if (!option) {
      detailHost.replaceChildren();
      return;
    }
    const o = option;
    const memo = buildMemo(brief, rec, o, ds);
    const copyMemo = async () => {
      let ok = false;
      try {
        await navigator.clipboard.writeText(memo);
        ok = true;
      } catch {
        const ta = h('textarea', { class: 'copy-buffer', readonly: true }) as HTMLTextAreaElement;
        ta.value = memo;
        document.body.appendChild(ta);
        ta.select();
        try {
          ok = document.execCommand('copy');
        } catch {
          ok = false;
        }
        ta.remove();
      }
      if (ok) copyStatus.textContent = '미팅 준비 메모를 클립보드에 복사했습니다. 요청이 접수되거나 미팅이 잡힌 것은 아닙니다.';
      else {
        copyStatus.textContent = '이 브라우저에서 자동 복사를 막았습니다. 아래 메모를 직접 선택해 복사하세요.';
        fallback.hidden = false;
        fallbackArea.focus();
        fallbackArea.select();
      }
    };
    const fallbackArea = h('textarea', { class: 'memo-text', rows: 12, readonly: true, 'aria-label': '미팅 준비 메모' }) as HTMLTextAreaElement;
    fallbackArea.value = memo;
    const fallback = h('div', { class: 'memo-fallback', hidden: true }, fallbackArea);

    const mapCaption = h('p', { class: 'map-caption', 'aria-live': 'polite' }, '핀이나 시간표 번호를 누르면 서로 같은 정차지를 표시합니다.');
    const map = renderMap(o, (n) => selectStop(n, 'map'));
    const prem = o.pass.options.find((x) => x.id === 'premium');

    detailHost.replaceChildren(
      h(
        'section',
        { class: 'detail', 'aria-labelledby': 'detail-h', 'data-option': o.id },
        h('p', { class: 'kicker' }, '선택한 안'),
        h('h2', { id: 'detail-h', tabindex: '-1' }, `${o.title} 자세히`, o.isPartial ? h('span', { class: 'tag tag-partial' }, '부분 충족 대안') : null),
        h('p', { class: 'judgment' }, o.judgment),
        o.lunchWarning ? h('p', { class: 'warn' }, o.lunchWarning) : null,
        h(
          'section',
          { class: 'cost-block', 'aria-labelledby': 'cost-h' },
          h('h3', { id: 'cost-h' }, '1인 비용 구성'),
          h('p', { class: 'muted small' }, '입장비만 예산과 비교합니다. 항공·숙박·서비스 수수료는 포함하지 않습니다.'),
          h('div', { class: `cost-grid n${o.costs.length}` }, o.costs.map((c, i) => costCard(c, o.pass.options[i]!, i, o.costs.length))),
          o.pass.breakEvenAddonUsd !== null && prem
            ? h(
                'p',
                { class: 'break-even' },
                `입장비만 놓고 보면, 트랙 추가금 합계가 ${usd(o.pass.breakEvenAddonUsd)} 이상일 때 Premium(${usd(prem.spend.known)}) 쪽이 같거나 낮습니다. 추가금이 확인되기 전에는 어느 쪽이 싸다고 단정하지 않습니다.`,
              )
            : null,
        ),
        h(
          'div',
          { class: 'detail-grid' },
          h('section', { class: 'timeline-col', 'aria-labelledby': 'tl-h' }, h('h3', { id: 'tl-h' }, '시간표'), h('p', { class: 'muted small' }, `${EVENT.timezoneLabel}`), timeline(o)),
          h(
            'section',
            { class: 'map-col', 'aria-labelledby': 'map-h' },
            h('h3', { id: 'map-h' }, '동선 개략도'),
            h('p', { class: 'muted small' }, '비축척 도식입니다. 핀 위치는 구역 구분용이며 실제 거리·통로·도보 시간이 아닙니다.'),
            map,
            mapLegend(),
            mapCaption,
            h('h4', { class: 'route-text-h' }, '텍스트 동선'),
            h('ol', { class: 'route-text' }, o.routeText.map((t) => h('li', null, t.replace(/^\d+\.\s*/, '')))),
            h(
              'p',
              { class: 'small' },
              '정확한 길찾기는 ',
              sourceLink('CES 공식 지도(LVCC Campus)', EVENT.officialMapUrl),
              '를 확인하세요.',
            ),
          ),
        ),
        h(
          'div',
          { class: 'detail-actions no-print' },
          h('button', { type: 'button', class: 'btn btn-primary', onclick: copyMemo }, '미팅 준비 메모 복사'),
          h('button', { type: 'button', class: 'btn btn-secondary', onclick: () => window.print() }, '이 안 인쇄 / PDF 저장'),
          copyStatus,
        ),
        fallback,
        h(
          'div',
          { class: 'two-col detail-lists' },
          h(
            'section',
            { 'aria-labelledby': 'skip-h' },
            h('h3', { id: 'skip-h' }, '포기하는 활동'),
            o.skipped.length === 0
              ? h('p', null, '이 안에서 포기하는 지정 목표나 추천 후보가 없습니다.')
              : h('ul', { class: 'plain-list' }, o.skipped.map((sk) => h('li', { class: sk.isMust ? 'must-drop' : '' }, h('strong', null, sk.label), h('span', { class: 'block muted' }, sk.reason)))),
          ),
          h(
            'section',
            { class: 'no-print', 'aria-labelledby': 'extra-h' },
            h('h3', { id: 'extra-h' }, '같은 날 다른 선택지'),
            o.extras.length === 0
              ? h('p', null, '이 날 표본에서 더 고를 활동이 없습니다.')
              : h(
                  'ul',
                  { class: 'plain-list' },
                  o.extras.map((x) => h('li', null, h('strong', null, x.label), ` · ${x.relation}`, h('span', { class: 'block muted' }, x.note))),
                ),
          ),
        ),
        h(
          'section',
          { class: 'unverified', 'aria-labelledby': 'unv-h' },
          h('h3', { id: 'unv-h' }, '미확인 항목'),
          h('ul', { class: 'plain-list' }, o.unverified.map((u) => h('li', null, u))),
        ),
        routeSources(o, brief),
      ),
    );
    if (selectedStop !== null) selectStop(selectedStop, 'list');
  }

  /* ---------- 하단: 제외·확인 필요·출처 ---------- */
  const exclusions = rec.exclusions.filter((e) => e.isTarget || !e.codes.includes('other-day'));
  const lower = h(
    'div',
    { class: 'lower' },
    h(
      'div',
      { class: 'two-col no-print' },
      h(
        'section',
        { 'aria-labelledby': 'ex-h' },
        h('h2', { id: 'ex-h' }, '일정에서 제외한 활동'),
        exclusions.length === 0
          ? h('p', null, '자격·시간 때문에 제외한 활동이 없습니다.')
          : h(
              'ul',
              { class: 'plain-list' },
              exclusions.map((e) =>
                h('li', null, h('strong', null, activityLabel(act(e.activityId), ds), e.priority ? ` (${e.priority === 'must' ? '필수' : '관심'})` : ''), h('span', { class: 'block muted' }, e.reasons.join(' '))),
              ),
            ),
      ),
      h(
        'section',
        { 'aria-labelledby': 'nc-h' },
        h('h2', { id: 'nc-h' }, '확인 필요'),
        rec.needsCheck.length === 0 && rec.meetings.length === 0
          ? h('p', null, '추가로 확인할 항목이 없습니다.')
          : h(
              'ul',
              { class: 'plain-list' },
              rec.needsCheck.map((n) => h('li', null, h('strong', null, n.label), h('span', { class: 'block muted' }, n.text))),
              rec.meetings.map((m) =>
                h(
                  'li',
                  null,
                  h('strong', null, `${m.companyName} 담당팀 미팅 희망(${m.priority === 'must' ? '필수' : '관심'})`),
                  h('span', { class: 'block muted' }, `${m.text}${m.inRouteStopNumber ? ` 추천 루트 ${m.inRouteStopNumber}번에서 공식 문의 경로를 확인하세요.` : ''}`),
                ),
              ),
            ),
      ),
    ),
    h(
      'section',
      { class: 'basis no-print', 'aria-labelledby': 'basis-h' },
      h('h2', { id: 'basis-h' }, '계획 가정과 출처'),
      h('ul', { class: 'plain-list' }, rec.assumptions.map((t) => h('li', null, t))),
      h(
        'p',
        null,
        `패스 정가: ${PRICING.tiers.map((t) => `${t.from ? `${t.from}~` : ''}${t.until}${t.from ? '' : '까지'} Standard ${usd(t.standard)} / Premium ${usd(t.premium)}`).join(', ')}. 개별 트랙 단가는 확인하지 못했습니다. 대표단 혜택은 초청 확보와 전용 경로 이용을 가정할 때만 조건부로 반영합니다.`,
      ),
      h(
        'ul',
        { class: 'source-list' },
        [...COMMON_SOURCES, ...DELEGATION_SOURCES.filter((d) => !COMMON_SOURCES.includes(d))].map((src) => h('li', null, sourceLink(src.label, src.url))),
      ),
      h('p', { class: 'muted small' }, `데이터 확인일 ${DATA_VERIFIED_AT} · 패스 필터만으로 개별 초청·좌석을 보장하지 않습니다.`),
    ),
  );

  const node = h(
    'section',
    { class: 'band-paper page results', 'data-status': rec.status },
    h('div', { class: 'wrap' }, header, conflictBox, compare, detailHost, rec.options.length === 0 ? noRouteHelp(rec, editBrief) : null, lower),
  );

  updateCompareSelection();
  renderDetail();
  return { title: `루트 비교 · ${productTitle()}`, node };
};

function noRouteHelp(rec: Recommendation, edit: (e: Event) => void): Child {
  return h(
    'section',
    { class: 'no-route' },
    h('h2', null, '추천할 루트가 없습니다'),
    h('p', null, rec.reason),
    h('a', { class: 'btn btn-primary no-print', href: appHref('/brief'), onclick: edit }, '조건 수정'),
  );
}

/** 인쇄·화면 공통: 선택한 루트에 실제로 쓰인 출처와 확인일만 모은다. */
function routeSources(o: RouteOption, brief: Brief): HTMLElement {
  const seen = new Map<string, { label: string; url: string; verifiedAt: string }>();
  for (const st of o.stops) {
    const a = act(st.activityId);
    for (const src of a.facts.sources) if (!seen.has(src.url)) seen.set(src.url, { ...src, verifiedAt: a.facts.verifiedAt });
  }
  for (const src of PASS_SOURCES) if (!seen.has(src.url)) seen.set(src.url, { ...src, verifiedAt: DATA_VERIFIED_AT });
  if (brief.delegation !== 'none') for (const src of DELEGATION_SOURCES) if (!seen.has(src.url)) seen.set(src.url, { ...src, verifiedAt: DATA_VERIFIED_AT });
  seen.set(EVENT.officialMapUrl, { label: 'CES 공식 지도(LVCC Campus)', url: EVENT.officialMapUrl, verifiedAt: DATA_VERIFIED_AT });
  return h(
    'section',
    { class: 'route-sources', 'aria-labelledby': 'rs-h' },
    h('h3', { id: 'rs-h' }, '이 루트의 출처와 확인일'),
    h('ul', { class: 'plain-list' }, [...seen.values()].map((src) => h('li', null, sourceLink(src.label, src.url), h('span', { class: 'muted' }, ` · 확인일 ${src.verifiedAt}`)))),
  );
}
