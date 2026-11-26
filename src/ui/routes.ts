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
import type { Activity, Brief, CostBreakdown, PassOption, Recommendation, RouteOption, SourceRef } from '../engine/types.js';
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


function sourceLinks(sources: SourceRef[], verifiedAt: string): HTMLElement {
  return h('span', { class: 'sources' }, '출처 ', sources.map((src, i) => [i > 0 ? ', ' : '', sourceLink(src.label, src.url)]), ` · 확인일 ${verifiedAt}`);
}

/** 결론 아래 핵심 수치 네 칸: 필요 패스·1인 입장비·방문·건물 이동 */
function keyFigures(o: RouteOption): HTMLElement {
  const p = o.pass;
  const [o0, o1] = p.options;
  const passText =
    p.mode === 'standard-only'
      ? 'Standard'
      : p.mode === 'premium-only'
        ? 'Premium'
        : p.mode === 'held-covers'
          ? (o0?.label ?? '보유 패스')
          : `${p.trackNames.join(' + ')} 트랙 또는 Premium`;
  const passSub = p.mode === 'standard-or-premium' ? 'Standard에 트랙 추가, 또는 Premium' : (p.tier?.label ?? (p.mode === 'held-covers' ? '이미 보유' : ''));
  const costText = o0 ? (o0.unavailable ? '구매 불가' : `${usd(o0.spend.known)}${o0.spend.unknown.length ? ' + 추가금' : ''}`) : '—';
  const costSubs: string[] = [];
  if (o0?.spend.unknown.length) costSubs.push(`${o0.spend.unknown.map((u) => u.label).join(', ')} 미확인`);
  else if (o0?.conditional) costSubs.push('대표단 경로 조건부');
  if (o1) costSubs.push(`또는 ${o1.label} ${spendText(o1)}`);
  const booths = o.stops.filter((st) => act(st.activityId).type === 'booth').length;
  const cell = (k: string, v: string, sub: string) => h('div', null, h('dt', null, k), h('dd', null, h('span', { class: 'num' }, v), sub ? h('span', { class: 'sub' }, sub) : null));
  return h(
    'dl',
    { class: 'keyfigs' },
    cell('필요 패스', passText, passSub),
    cell('1인 입장비', costText, costSubs.join(' · ')),
    cell('방문', `${o.stops.length}곳`, `부스 ${booths} · 발표 ${o.stops.length - booths}`),
    cell('건물 이동', `${o.moves}회`, `같은 홀 안 이동 ${o.sameZoneMoves}회`),
  );
}

