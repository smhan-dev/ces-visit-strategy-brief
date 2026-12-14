import {purchasePanel} from './requestedPasses.js';
import {movementSummary} from '../engine/movement.js';
import { companyCards, companyRationale } from './companyCards.js';
import { scheduledBoothIds } from '../events/ces2027/companyCatalog.js';
import { DATA_VERIFIED_AT, EVENT } from '../config.js';
import { COUNTERPART_LABELS, DATE_SHORT, NEXT_STEP_LABELS, PRODUCT_LABELS } from '../data/labels.js';
import { PRICING } from '../data/pricing.js';
import { CES_DATASET } from '../events/ces2027/program.js';
import { COMMON_SOURCES, DELEGATION_SOURCES, PASS_SOURCES } from '../data/sources.js';
import { activityLabel, usd, venueText } from '../engine/format.js';
import { buildMemo } from '../engine/memo.js';
import { planCesVisit } from '../events/ces2027/plan.js';
import { rangeText } from '../engine/time.js';
import type { Activity, Brief, CostBreakdown, PassOption, Recommendation, RouteOption, SourceRef } from '../engine/types.js';
import { compareView } from './passComparison.js';
import { briefToDraft, validateAll } from '../engine/validate.js';
import { shortActivityName, shortVerdict } from '../engine/verdict.js';
import { getActiveSlot, getDraft, getUi, isSubmitted, loadExample, setActiveSlot, setUi } from '../store.js';
import { sourceLink } from './links.js';
import type { View, ViewContext } from '../router.js';
import { h, srOnly, type Child } from './dom.js';
import { productTitle } from './layout.js';
import { appHref } from '../base.js';
import { mapLegend, renderMap } from './map.js';
import { answerItems, answersList, clearControl, jumpTo, moneyNode, takeFlash, TERMS } from './shared.js';

const ds = CES_DATASET;
const act = (id: string): Activity => ds.activities.find((a) => a.id === id)!;

function sourceLinks(sources: SourceRef[], verifiedAt: string): HTMLElement {
  return h('span', { class: 'sources' }, '출처 ', sources.map((src, i) => [i > 0 ? ', ' : '', sourceLink(src.label, src.url)]), ` · 확인일 ${verifiedAt}`);
}

function budgetShort(p: PassOption): string {
  const b = p.budget;
  if (b.status === 'within') return `충족 · 남는 금액 ${usd(b.diff ?? 0)}`;
  if (b.status === 'over') return b.diff === null ? '초과 · 추가금 미확인' : `확인된 금액만으로 ${usd(b.diff)} 초과`;
  if (b.status === 'undetermined') return `확인 불가 · 추가금 ${TERMS.unknown}`;
  return `예산 ${TERMS.undecided}`;
}

function accessText(a: Activity): string {
  if (a.facts.program) return a.facts.program.admission;
  const ac = a.facts.access;
  if (ac.kind === 'standard') return 'Standard로 입장';
  if (ac.kind === 'track') return `${ds.tracks.find((t) => t.id === ac.trackId)?.name ?? ac.trackId} 트랙 또는 Premium${a.facts.seating === 'first-come' ? ', 좌석 선착순' : ''}`;
  return '초청 전용';
}

/** 예산 충족 칸: 가장 싼 패스 선택지 기준. 추가금이 미확인이면 단정하지 않고 ‘확인 불가’ */
function budgetCell(o: RouteOption, budget: number | null): { text: string; cls: string } {
  if (budget === null) return { text: TERMS.undecided, cls: '' };
  const available = o.pass.options.filter((p) => !p.unavailable);
  if (!available.length) return { text: '구매 불가', cls: 'warn' };
  const fits = available.find((p) => !p.conditional && p.budget.status === 'within');
  if (fits) return { text: available.length === 1 ? '충족' : fits.shortLabel + ' 충족', cls: 'ok' };
  if (available.some((p) => p.conditional && p.budget.status === 'within')) return {text:'조건부 충족',cls:'warn'};
  if (available.some((p) => p.budget.status !== 'over')) return { text: '확인 불가', cls: 'warn' };
  if (available.some((p) => p.budget.diff === null)) return {text:'초과 · 금액 미확인',cls:'bad'};
  return {text: usd(Math.min(...available.map((p) => p.budget.diff!))) + ' 초과', cls: 'bad'};
}

/**
 * 비용·입장 조건: 표만으로 알 수 없는 조건을 짧은 문장으로. 추가금이 미확인이면 추천을 단정하지 않고
 * 어떤 금액에서 예산 안에 드는지, 어디서 Premium이 더 싸지는지를 밝힌다.
 */
