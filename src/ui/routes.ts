import { DATA_VERIFIED_AT, EVENT } from '../config.js';
import { EXAMPLE_LABEL } from '../data/examples.js';
import { COUNTERPART_LABELS, DATE_SHORT, NEXT_STEP_LABELS, PRODUCT_LABELS } from '../data/labels.js';
import { PRICING } from '../data/pricing.js';
import { SAMPLE_DATASET } from '../data/sample.js';
import { COMMON_SOURCES, DELEGATION_SOURCES, PASS_SOURCES } from '../data/sources.js';
import { activityLabel, usd, venueText } from '../engine/format.js';
import { buildMemo } from '../engine/memo.js';
import { planFromBrief } from '../engine/plan.js';
import { rangeText } from '../engine/time.js';
import type { Activity, Brief, CostBreakdown, PassOption, Recommendation, RouteOption, SourceRef } from '../engine/types.js';
import { briefToDraft, validateAll } from '../engine/validate.js';
import { shortActivityName, shortVerdict, tradeoff } from '../engine/verdict.js';
import { getActiveSlot, getDraft, getUi, isSubmitted, loadExample, saveDraft, setActiveSlot, setUi } from '../store.js';
import { pruneDroppedPicks } from './booths.js';
import { sourceLink } from './links.js';
import type { View, ViewContext } from '../router.js';
import { h, srOnly, type Child } from './dom.js';
import { productTitle } from './layout.js';
import { appHref } from '../base.js';
import { mapLegend, renderMap } from './map.js';
import { answerItems, answersList, clearControl, jumpTo, moneyNode, takeFlash, TERMS } from './shared.js';

const ds = SAMPLE_DATASET;
const act = (id: string): Activity => ds.activities.find((a) => a.id === id)!;

function sourceLinks(sources: SourceRef[], verifiedAt: string): HTMLElement {
  return h('span', { class: 'sources' }, '출처 ', sources.map((src, i) => [i > 0 ? ', ' : '', sourceLink(src.label, src.url)]), ` · 확인일 ${verifiedAt}`);
}

function budgetShort(p: PassOption): string {
  const b = p.budget;
  if (b.status === 'within') return `예산 안 · 남는 금액 ${usd(b.diff ?? 0)}`;
  if (b.status === 'over') return `확인된 금액만으로 ${usd(b.diff ?? 0)} 초과`;
  if (b.status === 'undetermined') return '예산 판단 보류 · 추가금 미확인';
  return '예산 미정 · 비교 안 함';
}

function accessText(a: Activity): string {
  const ac = a.facts.access;
  if (ac.kind === 'standard') return 'Standard로 입장';
  if (ac.kind === 'track') return `${ds.tracks.find((t) => t.id === ac.trackId)?.name ?? ac.trackId} 트랙 또는 Premium${a.facts.seating === 'first-come' ? ', 좌석 선착순' : ''}`;
  return '초청 전용';
}

/**
 * 결론 아래 비용 두 줄: 1인 입장비(상태어 포함)와 입장 예산 비교.
 * 필요 패스는 제목 문장이, 방문 수·건물 이동은 비교표와 시간표가 이미 말하므로 여기서 되풀이하지 않는다.
 */
function keyFigures(o: RouteOption, budget: number | null): HTMLElement {
  const [o0, o1] = o.pass.options;
  return h(
    'dl',
    { class: 'keyfigs' },
    h(
      'div',
      null,
      h('dt', null, '1인 입장비'),
      h('dd', null, o0 ? [o.pass.options.length > 1 ? h('span', { class: 'cell-k' }, `${o0.label} `) : null, moneyNode(o0)] : '—', o1 ? h('span', { class: 'sub' }, `또는 ${o1.label} `, moneyNode(o1)) : null),
    ),
    h('div', null, h('dt', null, '입장 예산'), h('dd', null, budget === null || !o0 ? `${TERMS.undecided} · 비교 안 함` : `${usd(budget)} · ${budgetShort(o0)}`)),
  );
}

/** 결론을 정한 이유 한 문장. 제목과 같은 말을 되풀이하지 않고, 제목의 짧은 이름이 무엇인지 밝힌다. */
function reasonLine(rec: Recommendation, o: RouteOption | null): string | null {
  // 충돌은 바로 아래 ‘모두 담지 못한 필수 목표’ 상자가 이유를 말한다
  if (rec.status === 'conflict') return null;
  if (rec.status === 'empty' || !o) return rec.reasonPoints.find((p) => p.kind === 'status')?.text ?? null;
  if (o.pass.mode === 'standard-or-premium') {
    const tracked = o.stops.map((s) => act(s.activityId)).filter((a) => a.facts.access.kind === 'track');
    return tracked
      .map((a) => {
        const ac = a.facts.access as { trackId: string };
        const track = ds.tracks.find((t) => t.id === ac.trackId)?.name ?? ac.trackId;
        // shortActivityName은 발표에 항상 ‘… 발표’ 꼴이라 조사는 ‘는’
        const title = a.facts.title.split(':')[0]!.trim();
        return `${shortActivityName(a, ds)}(‘${title}’${a.facts.companyNote ? `, ${a.facts.companyNote}` : ''})는 ${track} 트랙 세션이라 Standard만으로는 들어갈 수 없습니다.`;
      })
      .join(' ');
  }
  if (o.pass.mode === 'held-covers') return null;
  return rec.reasonPoints.find((p) => p.kind === 'access')?.text ?? null;
}