/** 결론을 받치는 근거는 최대 세 줄. 좌석·미팅 같은 단서는 아래 주석에 모은다. */
function reasonBullets(rec: Recommendation): string[] {
  const pick = (k: string) => rec.reasonPoints.filter((p) => p.kind === k).map((p) => p.text);
  const price = [...pick('price'), ...pick('breakeven')].join(' ');
  const out = [...pick('access'), price, ...pick('budget'), ...pick('status')].filter(Boolean);
  return out.slice(0, 3);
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

  /* ---------- 상단: 결론 → 핵심 수치 → 근거 ---------- */
  const primary = rec.options[0] ?? null;
  const bullets = reasonBullets(rec);
  const header = h(
    'header',
    { class: 'result-head' },
    slot === 'example'
      ? h(
          'div',
          { class: 'notice no-print' },
          h('p', null, `${EXAMPLE_LABEL}입니다. 같은 계산 엔진으로 만든 결과입니다.`),
          h(
            'button',
            {
              type: 'button',
              class: 'btn btn-text',
              onclick: () => {
                setActiveSlot('own');
                ctx.navigate('/brief');
              },
            },
            '내 회사로 새로 작성',
          ),
        )
      : null,
    h('p', { class: 'context-line' }, `${DATE_LABELS[brief.date]} · 현지 ${brief.availStart}–${brief.availEnd} · ${ROLE_LABELS[brief.role]} · ${OUTCOME_LABELS[brief.outcome]}`),
    h('h1', { class: 'verdict' }, rec.headline),
    primary && rec.status === 'ok' ? keyFigures(primary) : null,
    bullets.length ? h('ul', { class: 'reasons verdict-reason' }, bullets.map((t) => h('li', null, t))) : null,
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
        selection.excluded.length ? ` · 제외 ${selection.excluded.length}곳` : '',
      ),
      selection.dropped.length ? h('p', { class: 'muted small' }, selection.dropped.map((d) => `${d.name}: ${d.reason}`).join(' ')) : null,
    ),
    h(
      'div',
      { class: 'link-row no-print' },
      h('a', { class: 'btn-text', href: appHref('/brief'), onclick: editBrief }, '조건 수정'),
      h(
        'a',
        {
          class: 'btn-text',
          href: appHref('/booths'),
          onclick: (e: Event) => {
            e.preventDefault();
            ctx.navigate('/booths');
          },
        },
        '부스 다시 고르기',
      ),
      h('details', { class: 'profile-box' }, h('summary', null, '이 결과에 쓴 입력'), profileSummary(brief)),
      h(
        'button',
        {
          type: 'button',
          class: 'btn btn-text push',
          onclick: () => {
            clearAll();
            ctx.rerender({ focusMain: true });
          },
        },
        '입력 지우기',
      ),
    ),
    h('div', { class: 'print-only' }, profileSummary(brief)),
  );

  /* ---------- 충돌 ---------- */
  const conflictBox =
    rec.conflicts.length > 0
      ? h(
          'section',
          { class: 'problem conflicts', 'aria-labelledby': 'conf-h' },
          h('h2', { id: 'conf-h' }, rec.options.length ? '모두 담지 못한 필수 목표' : '충돌 원인과 완화할 조건'),
          h(
            'ul',
            null,
            rec.conflicts.map((c) => h('li', null, c.text, c.relax ? h('span', { class: 'block muted small' }, `완화 조건: ${c.relax}`) : null)),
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
          { class: 'exhibit compare-section no-print', 'aria-labelledby': 'cmp-h' },
          h('span', { class: 'exhibit-label' }, '비교'),
          h('h2', { id: 'cmp-h' }, rec.options.length > 1 ? `실질적으로 다른 안 ${rec.options.length}개` : '유효한 안 1개'),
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
                h('th', { scope: 'col' }, '필수 목표'),
                h('th', { scope: 'col' }, '포기하는 활동'),
                h('th', { scope: 'col' }, '필요 패스'),
                h('th', { scope: 'col' }, '1인 입장비'),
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
                    i === 0 && !o.isPartial ? h('span', { class: 'opt-flag' }, '추천') : null,
                    o.isPartial ? h('span', { class: 'opt-flag' }, '부분 충족 대안') : null,
                  ),
                  h(
                    'td',
                    { 'data-label': '필수 목표 충족' },
                    o.mustTotal === 0 ? '지정 없음' : h('span', null, h('span', { class: 'num' }, `${o.mustMet.length}/${o.mustTotal}`), o.isPartial ? ' 일부 포기' : ' 모두 충족'),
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
                    { 'data-label': '1인 입장비' },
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
                  ),
                  h(
                    'td',
                    { 'data-label': '보기' },
                    h(
                      'button',
                      { type: 'button', class: 'btn btn-secondary view-btn', 'aria-pressed': 'false', 'aria-label': `${o.title} 안 자세히 보기`, onclick: () => selectOption(o.id, true) },
                      '이 루트 자세히',
                    ),
                  ),
                );
                compareRows.push(tr);
                return tr;
              }),
            ),
          ),
          h(
            'p',
            { class: 'exhibit-note' },
            '관점(목적 우선·비용 절감·이동 최소)별로 실제 차이가 있는 안만 남겼습니다. 같은 활동을 순서만 바꾼 안은 뺐습니다. 건물 이동은 다른 홀·장소로 옮기는 횟수입니다.',
          ),
        )
      : null;

  /* ---------- 상세 ---------- */
  const copyStatus = h('p', { class: 'copy-status', role: 'status', 'aria-live': 'polite' });

  /** 비용 구성: 패스 선택지를 열로 놓은 표 하나(항목별로 바로 비교) */
  function costTable(o: RouteOption): HTMLElement {
    const opts = o.pass.options;
    const costOf = (id: string): CostBreakdown => o.costs.find((c) => c.passOptionId === id)!;
    const cellFor = (c: CostBreakdown, pred: (label: string) => boolean): HTMLElement => {
      const rows = c.rows.filter((r) => pred(r.label));
      if (rows.length === 0) return h('td', { class: 'num-col' }, '—');
      const r = rows[0]!;
      const amount = r.amount === null ? (r.status === 'excluded' ? '포함 안 함' : r.status === 'unestimated' ? '미산정' : '미확인') : usd(r.amount);
      const state = r.status === 'conditional' ? '대표단 조건부' : r.status === 'unknown' ? rows.map((x) => x.label).join(', ') : r.status === 'unestimated' ? '입력 없음($0 아님)' : '';
      return h('td', { class: 'num-col' }, h('span', { class: 'num' }, amount), state ? h('span', { class: 'state' }, state) : null);
    };
    const isEntry = (l: string) => l.startsWith('입장비');
    const isAddon = (l: string) => l.endsWith('추가금') || l.includes('정산 금액') || l === '패스 가격';
    const isTransport = (l: string) => l.startsWith('현지 교통비');
    const isMeals = (l: string) => l.startsWith('식비');
    const row = (label: string, cells: HTMLElement[], cls = '') => h('tr', { class: cls }, h('th', { scope: 'row' }, label), cells);
    const budgetShort = (p: PassOption): HTMLElement => {
      const b = p.budget;
      const text =
        b.status === 'within'
          ? `예산 안 · 남는 금액 ${usd(b.diff ?? 0)}`
          : b.status === 'over'
            ? `확인된 금액만으로 ${usd(b.diff ?? 0)} 초과`
            : b.status === 'undetermined'
              ? '판단 보류 · 추가금 미확인'
              : '예산 미정 · 비교 안 함';
      return h('td', { class: b.status }, text);
    };
    return h(
      'table',
      { class: 'cost-table' },
      h('caption', { class: 'sr-only' }, '패스 선택지별 1인 비용 구성'),
      h(
        'thead',
        null,
        h(
          'tr',
          null,
          h('th', { scope: 'col' }, '항목'),
          opts.map((p, i) => h('th', { scope: 'col', class: 'num-col opt' }, opts.length > 1 ? `${String.fromCharCode(65 + i)}. ${p.label}` : p.label)),
        ),
      ),
      h(
        'tbody',
        null,
        row(
          '패스 정가',
          opts.map((p) =>
            h('td', { class: 'num-col' }, h('span', { class: 'num' }, p.listPrice ? `${usd(p.listPrice.known)}${p.listPrice.unknown.length ? ' + 추가금' : ''}` : '보유 · 재청구 없음')),
          ),
        ),
        row('지금부터 입장비', opts.map((p) => cellFor(costOf(p.id), isEntry))),
        opts.some((p) => p.spend.unknown.length) ? row('트랙·업그레이드 추가금', opts.map((p) => cellFor(costOf(p.id), isAddon))) : null,
        row('현지 교통비', opts.map((p) => cellFor(costOf(p.id), isTransport))),
        row('식비', opts.map((p) => cellFor(costOf(p.id), isMeals))),
        row(
          '확인된 항목 소계',
          opts.map((p) => {
            const c = costOf(p.id);
            return h('td', { class: 'num-col' }, h('span', { class: 'num' }, usd(c.knownSubtotal)), c.openItems ? h('span', { class: 'state' }, `총액 아님 · 빠진 항목 ${c.openItems}개`) : null);
          }),
          'total',
        ),
        row('입장 예산 비교', opts.map(budgetShort), 'budget'),
      ),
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
    const pause = () =>
      h('li', { class: 'pause' }, h('span', { class: 'num' }, rangeText(o.lunch!.start, o.lunch!.end)), '점심·휴식 여유 (장소 미지정)');
    o.stops.forEach((st, i) => {
      if (o.lunch && o.lunch.start >= (o.stops[i - 1]?.end ?? 0) && o.lunch.end <= st.start) items.push(pause());
      const a = act(st.activityId);
      const company = ds.companies.filter((c) => a.facts.companyIds.includes(c.id));
      const prev = o.stops[i - 1];
      const transition =
        st.transition === 'start'
          ? null
          : st.transition === 'same-zone'
            ? `같은 홀 안 이동 · 여유 ${st.bufferBeforeMin}분`
            : `건물 이동 ${venueText(act(prev!.activityId)).split(' ')[0]} → ${venueText(a).split(' ')[0]} · 여유 ${st.bufferBeforeMin}분`;
      const role = st.isMust ? '필수' : st.isNice ? '관심' : '추천';
      items.push(
        h(
          'li',
          { class: `stop${selectedStop === st.number ? ' is-selected' : ''}`, 'data-stop': st.number, id: `stop-${st.number}` },
          transition ? h('p', { class: `transition ${st.transition}` }, transition, srOnly(' (계획용 여유, 실제 소요 시간 아님)')) : null,
          h(
            'button',
            {
              type: 'button',
              class: 'stop-num',
              'aria-pressed': String(selectedStop === st.number),
              'aria-label': `${st.number}번 정차지를 지도에서 표시`,
              onclick: () => selectStop(st.number, 'list'),
            },
            h('span', { class: 'dot', 'aria-hidden': 'true' }, String(st.number)),
          ),
          h(
            'div',
            { class: 'stop-headtext' },
            h('p', { class: 'stop-time' }, h('span', { class: 'num' }, rangeText(st.start, st.end)), st.timeKind === 'official' ? '공식 시각' : '방문 제안(운영시간 아님)'),
            h('h4', { class: 'stop-title' }, a.type === 'booth' ? activityLabel(a, ds) : a.facts.title, h('span', { class: 'role' }, role)),
            h('p', { class: 'stop-venue' }, venueText(a), ' · ', accessText(a)),
            h('p', { class: 'sel-mark', hidden: selectedStop !== st.number }, '지도에서 선택됨'),
          ),
          h(
            'div',
            { class: 'stop-body' },
            h('p', null, h('span', { class: 'label' }, '이유'), st.reasons.slice(0, 2).join(' ') || '관심 주제와 일정이 맞는 활동입니다.'),
            h('p', { class: 'question' }, h('span', { class: 'label' }, '질문'), st.question),
            h(
              'p',
              { class: 'meta' },
              company.length ? company.map((c) => `${c.name} — ${c.intro}`).join(' ') : a.facts.descriptionKo,
              st.meetingNote ? ' 미팅은 미확정이며 공식 경로로 별도 요청합니다.' : '',
              ' ',
              sourceLinks(a.facts.sources, a.facts.verifiedAt),
            ),
          ),
        ),
      );
    });
    if (o.lunch && o.stops.length && o.lunch.start >= o.stops[o.stops.length - 1]!.end) items.push(pause());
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

    const notes: string[] = [...o.unverified];
    for (const p of o.pass.options) for (const n of p.notes) if (!notes.includes(n)) notes.push(n);
    if (o.lunchWarning) notes.unshift(o.lunchWarning);

    detailHost.replaceChildren(
      h(
        'section',
        { class: 'detail', 'aria-labelledby': 'detail-h', 'data-option': o.id },
        h(
          'header',
          null,
          h('span', { class: 'exhibit-label' }, o.isPartial ? '선택한 안 · 부분 충족 대안' : '선택한 안'),
          h('h2', { id: 'detail-h', tabindex: '-1' }, o.title),
          h('p', { class: 'judgment' }, o.judgment),
        ),
        h(
          'section',
          { class: 'exhibit cost-block', 'aria-labelledby': 'cost-h' },
          h('h3', { id: 'cost-h' }, '1인 비용 구성'),
          costTable(o),
          h(
            'p',
            { class: 'exhibit-note' },
            '입장비만 예산과 비교합니다. 항공·숙박·서비스 수수료는 계산에 넣지 않습니다.',
            o.pass.breakEvenAddonUsd !== null && prem
              ? ` 트랙 추가금 합계가 ${usd(o.pass.breakEvenAddonUsd)} 이상이면 Premium(${usd(prem.spend.known)}) 쪽 입장비가 같거나 낮습니다.`
              : '',
            o.pass.tier ? ` 가격 기준: ${o.pass.tier.label}.` : '',
          ),
        ),
        h(
          'div',
          { class: 'exhibit detail-grid' },
          h('section', { class: 'timeline-col', 'aria-labelledby': 'tl-h' }, h('h3', { id: 'tl-h', class: 'col-label' }, `시간표 · ${EVENT.timezoneLabel}`), timeline(o)),
          h(
            'section',
            { class: 'map-col', 'aria-labelledby': 'map-h' },
            h('h3', { id: 'map-h', class: 'col-label' }, '동선 개략도 · 비축척(실제 거리·통로 아님)'),
            map,
            mapLegend(),
            mapCaption,
            h('h4', { class: 'route-text-h' }, '텍스트 동선'),
            h('ol', { class: 'route-text' }, o.routeText.map((t) => h('li', null, t.replace(/^\d+\.\s*/, '')))),
            h('p', { class: 'xsmall muted' }, '정확한 길찾기: ', sourceLink('CES 공식 지도(LVCC Campus)', EVENT.officialMapUrl)),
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
          { class: 'exhibit two-col detail-lists' },
          h(
            'section',
            { 'aria-labelledby': 'skip-h' },
            h('h3', { id: 'skip-h', class: 'col-label' }, '이 안에서 포기하는 활동'),
            o.skipped.length === 0
              ? h('p', { class: 'small' }, '없음')
              : h('ul', { class: 'plain-list' }, o.skipped.map((sk) => h('li', null, h('span', { class: sk.isMust ? 'must-drop' : '' }, sk.label), h('span', { class: 'block muted xsmall' }, sk.reason)))),
          ),
          h(
            'section',
            { class: 'no-print', 'aria-labelledby': 'extra-h' },
            h('h3', { id: 'extra-h', class: 'col-label' }, '같은 날 더 넣을 수 있는 활동'),
            o.extras.length === 0
              ? h('p', { class: 'small' }, '없음')
              : h('ul', { class: 'plain-list' }, o.extras.map((x) => h('li', null, x.label, ` · ${x.relation}`, h('span', { class: 'block muted xsmall' }, x.note)))),
          ),
        ),
        h(
          'section',
          { class: 'exhibit unverified', 'aria-labelledby': 'unv-h' },
          h('h3', { id: 'unv-h', class: 'col-label' }, '주석 — 확인되지 않은 항목'),
          h('ol', { class: 'notes-list' }, notes.map((u) => h('li', null, u))),
          routeSources(o, brief),
        ),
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
      { class: 'exhibit two-col no-print' },
      h(
        'section',
        { 'aria-labelledby': 'ex-h' },
        h('h2', { id: 'ex-h', class: 'col-label' }, '일정에서 제외한 활동'),
        exclusions.length === 0
          ? h('p', null, '자격·시간 때문에 제외한 활동이 없습니다.')
          : h(
              'ul',
              { class: 'plain-list' },
              exclusions.map((e) =>
                h('li', null, activityLabel(act(e.activityId), ds), e.priority ? ` (${e.priority === 'must' ? '필수' : '관심'})` : '', h('span', { class: 'block muted xsmall' }, e.reasons.join(' '))),
              ),
            ),
      ),
      h(
        'section',
        { 'aria-labelledby': 'nc-h' },
        h('h2', { id: 'nc-h', class: 'col-label' }, '확인이 필요한 것'),
        rec.needsCheck.length === 0 && rec.meetings.length === 0
          ? h('p', null, '추가로 확인할 항목이 없습니다.')
          : h(
              'ul',
              { class: 'plain-list' },
              rec.needsCheck.map((n) => h('li', null, n.label, h('span', { class: 'block muted xsmall' }, n.text))),
              rec.meetings.map((m) =>
                h(
                  'li',
                  null,
                  `${m.companyName} 담당팀 미팅 희망(${m.priority === 'must' ? '필수' : '관심'})`,
                  h('span', { class: 'block muted xsmall' }, `${m.text}${m.inRouteStopNumber ? ` 추천 루트 ${m.inRouteStopNumber}번에서 공식 문의 경로를 확인하세요.` : ''}`),
                ),
              ),
            ),
      ),
    ),
    h(
      'section',
      { class: 'exhibit basis no-print', 'aria-labelledby': 'basis-h' },
      h('h2', { id: 'basis-h', class: 'col-label' }, '계획 가정'),
      h('ol', { class: 'notes-list' }, rec.assumptions.map((t) => h('li', null, t))),
      h(
        'p',
        { class: 'xsmall muted' },
        `패스 정가: ${PRICING.tiers.map((t) => `${t.from ? `${t.from}~` : ''}${t.until}${t.from ? '' : '까지'} Standard ${usd(t.standard)} / Premium ${usd(t.premium)}`).join(', ')}. 개별 트랙 단가는 확인하지 못했습니다. 대표단 혜택은 초청 확보와 전용 경로 이용을 가정할 때만 조건부로 반영합니다.`,
      ),
      h(
        'details',
        { class: 'more' },
        h('summary', null, '전체 공통 출처 보기'),
        h('ul', { class: 'source-list' }, [...COMMON_SOURCES, ...DELEGATION_SOURCES.filter((d) => !COMMON_SOURCES.includes(d))].map((src) => h('li', null, sourceLink(src.label, src.url)))),
      ),
      h('p', { class: 'muted xsmall' }, `데이터 확인일 ${DATA_VERIFIED_AT} · 패스 필터만으로 개별 초청·좌석을 보장하지 않습니다.`),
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