function termLines(rec: Recommendation, budget: number | null): string[] {
  const out: string[] = [];
  const passNeeds = new Map<string, string[]>();
  for (const o of rec.options) {
    if (o.pass.mode !== 'standard-or-premium' && o.pass.mode !== 'premium-only') continue;
    const seat = o.stops.some((s) => act(s.activityId).facts.seating === 'first-come');
    const need = `${o.pass.options.map((p) => p.label).join(' 또는 ')} 패스 필요.${seat ? ' 좌석은 선착순이라 별도 확인.' : ''}`;
    passNeeds.set(need, [...(passNeeds.get(need) ?? []), o.title]);
  }
  for (const [need, names] of passNeeds) out.push(`${names.join('·')}: ${need}`);
  const withUnknown = rec.options.find((o) => o.pass.options.some((p) => p.spend.unknown.length));
  if (withUnknown) {
    const p = withUnknown.pass.options.find((x) => x.spend.unknown.length)!;
    const prem = withUnknown.pass.options.find((x) => x.id === 'premium');
    const parts: string[] = [];
    if (budget !== null) {
      const room = budget - p.spend.known;
      parts.push(room >= 0 ? `${usd(room)} 이하면 입장 예산 ${usd(budget)} 안` : `확인된 금액만으로 입장 예산을 ${usd(-room)} 넘음`);
    }
    if (withUnknown.pass.breakEvenAddonUsd !== null && prem) parts.push(`${usd(withUnknown.pass.breakEvenAddonUsd)} 이상이면 Premium(${usd(prem.spend.known)}) 쪽이 같거나 저렴`);
    out.push(`${p.spend.unknown.map((u) => u.label).join(', ')} ${TERMS.unknown}${parts.length ? `: ${parts.join(', ')}` : '. 공식 단가를 찾지 못했습니다.'}`);
  }
  if (rec.options.some((o) => o.pass.options.some((p) => p.conditional))) out.push(`대표단 ${TERMS.conditional} 금액: 초청 확보와 전용 경로 등록이 확인돼야 적용.`);
  const invites = rec.exclusions.filter((e) => e.isTarget && e.codes.includes('invite-only') && !e.codes.includes('other-day'));
  if (invites.length) out.push(`초청 전용 행사 ${invites.length}개는 일정에서 뺌(패스로 입장을 확정할 수 없음).`);
  return out;
}

function emptyState(ctx: ViewContext, kind: 'none' | 'draft' | 'invalid', message?: string) {
  const flash = takeFlash();
  const title = kind === 'invalid' ? '입력에 확인할 항목이 있습니다.' : kind === 'draft' ? '입력 중인 방문 조건이 있습니다.' : '아직 비교할 일정이 없습니다.';
  const body =
    message ??
    (kind === 'invalid'
      ? '조건을 고치면 다시 계산합니다.'
      : kind === 'draft'
        ? '방문 조건 3단계를 마치고 부스 후보를 거쳐 오면 일정 비교가 나타납니다.'
        : '방문 조건을 입력하거나 방문 계획 예시를 먼저 볼 수 있습니다.');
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
          kind === 'none' ? '방문 계획 만들기' : kind === 'draft' ? '이어서 입력' : '조건 수정',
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
          '방문 계획 예시 보기',
        ),
      ),
    ),
  );
  return { title: `일정 비교 · ${productTitle()}`, node };
}