/** 판단이 바뀔 수 있는 조건: 접지 않고 첫 화면 가까이 둔다(추가금 미확인·좌석·초청·필수 포기) */
function riskLines(rec: Recommendation, o: RouteOption | null): string[] {
  const out: string[] = [];
  if (!o) return out;
  if (o.pass.options.some((p) => p.spend.unknown.length)) {
    const prem = o.pass.options.find((p) => p.id === 'premium');
    out.push(
      `트랙 추가금 ${TERMS.unknown}: 공식 단가를 찾지 못해 총액과 예산 충족을 단정하지 않습니다.${
        o.pass.breakEvenAddonUsd !== null && prem ? ` 추가금이 ${usd(o.pass.breakEvenAddonUsd)} 이상이면 Premium(${usd(prem.spend.known)})이 같거나 낮습니다.` : ''
      }`,
    );
  }
  const firstCome = o.stops.map((s) => act(s.activityId)).filter((a) => a.facts.seating === 'first-come');
  // 선착순은 발표에만 있고 짧은 이름이 ‘… 발표’로 끝나 조사는 ‘는’
  if (firstCome.length) out.push(`${firstCome.map((a) => shortActivityName(a, ds)).join(', ')}는 좌석 선착순입니다. 패스가 좌석을 보장하지 않습니다.`);
  const invites = rec.exclusions.filter((e) => e.codes.includes('invite-only'));
  if (invites.length) out.push(`초청 전용 행사 ${invites.length}개는 어떤 패스로도 확정 일정에 넣지 않았습니다.`);
  if (o.mustMissed.length) out.push(`이 안은 필수 목표 ${o.mustMissed.length}개를 포기합니다.`);
  return out;
}

function emptyState(ctx: ViewContext, kind: 'none' | 'draft' | 'invalid', message?: string) {
  const flash = takeFlash();
  const title = kind === 'invalid' ? '입력에 확인할 항목이 있습니다.' : kind === 'draft' ? '작성 중인 브리프가 있습니다.' : '아직 비교할 브리프가 없습니다.';
  const body =
    message ??
    (kind === 'invalid'
      ? '조건을 수정하면 추천 루트를 다시 계산합니다.'
      : kind === 'draft'
        ? '브리프를 마치고 부스 후보 화면을 거쳐 오면 결과가 나타납니다.'
        : '회사 브리프를 작성하거나, 가상 모빌리티 팀 예시로 결과 화면을 먼저 볼 수 있습니다.');
  const node = h(
    'section',
    { class: 'band-paper page' },
    h(
      'div',
      { class: 'wrap narrow' },
      flash ? h('p', { class: 'notice', role: 'status' }, flash) : null,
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
            class: 'btn btn-text',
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
  const primary = rec.options[0] ?? null;
  let option: RouteOption | null = rec.options.find((o) => o.id === ui.optionId) ?? primary;
  let selectedStop: number | null = option && ui.stopNumber !== null && option.stops.some((s) => s.number === ui.stopNumber) ? ui.stopNumber : null;
  const flash = takeFlash();

  /* ---------- 첫 화면: 추천 → 조건 → 핵심 수치 → 이유 → 판단이 바뀔 조건 → 바로 가기 ---------- */
  const mustNames = brief.targets
    .filter((t) => t.kind === 'session' && t.priority === 'must')
    .map((t) => ds.activities.find((a) => a.id === t.refId))
    .filter(Boolean)
    .map((a) => shortActivityName(a!, ds));
  // 첫 화면용 짧은 조건(결론을 바꾸는 값만). 제품·상대 등 전체 조건은 아래 ‘이 판단의 조건’에 한 번만 둔다.
  const conditionLine = [
    `${DATE_SHORT[brief.date]} ${brief.availStart}–${brief.availEnd}`,
    brief.budgetUsd === null ? `입장 예산 ${TERMS.undecided}` : `입장 예산 ${usd(brief.budgetUsd)}`,
    mustNames.length ? `필수 ${mustNames.join(', ')}` : '필수 발표 없음',
    selection.picked.length ? `부스 ${selection.picked.map((id) => activityLabel(act(id), ds)).join(', ')}` : plan.discovery.status === 'insufficient' ? '부스 없음(검증된 후보 부족)' : '부스 없음',
  ].join(' · ');
  const risks = riskLines(rec, primary);
  const reason = reasonLine(rec, primary);

  /** 다른 안이 추천안과 어떻게 다른지: 필수 달성·포기·입장비·건물 이동을 한 줄씩 */
  const alts =
    rec.options.length > 1
      ? h(
          'section',
          { class: 'alts no-print', 'aria-labelledby': 'alts-h' },
          h('h2', { id: 'alts-h', class: 'col-label' }, `다른 안 ${rec.options.length - 1}개와 차이`),
          h(
            'ul',
            { class: 'alts-list' },
            rec.options.slice(1).map((o) => {
              const t = tradeoff(o, ds);
              const cheapest = o.pass.options[0];
              return h(
                'li',
                null,
                h('strong', { class: 'alt-title' }, o.title),
                h(
                  'span',
                  { class: 'alt-diff' },
                  o.mustMissed.length ? h('span', { class: 'must-drop' }, t.gives) : o.mustTotal ? `필수 ${o.mustMet.length}/${o.mustTotal}` : '필수 지정 없음',
                  ' · 입장비 ',
                  cheapest ? moneyNode(cheapest) : '—',
                  ` · 건물 이동 ${o.moves}회`,
                ),
              );
            }),
          ),
          h('button', { type: 'button', class: 'btn btn-secondary alts-go', onclick: () => jumpTo('cmp-h') }, '비교표에서 나란히 보기'),
        )
      : null;
  const jumps = h(
    'nav',
    { class: 'jumps no-print', 'aria-label': '이 화면 안에서 바로 가기' },
    primary ? h('button', { type: 'button', class: 'btn-text', onclick: () => jumpTo('tl-h') }, '시간표·지도') : null,
    primary ? h('button', { type: 'button', class: 'btn-text', onclick: () => jumpTo('cost-h') }, '비용 구성') : null,
    h('button', { type: 'button', class: 'btn-text', onclick: () => openConditions() }, '조건 확인·수정'),
  );
  const header = h(
    'header',
    { class: 'result-head' },
    slot === 'example'
      ? h(
          'div',
          { class: 'notice no-print' },
          h('p', null, `${EXAMPLE_LABEL}입니다.`),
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
            '내 회사 입력으로 전환',
          ),
        )
      : null,
    flash ? h('p', { class: 'notice', role: 'status' }, flash) : null,
    h('p', { class: 'exhibit-label' }, rec.status === 'ok' ? `추천 · ${primary?.title ?? ''}` : '판단'),
    h('h1', { class: 'verdict' }, shortVerdict(rec, ds)),
    reason ? h('p', { class: 'verdict-reason' }, reason) : null,
    primary && rec.status === 'ok' ? keyFigures(primary, brief.budgetUsd) : null,
    alts,
    risks.length
      ? h('section', { class: 'risks', 'aria-labelledby': 'risk-h' }, h('h2', { id: 'risk-h', class: 'col-label' }, '판단이 바뀔 수 있는 조건'), h('ul', null, risks.map((r) => h('li', null, r))))
      : null,
    // 입력 조건 요약은 판단·차이·위험 다음에 둔다(첫 화면은 결론과 그 차이가 먼저). 전체 목록은 ‘조건 확인·수정’에서 펼친다.
    h(
      'p',
      { class: 'condition-line' },
      '조건: ',
      conditionLine,
      ' ',
      h(
        'a',
        {
          class: 'no-print',
          href: appHref('/booths'),
          onclick: (e: Event) => {
            e.preventDefault();
            ctx.navigate('/booths');
          },
        },
        '부스 다시 고르기',
      ),
    ),
    // 인쇄물은 펼침 조건 목록을 싣지 않으므로 누구의 무엇을 위한 판단인지 한 줄로 남긴다
    h(
      'p',
      { class: 'condition-line print-only' },
      `작성 기준: ${PRODUCT_LABELS[brief.productCategory]}${brief.productName ? ` · ${brief.productName}` : ''} · 만날 상대 ${COUNTERPART_LABELS[brief.counterpart]} · 다음 단계 ${NEXT_STEP_LABELS[brief.nextStep]}`,
    ),
    jumps,
  );

  /* ---------- 충돌: 필수 목표를 담지 못한 이유 ---------- */
  const conflictBox =
    rec.conflicts.length > 0
      ? h(
          'section',
          { class: 'problem conflicts', 'aria-labelledby': 'conf-h' },
          h('h2', { id: 'conf-h' }, rec.options.length ? '모두 담지 못한 필수 목표' : '충돌 원인과 완화할 조건'),
          h('ul', null, rec.conflicts.map((c) => h('li', null, c.text, c.relax ? h('span', { class: 'block small' }, `완화 조건: ${c.relax}`) : null))),
        )
      : null;

  /* ---------- 비교: 얻는 것·포기하는 것을 같은 축에 ---------- */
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
    if (focus) jumpTo('detail-h');
  };

  function updateCompareSelection() {
    for (const tr of compareRows) {
      const on = tr.dataset.option === option?.id;
      tr.classList.toggle('is-selected', on);
      tr.querySelector<HTMLButtonElement>('button.view-btn')?.setAttribute('aria-pressed', String(on));
      const v2 = tr.querySelector<HTMLElement>('.viewing');
      if (v2) v2.classList.toggle('on', on);
    }
  }

  const compare =
    rec.options.length > 0
      ? h(
          'section',
          { class: 'exhibit compare-section no-print', 'aria-labelledby': 'cmp-h' },
          h('h2', { id: 'cmp-h', tabindex: '-1' }, rec.options.length > 1 ? `실질적으로 다른 안 ${rec.options.length}개` : '유효한 안 1개'),
          h(
            'table',
            { class: 'compare' },
            h('caption', { class: 'sr-only' }, '안별 필수 달성, 포기 활동, 1인 입장비, 건물 이동'),
            h(
              'thead',
              null,
              h(
                'tr',
                null,
                h('th', { scope: 'col' }, '안'),
                h('th', { scope: 'col' }, '필수 달성'),
                h('th', { scope: 'col' }, '포기 활동'),
                h('th', { scope: 'col' }, '1인 입장비(미확인 포함)'),
                h('th', { scope: 'col', class: 'num-col' }, '건물 이동'),
                h('th', { scope: 'col' }, srOnly('보기')),
              ),
            ),
            h(
              'tbody',
              null,
              rec.options.map((o, i) => {
                const t = tradeoff(o, ds);
                const tr = h(
                  'tr',
                  { 'data-option': o.id },
                  h(
                    'th',
                    { scope: 'row', 'data-label': '안' },
                    h('span', { class: 'opt-title' }, o.title),
                    h('span', { class: 'opt-flag' }, i === 0 && !o.isPartial ? '추천' : o.isPartial ? '부분 충족 대안' : '대안'),
                    h('span', { class: 'viewing' }, h('span', { class: 'mk mk-dot', 'aria-hidden': 'true' }), '보는 중'),
                  ),
                  h('td', { 'data-label': '필수 달성' }, o.mustTotal === 0 ? '지정 없음' : h('span', null, h('span', { class: 'num' }, `${o.mustMet.length}/${o.mustTotal}`), ` ${t.gains}`)),
                  h(
                    'td',
                    { 'data-label': '포기 활동' },
                    o.skipped.length === 0
                      ? '없음'
                      : h(
                          'ul',
                          { class: 'cell-list' },
                          o.skipped.slice(0, 2).map((sk) => h('li', { class: sk.isMust ? 'must-drop' : '' }, sk.label)),
                          o.skipped.length > 2 ? h('li', { class: 'muted' }, `외 ${o.skipped.length - 2}개(상세에서 이유)`) : null,
                        ),
                  ),
                  h('td', { 'data-label': '1인 입장비' }, h('ul', { class: 'cell-list' }, o.pass.options.map((p) => h('li', null, h('span', { class: 'cell-k' }, `${p.label} `), moneyNode(p))))),
                  h('td', { 'data-label': '건물 이동', class: 'num-col' }, h('span', { class: 'num' }, `${o.moves}회`)),
                  h(
                    'td',
                    { 'data-label': '보기' },
                    h(
                      'button',
                      { type: 'button', class: 'btn btn-secondary view-btn', 'aria-pressed': 'false', onclick: () => selectOption(o.id, true) },
                      h('span', { class: 'mk mk-dot', 'aria-hidden': 'true' }),
                      '이 안 보기',
                      h('span', { class: 'sr-only' }, ` — ${o.title}`),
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
            `주: 목적 우선·비용 절감·이동 최소 관점에서 실제 차이가 있는 안만 남겼습니다(순서만 바꾼 안 제외). ${TERMS.unknown}: 공식 단가를 찾지 못한 추가금. 건물 이동: 다른 홀·장소로 옮기는 횟수.`,
          ),
        )
      : null;

  /* ---------- 이 판단의 조건(항목·현재 값·그 항목 수정) ---------- */
  // 결론을 바꾸는 조건은 맨 위 ‘조건:’ 줄에 늘 보인다. 전체 입력(11항목)과 항목별 수정은 요청할 때 펼친다.
  const conditionsBox = h(
    'details',
    // 루트가 없으면 고칠 조건이 이 화면의 주 행동이라 처음부터 펼친다
    { class: 'exhibit conditions', id: 'conditions', open: rec.options.length === 0 },
    h('summary', { id: 'cond-h' }, '이 판단의 조건 전체 · 항목별 수정'),
    h('p', { class: 'takeaway' }, '값을 바꾸면 추천을 다시 계산합니다. ‘수정’은 그 질문으로 바로 이동합니다.'),
    answersList(answerItems(briefToDraft(brief), { picked: selection.picked }), ctx),
    selection.dropped.length ? h('p', { class: 'small' }, selection.dropped.map((d) => `${d.name}: ${d.reason}`).join(' ')) : null,
  ) as HTMLDetailsElement;
  const conditions = h('div', { class: 'conditions-area no-print' }, conditionsBox, clearControl(ctx));
  function openConditions() {
    conditionsBox.open = true;
    const s = conditionsBox.querySelector<HTMLElement>('summary')!;
    s.focus({ preventScroll: true });
    s.scrollIntoView({ block: 'start', behavior: 'instant' as ScrollBehavior });
  }

  /* ---------- 보고 있는 안 상세 ---------- */
  const copyStatus = h('p', { class: 'copy-status', role: 'status', 'aria-live': 'polite' });

  /** 비용 구성: 패스 선택지를 열로 놓은 표. 좁은 화면에서는 항목마다 선택지를 아래로 쌓는다(가로 넘침 없음). */
  function costTable(o: RouteOption): HTMLElement {
    const opts = o.pass.options;
    const costOf = (id: string): CostBreakdown => o.costs.find((c) => c.passOptionId === id)!;
    const letter = (i: number) => String.fromCharCode(65 + i);
    const optName = (p: PassOption, i: number) => (opts.length > 1 ? `${letter(i)}. ${p.label}` : p.label);
    /** 열 제목: 좁은 화면에서는 글자(A·B)만 보이고 이름은 표 위 범례와 화면 낭독기로 전한다 */
    const optHead = (p: PassOption, i: number): Child =>
      opts.length > 1 ? [h('span', { class: 'opt-letter' }, letter(i)), h('span', { class: 'opt-name' }, `. ${p.label}`)] : p.label;
    // 보유 패스·대표단 할인이 없으면 ‘패스 정가’와 ‘지금부터 입장비’가 같은 숫자라 한 줄만 둔다
    const listDiffers = opts.some((p) => !p.listPrice || p.listPrice.known !== p.spend.known || p.conditional);
    const cellFor = (c: CostBreakdown, p: PassOption, i: number, pred: (label: string) => boolean): HTMLElement => {
      const rows = c.rows.filter((r) => pred(r.label));
      if (rows.length === 0) return h('td', { class: 'num-col', 'data-label': optName(p, i) }, '—');
      const r = rows[0]!;
      const amount = r.amount === null ? (r.status === 'excluded' ? '포함 안 함' : r.status === 'unestimated' ? TERMS.unestimated : TERMS.unknown) : usd(r.amount);
      const state =
        r.status === 'conditional'
          ? `${TERMS.conditional} · 대표단 경로 가정`
          : r.status === 'unknown'
            ? rows.map((x) => x.label).join(', ')
            : r.status === 'unestimated'
              ? '' // 표 아래 용어 주석(미산정: 입력하지 않음, $0 아님)이 한 번만 설명한다
              : r.status === 'known' && r.amount === 0 && r.label.includes('직접 입력')
                ? '입력값 $0'
                : '';
      return h('td', { class: `num-col st-${r.status}`, 'data-label': optName(p, i) }, h('span', { class: 'num' }, amount), state ? h('span', { class: 'state' }, state) : null);
    };
    const isEntry = (l: string) => l.startsWith('입장비');
    const isAddon = (l: string) => l.endsWith('추가금') || l.includes('정산 금액') || l === '패스 가격';
    const isTransport = (l: string) => l.startsWith('현지 교통비');
    const isMeals = (l: string) => l.startsWith('식비');
    const row = (label: string, cells: HTMLElement[], cls = '') => h('tr', { class: cls }, h('th', { scope: 'row' }, label), cells);
    const table = h(
      'table',
      { class: `cost-table n${opts.length}` },
      h('caption', { class: 'sr-only' }, '패스 선택지별 1인 비용 구성'),
      h('thead', null, h('tr', null, h('th', { scope: 'col' }, '항목'), opts.map((p, i) => h('th', { scope: 'col', class: 'num-col opt' }, optHead(p, i))))),
      h(
        'tbody',
        null,
        listDiffers
          ? row(
              '패스 정가',
              opts.map((p, i) =>
                h(
                  'td',
                  { class: 'num-col', 'data-label': optName(p, i) },
                  p.listPrice ? [h('span', { class: 'num' }, usd(p.listPrice.known)), p.listPrice.unknown.length ? ' + 추가금' : ''] : h('span', null, '보유 · 재청구 없음'),
                ),
              ),
            )
          : null,
        row(listDiffers ? '지금부터 입장비' : '입장비(패스 정가)', opts.map((p, i) => cellFor(costOf(p.id), p, i, isEntry))),
        opts.some((p) => p.spend.unknown.length) ? row('트랙·업그레이드 추가금', opts.map((p, i) => cellFor(costOf(p.id), p, i, isAddon)), 'addon') : null,
        row('현지 교통비', opts.map((p, i) => cellFor(costOf(p.id), p, i, isTransport))),
        row('식비', opts.map((p, i) => cellFor(costOf(p.id), p, i, isMeals))),
        row(
          '확인된 항목 소계',
          opts.map((p, i) => {
            const c = costOf(p.id);
            return h('td', { class: 'num-col', 'data-label': optName(p, i) }, h('span', { class: 'num' }, usd(c.knownSubtotal)), c.openItems ? h('span', { class: 'state' }, `총액 아님 · 빠진 항목 ${c.openItems}개`) : null);
          }),
          'total',
        ),
        row('입장 예산 비교', opts.map((p, i) => h('td', { class: `budget-cell ${p.budget.status}`, 'data-label': optName(p, i) }, budgetShort(p))), 'budget'),
      ),
    );
    if (opts.length < 2) return table;
    return h(
      'div',
      { class: 'cost-wrap' },
      h('p', { class: 'cost-legend', 'aria-hidden': 'true' }, opts.map((p, i) => [i > 0 ? ' · ' : '', h('strong', null, letter(i)), ` ${p.label}`])),
      table,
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
      detailHost.querySelector(`.stop[data-stop="${n}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'instant' as ScrollBehavior });
    }
  }

  function timeline(o: RouteOption): HTMLElement {
    const items: HTMLElement[] = [];
    const pause = () => h('li', { class: 'pause' }, h('span', { class: 'num' }, rangeText(o.lunch!.start, o.lunch!.end)), '점심·휴식 여유 (장소 미지정)');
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
      const role = st.isMust ? TERMS.must : st.isNice ? TERMS.nice : '추천';
      items.push(
        h(
          'li',
          { class: `stop${selectedStop === st.number ? ' is-selected' : ''}`, 'data-stop': st.number, id: `stop-${st.number}` },
          transition ? h('p', { class: `transition ${st.transition}` }, transition, srOnly(' (계획용 여유, 실제 소요 시간 아님)')) : null,
          h(
            'button',
            { type: 'button', class: 'stop-num', 'aria-pressed': String(selectedStop === st.number), 'aria-label': `${st.number}번 정차지를 지도에서 표시`, onclick: () => selectStop(st.number, 'list') },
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
            st.meetingNote ? h('p', { class: 'stop-warn' }, '미팅 미확정 · 공식 경로로 별도 요청') : null,
            h('p', { class: 'meta' }, company.length ? company.map((c) => `${c.name} — ${c.intro}`).join(' ') : a.facts.descriptionKo, ' ', sourceLinks(a.facts.sources, a.facts.verifiedAt)),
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
    const isRec = o.id === primary?.id;
    detailHost.closest('.results')?.classList.toggle('viewing-alt', !isRec);
    const memo = buildMemo(brief, rec, o, ds);
    const fallbackArea = h('textarea', { class: 'memo-text', rows: 12, readonly: true, 'aria-label': '미팅 준비 메모' }) as HTMLTextAreaElement;
    fallbackArea.value = memo;
    const fallback = h('div', { class: 'memo-fallback', hidden: true }, h('p', { class: 'small' }, '아래 메모를 선택해 직접 복사하세요.'), fallbackArea);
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
      if (ok) copyStatus.textContent = `‘${o.title}’ 안의 미팅 준비 메모를 복사했습니다. 요청이 접수되거나 미팅이 잡힌 것은 아닙니다.`;
      else {
        copyStatus.textContent = '이 브라우저가 자동 복사를 막았습니다. 아래 메모를 직접 복사하세요.';
        fallback.hidden = false;
        fallbackArea.focus();
        fallbackArea.select();
      }
    };
    const mapCaption = h('p', { class: 'map-caption', 'aria-live': 'polite' }, '핀이나 시간표 번호를 누르면 서로 같은 정차지를 표시합니다.');
    const map = renderMap(o, (n) => selectStop(n, 'map'));
    const prem = o.pass.options.find((x) => x.id === 'premium');
    const notes: string[] = [...o.unverified];
    // 패스 메모 중 ‘… 추가금 미확인.’은 위의 추가금 주석과 같은 말이라 뺀다
    const addonNoted = notes.some((n) => n.includes('추가금'));
    for (const p of o.pass.options) for (const n of p.notes) if (!notes.includes(n) && !(addonNoted && /추가금 미확인\.?$/.test(n))) notes.push(n);
    if (o.lunchWarning) notes.unshift(o.lunchWarning);
    const back = () => {
      const btn = compareRows.find((r) => r.dataset.option === o.id)?.querySelector<HTMLElement>('button.view-btn');
      if (btn) {
        btn.focus({ preventScroll: true });
        btn.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior });
      } else jumpTo('cmp-h');
    };

    detailHost.replaceChildren(
      h(
        'section',
        { class: 'detail', 'aria-labelledby': 'detail-h', 'data-option': o.id },
        h(
          'header',
          null,
          h('p', { class: 'exhibit-label' }, isRec ? '보고 있는 안 · 추천안' : `보고 있는 안 · ${o.isPartial ? '부분 충족 대안' : '대안'}`),
          h('h2', { id: 'detail-h', tabindex: '-1' }, o.title),
          !isRec
            ? h(
                'p',
                { class: 'viewing-note' },
                '추천안이 아닌 안입니다. 맨 위 결론은 추천안 기준입니다. ',
                h('button', { type: 'button', class: 'btn-text no-print', onclick: () => primary && selectOption(primary.id, true) }, '추천안 보기'),
              )
            : null,
          h('p', { class: 'judgment' }, o.judgment),
          h(
            'nav',
            { class: 'jumps no-print', 'aria-label': '이 안에서 바로 가기' },
            h('button', { type: 'button', class: 'btn-text', onclick: () => jumpTo('cost-h') }, '비용'),
            h('button', { type: 'button', class: 'btn-text', onclick: () => jumpTo('tl-h') }, '시간표'),
            h('button', { type: 'button', class: 'btn-text', onclick: () => jumpTo('map-h') }, '지도'),
            h('button', { type: 'button', class: 'btn-text', onclick: () => jumpTo('unv-h') }, '근거와 출처'),
            rec.options.length > 1 ? h('button', { type: 'button', class: 'btn-text', onclick: back }, '비교로 돌아가기') : null,
          ),
        ),
        h(
          'section',
          { class: 'exhibit cost-block', 'aria-labelledby': 'cost-h' },
          h('h3', { id: 'cost-h', tabindex: '-1' }, '1인 비용 구성'),
          costTable(o),
          h(
            'p',
            { class: 'exhibit-note' },
            `${TERMS.unknown}: 공식 단가를 찾지 못함 · ${TERMS.unestimated}: 입력하지 않음($0 아님) · ${TERMS.conditional}: 대표단 경로 가정 · ${TERMS.confirmed}: 공개 정가. 입장비만 예산과 비교하며 항공·숙박·서비스 수수료는 넣지 않습니다.`,
            // 추천안의 손익분기는 맨 위 ‘판단이 바뀔 수 있는 조건’에 이미 있다. 다른 안을 볼 때만 여기서 밝힌다.
            !isRec && o.pass.breakEvenAddonUsd !== null && prem ? ` 트랙 추가금 합계가 ${usd(o.pass.breakEvenAddonUsd)} 이상이면 Premium(${usd(prem.spend.known)}) 쪽 입장비가 같거나 낮습니다.` : '',
            o.pass.tier ? ` 가격 기준: ${o.pass.tier.label}.` : '',
          ),
        ),
        h(
          'div',
          { class: 'exhibit detail-grid' },
          h('section', { class: 'timeline-col', 'aria-labelledby': 'tl-h' }, h('h3', { id: 'tl-h', class: 'col-label', tabindex: '-1' }, `시간표 · ${EVENT.timezoneLabel}`), timeline(o)),
          h(
            'section',
            { class: 'map-col', 'aria-labelledby': 'map-h' },
            h('h3', { id: 'map-h', class: 'col-label', tabindex: '-1' }, '동선 개략도 · 비축척(실제 거리·통로 아님)'),
            map,
            mapLegend(),
            mapCaption,
            h('h4', { class: 'route-text-h' }, '텍스트 동선'),
            h('ol', { class: 'route-text' }, o.routeText.map((t) => h('li', null, t.replace(/^\d+\.\s*/, '')))),
            h('p', { class: 'small' }, '정확한 길찾기: ', sourceLink('CES 공식 지도(LVCC Campus)', EVENT.officialMapUrl)),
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
              : h('ul', { class: 'plain-list' }, o.skipped.map((sk) => h('li', null, h('span', { class: sk.isMust ? 'must-drop' : '' }, sk.label), h('span', { class: 'block small muted' }, sk.reason)))),
          ),
          h(
            'section',
            { class: 'no-print', 'aria-labelledby': 'extra-h' },
            h('h3', { id: 'extra-h', class: 'col-label' }, '같은 날 더 넣을 수 있는 활동'),
            o.extras.length === 0 ? h('p', { class: 'small' }, '없음') : h('ul', { class: 'plain-list' }, o.extras.map((x) => h('li', null, x.label, ` · ${x.relation}`, h('span', { class: 'block small muted' }, x.note)))),
          ),
        ),
        h(
          'section',
          { class: 'exhibit unverified', 'aria-labelledby': 'unv-h' },
          h('h3', { id: 'unv-h', class: 'col-label', tabindex: '-1' }, '주석 — 확인되지 않은 항목'),
          h('ol', { class: 'notes-list' }, notes.map((u) => h('li', null, u))),
          routeSources(o, brief),
        ),
      ),
    );
    if (selectedStop !== null) selectStop(selectedStop, 'list');
  }

  /* ---------- 참고: 제외한 활동·확인 필요(중복 없이)·계획 가정 ---------- */
  const exclusions = rec.exclusions.filter((e) => e.isTarget || !e.codes.includes('other-day'));
  const excludedLabels = new Set(exclusions.map((e) => activityLabel(act(e.activityId), ds)));
  const needsCheck = rec.needsCheck.filter((n) => !excludedLabels.has(n.label));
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
          ? h('p', { class: 'small' }, '자격·시간 때문에 제외한 활동이 없습니다.')
          : h(
              'ul',
              { class: 'plain-list' },
              exclusions.map((e) => h('li', null, activityLabel(act(e.activityId), ds), e.priority ? ` (${e.priority === 'must' ? TERMS.must : TERMS.nice})` : '', h('span', { class: 'block small muted' }, e.reasons.join(' ')))),
            ),
      ),
      h(
        'section',
        { 'aria-labelledby': 'nc-h' },
        h('h2', { id: 'nc-h', class: 'col-label' }, '확인이 필요한 것'),
        needsCheck.length === 0 && rec.meetings.length === 0
          ? h('p', { class: 'small' }, '추가로 확인할 항목이 없습니다.')
          : h(
              'ul',
              { class: 'plain-list' },
              needsCheck.map((n) => h('li', null, n.label, h('span', { class: 'block small muted' }, n.text))),
              rec.meetings.map((m) =>
                h(
                  'li',
                  null,
                  `${m.companyName} 담당팀 미팅 희망(${m.priority === 'must' ? TERMS.must : TERMS.nice})`,
                  h('span', { class: 'block small muted' }, `일정이 아닙니다. 공식 경로로 별도 요청합니다.${m.inRouteStopNumber ? ` 루트 ${m.inRouteStopNumber}번에서 문의 경로를 확인하세요.` : ''}`),
                ),
              ),
            ),
      ),
    ),
    h(
      'details',
      { class: 'exhibit basis no-print' },
      h('summary', { id: 'basis-h' }, '계획 가정과 전체 공통 출처'),
      h('ol', { class: 'notes-list' }, rec.assumptions.map((t) => h('li', null, t))),
      h(
        'p',
        { class: 'small muted' },
        `패스 정가: ${PRICING.tiers.map((t) => `${t.from ? `${t.from}~` : ''}${t.until}${t.from ? '' : '까지'} Standard ${usd(t.standard)} / Premium ${usd(t.premium)}`).join(', ')}. 개별 트랙 단가는 확인하지 못했습니다. 대표단 혜택은 초청 확보와 전용 경로 이용을 가정할 때만 조건부로 반영합니다.`,
      ),
      h('ul', { class: 'source-list' }, [...COMMON_SOURCES, ...DELEGATION_SOURCES.filter((d) => !COMMON_SOURCES.includes(d))].map((src) => h('li', null, sourceLink(src.label, src.url)))),
      h('p', { class: 'muted small' }, `데이터 확인일 ${DATA_VERIFIED_AT}. 패스 필터만으로 개별 초청·좌석을 보장하지 않습니다.`),
    ),
  );

  const node = h(
    'section',
    { class: 'band-paper page results', 'data-status': rec.status },
    h('div', { class: 'wrap' }, header, conflictBox, compare, detailHost, rec.options.length === 0 ? noRouteHelp() : null, conditions, lower),
  );

  updateCompareSelection();
  renderDetail();
  return { title: `루트 비교 · ${productTitle()}`, node };
};

function noRouteHelp(): Child {
  // 이유 문장은 제목 아래(verdict-reason)에 이미 있으므로 여기서는 고칠 곳만 안내한다
  return h('section', { class: 'no-route' }, h('h2', null, '추천할 루트가 없습니다'), h('p', { class: 'small' }, '아래 ‘이 판단의 조건’에서 해당 항목을 바로 고칠 수 있습니다.'));
}

/** 인쇄·화면 공통: 보고 있는 안에 실제로 쓰인 출처와 확인일만 모은다. */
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
    h('h3', { id: 'rs-h' }, '이 안의 출처와 확인일'),
    h('ul', { class: 'plain-list' }, [...seen.values()].map((src) => h('li', null, sourceLink(src.label, src.url), ` · 확인일 ${src.verifiedAt}`))),
  );
}