export const routesView: View = (ctx) => {
  const slot = getActiveSlot();
  const draft = getDraft(slot);
  if (!isSubmitted(slot)) {
    const started = draft.role !== '' || draft.interests.length > 0 || draft.targets.length > 0 || draft.companyName !== '';
    return emptyState(ctx, started ? 'draft' : 'none');
  }
  if ((draft.visitDays?.length ?? 0) > 1) return compareView(ctx);
  const v = validateAll(draft);
  if (!v.brief) return emptyState(ctx, 'invalid', v.errors.map((e) => e.message).join(' '));
  // 부스 발견과 같은 계산 경로: 발견 → 선택한 부스 정리 → 루트 계산
  const plan = planCesVisit(v.brief);
  const { rec, selection } = plan;
  const brief = selection.brief;
  // 현재 조건에서 빠진 기업 활동·부스는 계산에서만 빼고 고객의 저장값은 덮어쓰지 않는다.
  const ui = getUi();
  const primary = rec.options[0] ?? null;
  let option: RouteOption | null = rec.options.find((o) => o.id === ui.optionId) ?? primary;
  let selectedStop: number | null = option && ui.stopNumber !== null && option.stops.some((s) => s.number === ui.stopNumber) ? ui.stopNumber : null;
  const flash = takeFlash();

  /* ---------- 첫 화면: 선택을 가르는 사실 한 문장 → 안끼리 나란히 → 비용·입장 조건 ---------- */
  const subLine = [
    `${DATE_SHORT[brief.date]} ${brief.availStart}–${brief.availEnd}`,
    brief.budgetUsd === null ? `입장 예산 ${TERMS.undecided}` : `입장 예산 ${usd(brief.budgetUsd)}`,
    '1인 기준',
  ].join(' · ');
  const proposedCompanies = plan.companyMatches.priority;
  const conditional = plan.companyMatches.conditional;
  const onlyConditional = proposedCompanies.length === 0 && conditional.length > 0;
  const matchesById = new Map([...proposedCompanies, ...conditional].map((m) => [m.company.id,m]));
  const assessments = plan.requestedPasses.groups;
  // A confirmed alternative can exceed the target even if the cheapest track is still unpriced.
  const mustOver = assessments.find((g) => g.title === '필수 방문' && g.state === 'over-target' &&
    brief.budgetUsd !== null && (g.lower > brief.budgetUsd || (g.lower === brief.budgetUsd && g.decision?.openLower)));
  const budgetConflict = rec.budgetIssue;
  const accessIssue = assessments.find((g) => g.title === '필수 방문' && ['ineligible','check-access','exclusive'].includes(g.state));
  const statusText = budgetConflict ? budgetConflict.text : onlyConditional ? `검토한 전시사 ${plan.companyMatches.reviewed}곳 중 현재 조건에서 우선 추천할 수 있는 기업은 0곳입니다. 희망 상대는 ${COUNTERPART_LABELS[brief.counterpart]}${brief.salesMarket ? ' · '+brief.salesMarket+' 시장' : ''}입니다.` : !plan.visits.length && !proposedCompanies.length && rec.status === 'empty' ? (rec.reasonPoints.find((p) => p.kind === 'status')?.text ?? null) : null;
  const terms = termLines(rec, brief.budgetUsd);
  const header = h(
    'header',
    { class: 'result-head' },
    slot === 'example'
      ? h(
          'div',
          { class: 'notice no-print' },
          h('p', null, '가상 기업 예시입니다.'),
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
    h('h1', { class: 'verdict no-print' }, budgetConflict ? (budgetConflict.kind === 'over-limit'
        ? (budgetConflict.scope === 'must' ? '필수 방문과 절대 예산을 동시에 충족할 수 없습니다.' : '선택한 활동을 절대 예산 안에서 넣을 수 없습니다.')
        : '절대 예산 이내의 구매 여부를 확인해야 합니다.')
      : accessIssue ? (accessIssue.state === 'check-access' ? '필수 방문의 입장 조건을 확인해야 합니다.' : '선택한 필수 활동을 모두 이용할 수 없습니다.') : rec.status === 'empty' && plan.visits.length ? '선택한 방문 · 추가 확인' : rec.status === 'empty' && onlyConditional ? '거래 조건 확인이 필요합니다' : rec.status === 'empty' && proposedCompanies.length ? '기업 방문 제안' : shortVerdict(rec, ds)),
    h('p', { class: 'verdict print-only', id: 'print-verdict', role: 'heading', 'aria-level': '1' }, option ? `선택한 일정 · ${option.title}` : '선택한 일정'),
    h('p', { class: 'verdict-sub' }, subLine),
    statusText ? h('p', { class: 'verdict-reason' }, statusText) : null,
    onlyConditional && !option ? h('p',{class:'small'},'방문 시각과 추가 입장비는 거래 역할과 입장 조건을 확인한 후 산정합니다.') : null,
    mustOver && brief.budgetUsd !== null ? h('p',{class:'verdict-reason'}, mustOver.lower === brief.budgetUsd ? '유료 추가금 때문에 희망 예산을 초과합니다. 초과액은 미확인입니다.' : `선택한 필수 활동의 확인된 입장비가 희망 예산을 ${usd(mustOver.lower - brief.budgetUsd)} 초과합니다.`) : null,
    // 인쇄물은 펼침 조건 목록을 싣지 않으므로 누구의 무엇을 위한 판단인지 한 줄로 남긴다
    h(
      'p',
      { class: 'condition-line print-only' },
      `작성 기준: ${PRODUCT_LABELS[brief.productCategory]}${brief.productName ? ` · ${brief.productName}` : ''} · 만날 상대 ${COUNTERPART_LABELS[brief.counterpart]} · 방문 목표 ${NEXT_STEP_LABELS[brief.nextStep]}`,
    ),
  );

  /* ---------- 충돌: 필수 일정을 모두 넣지 못한 이유 ---------- */
  const conflictBox =
    rec.conflicts.length > 0
      ? h(
          'section',
          { class: 'problem conflicts', 'aria-labelledby': 'conf-h' },
          h('h2', { id: 'conf-h' }, rec.options.length ? '모두 넣지 못한 필수 일정' : '충돌 원인과 완화할 조건'),
          h('ul', null, rec.conflicts.map((c) => h('li', null, c.text, c.relax ? h('span', { class: 'block small' }, `완화 조건: ${c.relax}`) : null))),
        )
      : null;

  /* ---------- 비교: 안을 열로, 판단할 항목을 행으로(모바일에서도 나란히) ---------- */
  const detailHost = h('div', { class: 'detail-host' });
  const compareCells: HTMLElement[] = [];

  const selectOption = (id: string, focus: boolean) => {
    const o = rec.options.find((x) => x.id === id);
    if (!o) return;
    option = o;
    const printVerdict = document.getElementById('print-verdict');
    if (printVerdict) printVerdict.textContent = `선택한 일정 · ${o.title}`;
    selectedStop = null;
    setUi({ optionId: o.id, stopNumber: null });
    updateCompareSelection();
    renderDetail();
    if (focus) jumpTo('detail-h');
  };

  function updateCompareSelection() {
    for (const el of compareCells) {
      const on = el.dataset.option === option?.id;
      el.classList.toggle('is-viewing', on);
      if (el.matches('button.view-btn')) el.setAttribute('aria-pressed', String(on));
      el.querySelector('.viewing')?.classList.toggle('on', on);
    }
  }

  // 필수 일정: 부스 먼저, 그다음 발표(각각 목표에 넣은 순서)
  const mustIds = [...new Set(rec.options.flatMap((o) => [...o.mustMet, ...o.mustMissed]))].sort(
    (x, y) =>
      Number(act(x).type !== 'booth') - Number(act(y).type !== 'booth') ||
      brief.targets.findIndex((t) => t.refId === x) - brief.targets.findIndex((t) => t.refId === y),
  );
  const hasExtras = rec.options.some((o) => o.stops.some((st) => !st.isMust));
  const cell = (o: RouteOption, ...children: Child[]) => {
    const td = h('td', { 'data-option': o.id }, ...children);
    compareCells.push(td);
    return td;
  };
  const rowOf = (label: Child, cells: HTMLElement[], cls = '') => h('tr', { class: cls }, h('th', { scope: 'row' }, label), cells);
  const compare =
    rec.options.length > 0
      ? h(
          'section',
          { class: 'compare-section no-print', 'aria-labelledby': 'cmp-h' },
          h('h2', { id: 'cmp-h', class: 'col-label', tabindex: '-1' }, rec.options.length > 1 ? '일정 비교' : '일정 요약'),
          h(
            'table',
            { class: `compare n${rec.options.length}` },
            h('caption', { class: 'sr-only' }, '안별 필수 일정, 1인 입장비, 예산 충족, 건물 이동'),
            h('colgroup', null, h('col', { class: 'col-label' }), rec.options.map(() => h('col', null))),
            h(
              'thead',
              null,
              h(
                'tr',
                null,
                h('td', null),
                rec.options.map((o) => {
                  const th = h(
                    'th',
                    { scope: 'col', 'data-option': o.id },
                    h('span', { class: 'opt-title' }, o.title),
                    h('span', { class: 'viewing' }, h('span', { class: 'mk mk-dot', 'aria-hidden': 'true' }), '선택한 일정'),
                  );
                  compareCells.push(th);
                  return th;
                }),
              ),
            ),
            h(
              'tbody',
              null,
              rowOf(
                '필수 일정',
                rec.options.map((o) => cell(o, o.mustTotal === 0 ? '지정 없음' : h('span', { class: o.mustMissed.length ? 'must-drop' : '' }, h('span', { class: 'num' }, `${o.mustMet.length}/${o.mustTotal}`), ' 충족'))),
              ),
              mustIds.map((id) => {
                const a = act(id);
                return rowOf(
                  shortActivityName(a, ds),
                  rec.options.map((o) =>
                    o.mustMet.includes(id)
                      ? cell(o, h('span', { class: 'mark-ok' }, h('span', { class: 'mk mk-check', 'aria-hidden': 'true' }), a.type === 'booth' ? '방문' : '참석'))
                      : cell(o, h('span', { class: 'must-drop' }, h('span', { class: 'mk mk-cross', 'aria-hidden': 'true' }), '포기')),
                  ),
                  'must-row',
                );
              }),
              rowOf(
                '1인 입장비',
                rec.options.map((o) => {
                  const [p0, p1] = o.pass.options;
                  return cell(
                    o,
                    p0 ? moneyNode(p0) : '—',
                    // 선택지가 둘이면 필요한 패스 조합은 아래 ‘비용·입장 조건’이 한 번 말한다
                    p0 && !p1 ? h('span', { class: 'sub' }, p0.label) : null,
                    p1 ? h('span', { class: 'sub' }, `또는 ${p1.label} `, moneyNode(p1)) : null,
                  );
                }),
                'cost-row',
              ),
              rowOf(
                '예산 충족',
                rec.options.map((o) => {
                  const b = budgetCell(o, brief.budgetUsd);
                  return cell(o, h('span', { class: `budget ${b.cls}` }, b.text));
                }),
              ),
              rowOf(
                '건물 이동',
                rec.options.map((o) => cell(o, h('span', { class: 'num' }, `${o.moves}회`))),
              ),
              // 판단을 가르는 행(필수·비용·예산·이동)을 먼저, 덧붙는 추천 일정은 뒤에
              hasExtras
                ? rowOf(
                    '추천 일정',
                    rec.options.map((o) => {
                      const extra = o.stops.filter((st) => !st.isMust).map((st) => shortActivityName(act(st.activityId), ds));
                      return cell(o, extra.length ? h('ul', { class: 'cell-list' }, extra.map((x) => h('li', null, x))) : '없음');
                    }),
                  )
                : null,
              h(
                'tr',
                { class: 'view-row' },
                h('th', { scope: 'row' }, srOnly('일정')),
                rec.options.map((o) => {
                  const btn = h(
                    'button',
                    { type: 'button', class: 'btn btn-secondary view-btn', 'data-option': o.id, 'aria-pressed': 'false', onclick: () => selectOption(o.id, true) },
                    h('span', { class: 'mk mk-dot', 'aria-hidden': 'true' }),
                    '일정 보기',
                    h('span', { class: 'sr-only' }, ` — ${o.title}`),
                  );
                  compareCells.push(btn);
                  return cell(o, btn);
                }),
              ),
            ),
          ),
          h('p', { class: 'exhibit-note' }, `주: ${TERMS.unknown}은 공식 단가를 찾지 못한 추가금, 건물 이동은 다른 홀·장소로 옮기는 횟수입니다. 같은 일정을 순서만 바꾼 안은 뺐습니다.`),
        )
      : null;

  const termsBox = terms.length
    ? h('section', { class: 'terms no-print', 'aria-labelledby': 'terms-h' }, h('h2', { id: 'terms-h', class: 'col-label' }, '비용·입장 조건'), h('ul', null, terms.map((t) => h('li', null, t))))
    : null;

  const actions = h(
    'nav',
    { class: 'jumps no-print', 'aria-label': '이 화면에서 할 일' },
    h('button', { type: 'button', class: 'btn-text', onclick: () => openConditions() }, '조건 확인·수정'),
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
    primary ? h('button', { type: 'button', class: 'btn-text', onclick: () => jumpTo('tl-h') }, '시간표·지도') : null,
    primary ? h('button', { type: 'button', class: 'btn-text', onclick: () => jumpTo('cost-h') }, '비용 구성') : null,
  );

  /* ---------- 이 판단의 조건(항목·현재 값·그 항목 수정) ---------- */
  // 결론을 바꾸는 조건은 맨 위 ‘조건:’ 줄에 늘 보인다. 전체 입력(11항목)과 항목별 수정은 요청할 때 펼친다.
  const conditionsBox = h(
    'details',
    // 루트가 없으면 고칠 조건이 이 화면의 주 행동이라 처음부터 펼친다
    { class: 'exhibit conditions', id: 'conditions', open: rec.options.length === 0 },
    h('summary', { id: 'cond-h' }, '입력한 조건 전체 · 항목별 수정'),
    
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
    const cellFor = (c: CostBreakdown, p: PassOption, i: number, kind: CostBreakdown['rows'][number]['kind']): HTMLElement => {
      const rows = c.rows.filter((r) => r.kind === kind);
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
              : r.status === 'known' && r.amount === 0 && (r.kind === 'transport' || r.kind === 'meals')
                ? '입력값 $0'
                : '';
      return h('td', { class: `num-col st-${r.status}`, 'data-label': optName(p, i) }, h('span', { class: 'num' }, amount), state ? h('span', { class: 'state' }, state) : null);
    };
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
        row(listDiffers ? '지금부터 입장비' : '입장비(패스 정가)', opts.map((p, i) => cellFor(costOf(p.id), p, i, 'entry'))),
        opts.some((p) => p.spend.unknown.length || p.tickets?.length) ? row(opts.some((p) => p.tickets?.length) ? '별도 티켓' : '트랙·업그레이드 추가금', opts.map((p, i) => cellFor(costOf(p.id), p, i, 'addon')), 'addon') : null,
        row('현지 교통비', opts.map((p, i) => cellFor(costOf(p.id), p, i, 'transport'))),
        row('식비', opts.map((p, i) => cellFor(costOf(p.id), p, i, 'meals'))),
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

  /** 한 장소(공동관)에 필수·선택 기업이 섞이면 기업마다 구분을 붙인다. */
  function visitNames(activityId: string): string {
    const here = plan.visits.filter((v) => v.activityId === activityId);
    const optional = new Set(brief.optionalCompanyVisits ?? []);
    const mixed = here.some((v) => optional.has(v.id)) && here.some((v) => !optional.has(v.id));
    return here.map((v) => mixed ? `${v.companyName}(${optional.has(v.id) ? TERMS.nice : TERMS.must})` : v.companyName).join(', ');
  }

  function timeline(o: RouteOption): HTMLElement {
    const items: HTMLElement[] = [];
    const pause = () => h('li', { class: 'pause' }, h('span', { class: 'num' }, rangeText(o.lunch!.start, o.lunch!.end)), '점심·휴식 여유 (장소 미지정)');
    o.stops.forEach((st, i) => {
      if (o.lunch && o.lunch.start >= (o.stops[i - 1]?.end ?? 0) && o.lunch.end <= st.start) items.push(pause());
      const a = act(st.activityId);
      const company = ds.companies.filter((c) => a.facts.companyIds.includes(c.id));
      const movement = st.movement;
      const visitMatches = [...new Set(plan.visits.filter((v) => v.activityId === a.id).map((v) => v.companyId))]
        .flatMap((id) => matchesById.get(id) ?? []);
      const role = st.isMust ? TERMS.must : st.isNice ? TERMS.nice : '추천';
      items.push(
        h(
          'li',
          { class: `stop${selectedStop === st.number ? ' is-selected' : ''}`, 'data-stop': st.number, id: `stop-${st.number}` },
          movement ? h('p', {class:`transition ${st.transition}`, 'data-arrival':movement.status},
            movementSummary(movement),
            movement.minutes === null && !movement.steps.length ? ' · 출입구와 연결 통로의 소요시간을 확인해야 합니다.' : null) : null,
          movement?.steps.length ? h('ol',{class:'small transport-leg'},movement.steps.map((step) =>
            h('li',null,step.text,' ',step.sources.map((source) => [sourceLink(source.label,source.url),' '])))) : null,
          h(
            'button',
            { type: 'button', class: 'stop-num', 'aria-pressed': String(selectedStop === st.number), 'aria-label': `${st.number}번 방문지를 지도에서 표시`, onclick: () => selectStop(st.number, 'list') },
            h('span', { class: 'dot', 'aria-hidden': 'true' }, String(st.number)),
          ),
          h(
            'div',
            { class: 'stop-headtext' },
            h('p', { class: 'stop-time' }, h('span', { class: 'num' }, rangeText(st.start, st.end)), st.timeKind === 'official' ? '공식 시각' : '방문 제안(운영시간 아님)'),
            h('h4', { class: 'stop-title' }, a.type === 'booth' ? activityLabel(a, ds) : a.facts.title, h('span', { class: 'role' }, role)),
            plan.visits.some((v) => v.activityId === a.id)
              ? h('p', {class:'small'}, '선택한 기업 · ', visitNames(a.id)) : null,
            h('p', { class: 'stop-venue' }, venueText(a), ' · ', accessText(a)),
            h('p', { class: 'sel-mark', hidden: selectedStop !== st.number }, '지도에서 선택됨'),
          ),
          h(
            'div',
            { class: 'stop-body' },
            h('p', null, h('span', { class: 'label' }, '이유'), st.reasons.slice(0, 2).join(' ') || '관심 주제와 일정이 맞는 활동입니다.'),
            visitMatches.length ? visitMatches.map((m) => h('div',null,
              visitMatches.length > 1 ? h('strong',null,m.company.name) : null, companyRationale(m),
              m.company.participation ? h('p',{class:'small'},m.company.participation.text,' ',
                sourceLink('참가 근거',m.company.participation.source)) : null)) :
              h('p', { class: 'question' }, h('span', { class: 'label' }, '질문'), st.question),
            st.meetingNote ? h('p', { class: 'stop-warn' }, '미팅 미확정 · 해당 기업에 직접 문의') : null,
            h('p', { class: 'meta' }, company.length ? company.map((c) => `${c.name} — ${c.intro}`).join(' ') : a.facts.descriptionKo, ' ', sourceLinks(a.facts.sources, a.facts.verifiedAt)),
          ),
        ),
      );
    });
    if (o.lunch && o.stops.length && o.lunch.start >= o.stops[o.stops.length - 1]!.end) items.push(pause());
    return h('ol', { class: 'timeline' }, items);
  }

  const companyHost = h('div', {class:'proposed-companies'});
  function renderDetail() {
    const timed = new Set(option?.stops.map(s => s.activityId));
    const waiting = proposedCompanies.filter(m => !timed.has(scheduledBoothIds[m.company.id]) &&
      !plan.visits.some((v) => v.companyId === m.company.id && v.activityId && timed.has(v.activityId)));
    const pending = plan.visits.filter((v) => !v.activityId || !timed.has(v.activityId));
    companyHost.replaceChildren();
    if (pending.length) companyHost.append(h('section', {class:'saved-visits exhibit'},
      h('h2', {class:'col-label'}, '선택한 방문 · 추가 확인'),
      h('ul', {class:'visit-choices'}, pending.map((v) => h('li', null,
        h('strong', null, v.companyName + ' · ' + v.label), h('p', {class:'small'}, v.note),
        matchesById.has(v.companyId) ? companyRationale(matchesById.get(v.companyId)!, '사전에 확인할 질문') : null,
        h('p', {class:'small'}, v.activityId ? '현재 일정안에 배치되지 않았습니다.' : '시간·비용 미정 · 일정 합계에서 제외했습니다.'),
        v.sources.map((s) => [sourceLink(s.label,s.url), ' ']))))));
    if (onlyConditional) {
      const unsaved = conditional.filter((m) => !plan.visits.some((v) => v.companyId === m.company.id));
      const panel = companyCards('거래 역할을 확인할 기업', unsaved);
      if (panel) companyHost.append(panel);
    }
    if (waiting.length) {
      const panel = companyCards('방문 제안 · 시간 미정', waiting);
      if (panel) companyHost.append(panel, h('p', {class:'small muted'}, '방문 시각과 접근 조건은 추가 확인이 필요합니다. 시간표와 비용 합계에는 포함되지 않습니다.'));
    }
    if (!option) {
      detailHost.replaceChildren();
      return;
    }
    const o = option;
    const companyNotes = plan.visits.map((v) => {
      const stop = o.stops.find((s) => s.activityId === v.activityId);
      return `${stop ? stop.number + '번 방문' : '추가 확인'} · ${v.companyName} · ${v.label} · ${v.note} ${v.sources.map((s) => s.url).join(' ')}`;
    });
    const businessNotes = [...new Set(plan.visits.map((v) => v.companyId))].flatMap((id) => {
      const match = matchesById.get(id);
      if (!match) return [];
      const facts = [...new Set([match.company.product,match.capability.evidence,
        ...(match.company.participation ? [match.company.participation] : [])])];
      return [match.company.name,...facts.map((f) => f.text + ' ' + f.source),
        ...match.missing,'확인할 질문 · ' + match.capability.question];
    });
    const memo = [buildMemo(brief, rec, o, ds), ...companyNotes, ...businessNotes].join('\n');
    const fallbackArea = h('textarea', { class: 'memo-text', rows: 12, readonly: true, 'aria-label': '미팅 준비 메모' }) as HTMLTextAreaElement;
    fallbackArea.value = memo;
    const fallback = h('div', { class: 'memo-fallback', hidden: true }, h('p', { class: 'small' }, '아래 메모를 선택해 복사할 수 있습니다.'), fallbackArea);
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
      if (ok) copyStatus.textContent = '미팅 준비 메모를 복사했습니다.';
      else {
        copyStatus.textContent = '자동 복사를 사용할 수 없습니다. 아래 메모를 선택해 복사할 수 있습니다.';
        fallback.hidden = false;
        fallbackArea.focus();
        fallbackArea.select();
      }
    };
    const mapCaption = h('p', { class: 'map-caption', 'aria-live': 'polite' }, '시간표와 지도의 번호는 방문 순서입니다.');
    const map = renderMap(o, (n) => selectStop(n, 'map'));
    const prem = o.pass.options.find((x) => x.id === 'premium');
    const notes: string[] = [...o.unverified];
    // 패스 메모 중 ‘… 추가금 미확인.’은 위의 추가금 주석과 같은 말이라 뺀다
    const addonNoted = notes.some((n) => n.includes('추가금'));
    for (const p of o.pass.options) for (const n of p.notes) if (!notes.includes(n) && !(addonNoted && /추가금 미확인\.?$/.test(n))) notes.push(n);
    if (o.lunchWarning) notes.unshift(o.lunchWarning);
    const back = () => {
      const btn = compareCells.find((el) => el.matches('button.view-btn') && el.dataset.option === o.id);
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
          h('p', { class: 'exhibit-label' }, '선택한 일정'),
          h('h2', { id: 'detail-h', tabindex: '-1' }, `${o.title} · 상세 일정 및 비용`),
          o.stops.some((s) => s.movement?.status === 'unknown') ? h('p',{class:'small arrival-note'},
            `도착 여부를 확인해야 할 구간이 ${o.stops.filter((s) => s.movement?.status === 'unknown').length}곳 있습니다. 시간표에서 구간별 근거를 확인할 수 있습니다.`) : null,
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
            `${TERMS.unknown}: 공식 단가를 찾지 못함 · ${TERMS.unestimated}: 입력하지 않음($0 아님) · ${TERMS.conditional}: 대표단 경로 가정 · 공개 정가: 공식 발표 가격. 입장비만 예산과 비교하며 항공·숙박·서비스 수수료는 넣지 않습니다.`,
            // 손익분기는 화면에서는 위 ‘비용·입장 조건’이 말한다. 그 상자는 인쇄하지 않으므로 인쇄물에만 싣는다.
            o.pass.breakEvenAddonUsd !== null && prem
              ? h('span', { class: 'print-only-inline' }, ` 트랙 추가금 합계가 ${usd(o.pass.breakEvenAddonUsd)} 이상이면 Premium(${usd(prem.spend.known)}) 쪽 입장비가 같거나 낮습니다.`)
              : null,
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
            h('h3', { id: 'map-h', class: 'col-label', tabindex: '-1' }, '방문 순서 · 구역별 개략도'),
            map,
            mapLegend(),
            mapCaption,
            h('h4', { class: 'route-text-h' }, '텍스트 동선'),
            h('ol', { class: 'route-text' }, o.routeText.map((t) => h('li', null, t.replace(/^\d+\.\s*/, '')))),
            h('p', { class: 'small' }, '전시장 위치 확인 · ', sourceLink('CES 공식 행사장 지도', EVENT.officialMapUrl)),
          ),
        ),
        h(
          'div',
          { class: 'detail-actions no-print' },
          h('button', { type: 'button', class: 'btn btn-primary', onclick: copyMemo }, '미팅 준비 메모 복사'),
          h('button', { type: 'button', class: 'btn btn-secondary', onclick: () => window.print() }, '선택한 일정 인쇄 / PDF 저장'),
          copyStatus,
        ),
        fallback,
        h(
          'div',
          { class: 'exhibit two-col detail-lists' },
          h(
            'section',
            { 'aria-labelledby': 'skip-h' },
            h('h3', { id: 'skip-h', class: 'col-label' }, '제외 일정'),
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
          h('h3', { id: 'unv-h', class: 'col-label', tabindex: '-1' }, '확인되지 않은 항목'),
          h('ol', { class: 'notes-list' }, notes.map((u) => h('li', null, u))),
          routeSources(o, brief, plan.visits.flatMap((v) => {
            const m = matchesById.get(v.companyId);
            if (!m || !o.stops.some((stop) => stop.activityId === v.activityId)) return [];
            return [m.company.product,m.capability.evidence,...(m.company.participation ? [m.company.participation] : [])]
              .map((f) => ({label:m.company.name+' · '+f.section,url:f.source,verifiedAt:f.checked ?? m.company.checked}));
          })),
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
        h('h2', { id: 'ex-h', class: 'col-label' }, '넣지 못한 일정과 이유'),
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
                  h('span', { class: 'block small muted' }, '미팅 희망은 준비 메모에 기록합니다. 해당 기업의 공식 문의 경로를 확인한 뒤 직접 문의할 수 있습니다.'),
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
      h('p', { class: 'muted small' }, `공개 일정 확인일 ${ds.verifiedAt}. 패스 필터만으로 개별 초청·좌석을 보장하지 않습니다.`),
    ),
  );

  const node = h(
    'section',
    { class: 'band-paper page results', 'data-status': rec.status },
    h('div', { class: 'wrap' }, header, conflictBox, compare, termsBox, actions, plan.requestedPasses.items.length ? h('details',{class:'no-print requested-summary'}, h('summary',null,'선택한 활동 전체의 패스 비교'),purchasePanel(plan.requestedPasses,brief)) : null, detailHost, companyHost, rec.options.length === 0 && !proposedCompanies.length && !plan.visits.length && !onlyConditional ? noRouteHelp() : null, conditions, lower),
  );

  updateCompareSelection();
  renderDetail();
  return { title: `일정 비교 · ${productTitle()}`, node };
};

function noRouteHelp(): Child {
  // 이유 문장은 제목 아래(verdict-reason)에 이미 있으므로 여기서는 고칠 곳만 안내한다
  return h('section', { class: 'no-route' }, h('h2', null, '만들 수 있는 루트가 없습니다'), h('p', { class: 'small' }, '아래 ‘입력한 조건 전체’에서 해당 항목을 바로 고칠 수 있습니다.'));
}

/** 인쇄·화면 공통: 보고 있는 안에 실제로 쓰인 출처와 확인일만 모은다. */
function routeSources(o: RouteOption, brief: Brief, business: (SourceRef & {verifiedAt:string})[]): HTMLElement {
  const seen = new Map<string, { label: string; url: string; verifiedAt: string }>();
  for (const st of o.stops) {
    const a = act(st.activityId);
    for (const src of a.facts.sources) if (!seen.has(src.url)) seen.set(src.url, { ...src, verifiedAt: a.facts.verifiedAt });
  }
  for (const src of business) if (!seen.has(src.url)) seen.set(src.url,src);
  for (const src of PASS_SOURCES) if (!seen.has(src.url)) seen.set(src.url, { ...src, verifiedAt: DATA_VERIFIED_AT });
  if (brief.delegation !== 'none') for (const src of DELEGATION_SOURCES) if (!seen.has(src.url)) seen.set(src.url, { ...src, verifiedAt: DATA_VERIFIED_AT });
  seen.set(EVENT.officialMapUrl, { label: 'CES 공식 행사장 지도', url: EVENT.officialMapUrl, verifiedAt: DATA_VERIFIED_AT });
  return h(
    'section',
    { class: 'route-sources', 'aria-labelledby': 'rs-h' },
    h('h3', { id: 'rs-h' }, '이 안의 출처와 확인일'),
    h('ul', { class: 'plain-list' }, [...seen.values()].map((src) => h('li', null, sourceLink(src.label, src.url), ` · 확인일 ${src.verifiedAt}`))),
  );
}
