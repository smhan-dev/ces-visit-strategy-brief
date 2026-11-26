import { COUNTERPART_LABELS, NEXT_STEP_LABELS, PRODUCT_LABELS } from '../data/labels.js';
import { EXHIBITOR_ISSUES } from '../data/sample.js';
import type { BoothCandidate } from '../engine/discover.js';
import type { VerifiedSource } from '../engine/exhibitors.js';
import { planFromBrief } from '../engine/plan.js';
import { validateAll, type BriefDraft } from '../engine/validate.js';
import { getActiveSlot, getDraft, isSubmitted, loadExample, saveDraft, setPendingFocus, setStep } from '../store.js';
import type { View, ViewContext } from '../router.js';
import { h } from './dom.js';
import { productTitle } from './layout.js';
import { appHref } from '../base.js';
import { sourceLink } from './links.js';
import { takeFlash } from './shared.js';

type PickState = 'picked' | 'excluded' | 'none';

const STATE_WORD: Record<PickState, string> = { picked: '담음', excluded: '제외', none: '미정' };

/** 주장 바로 옆에 붙이는 출처·확인일 */
function srcInline(sources: VerifiedSource[]): HTMLElement {
  const uniq = [...new Map(sources.map((s) => [s.url, s])).values()];
  const dates = [...new Set(uniq.map((s) => s.verifiedAt))].join(', ');
  return h('span', { class: 'src-inline' }, ' — 출처 ', uniq.map((s, i) => [i > 0 ? ', ' : '', sourceLink(s.label, s.url)]), ` · 확인일 ${dates}`);
}

/** 이전 목적에서 담았지만 지금은 후보가 아닌 부스를 저장값에서도 뺀다. */
export function pruneDroppedPicks(draft: BriefDraft, droppedIds: string[]): BriefDraft {
  if (droppedIds.length === 0) return draft;
  return { ...draft, targets: draft.targets.filter((t) => !(t.kind === 'booth' && droppedIds.includes(t.refId))) };
}

function goBrief(ctx: ViewContext, step: 1 | 2 | 3, focusId: string) {
  setPendingFocus({ step, id: focusId });
  setStep(step);
  ctx.navigate('/brief');
}

function emptyState(ctx: ViewContext, kind: 'none' | 'draft' | 'invalid', message?: string) {
  const flash = takeFlash();
  const node = h(
    'section',
    { class: 'band-paper page' },
    h(
      'div',
      { class: 'wrap narrow' },
      flash ? h('p', { class: 'notice', role: 'status' }, flash) : null,
      h('h1', { class: 'page-title' }, kind === 'invalid' ? '입력에 확인할 항목이 있습니다.' : kind === 'draft' ? '작성 중인 브리프가 있습니다.' : '아직 부스를 찾을 브리프가 없습니다.'),
      h(
        'p',
        { class: 'lead-sm' },
        message ??
          (kind === 'draft'
            ? '브리프 3단계까지 마치고 ‘부스 후보 보기’를 누르면 후보가 여기에 나타납니다.'
            : '회사 브리프에 우리 제품, 만나고 싶은 상대, 원하는 다음 단계를 넣으면 공식 근거가 있는 부스만 골라 보여줍니다.'),
      ),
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
          kind === 'none' ? '회사 브리프 작성' : kind === 'draft' ? '이어서 작성' : '조건 수정',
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
  return { title: `부스 발견 · ${productTitle()}`, node };
}

export const boothsView: View = (ctx) => {
  const slot = getActiveSlot();
  let draft = getDraft(slot);
  if (!isSubmitted(slot)) {
    const started = draft.role !== '' || draft.productCategory !== '' || draft.targets.length > 0;
    return emptyState(ctx, started ? 'draft' : 'none');
  }
  const v = validateAll(draft);
  if (!v.brief) return emptyState(ctx, 'invalid', v.errors.map((e) => e.message).join(' '));
  const brief = v.brief;
  const plan = planFromBrief(brief);
  const { discovery, selection } = plan;

  // 목적이 바뀌어 근거가 사라진 이전 선택은 저장값에서도 뺀다(이전 목적의 후보를 다시 쓰지 않음).
  const dropped = selection.dropped;
  if (dropped.length) {
    draft = pruneDroppedPicks(draft, dropped.map((d) => d.activityId));
    saveDraft(draft, slot);
  }

  const stateOf = (activityId: string): PickState =>
    draft.excludedBooths.includes(activityId) ? 'excluded' : draft.targets.some((t) => t.kind === 'booth' && t.refId === activityId) ? 'picked' : 'none';

  const live = h('p', { class: 'sr-only', 'aria-live': 'polite' });
  const setState = (c: BoothCandidate, next: PickState) => {
    const id = c.activityId;
    const targets = draft.targets.filter((t) => !(t.kind === 'booth' && t.refId === id));
    const excludedBooths = draft.excludedBooths.filter((x) => x !== id);
    if (next === 'picked') targets.push({ kind: 'booth', refId: id, priority: 'must' });
    if (next === 'excluded') excludedBooths.push(id);
    draft = { ...draft, targets, excludedBooths };
    saveDraft(draft, slot);
    refresh();
    live.textContent = `${c.name} 부스: ${STATE_WORD[next]}. ${summaryText()}`;
  };

  /** 지금 상태로 루트를 계산하면 실제로 무엇이 들어가는지(버튼 문구가 실제 행동과 맞도록) */
  const routeShape = () => {
    const b = validateAll(draft).brief;
    if (!b) return { picked: 0, excluded: 0, keptMust: 0, hasRoute: false };
    const p = planFromBrief(b);
    const primary = p.rec.options[0];
    const keptMust = primary ? primary.stops.filter((s) => s.isMust && p.dataset.activities.find((a) => a.id === s.activityId)?.type !== 'booth').length : 0;
    return { picked: p.selection.picked.length, excluded: p.selection.excluded.length, keptMust, hasRoute: !!primary };
  };
  let shape = routeShape();
  const summaryText = () => `담은 부스 ${shape.picked}곳 · 제외 ${shape.excluded}곳 · 루트에 들어갈 필수 발표 ${shape.keptMust}개`;
  const ctaLabel = () =>
    shape.picked > 0
      ? `담은 부스 ${shape.picked}곳${shape.keptMust ? `과 필수 발표 ${shape.keptMust}개` : ''}로 루트 보기`
      : shape.keptMust > 0
        ? `필수 발표 ${shape.keptMust}개로 루트 보기`
        : shape.hasRoute
          ? '관심 주제 발표로 루트 보기'
          : null;

  const ctaBlocks: HTMLElement[] = [];
  const ctaBlock = () => {
    const el = h('div', { class: 'route-cta no-print' });
    ctaBlocks.push(el);
    return el;
  };
  const renderCta = (el: HTMLElement) => {
    const label = ctaLabel();
    el.replaceChildren(
      // 담은 수·필수 발표 수는 버튼 문구가 말한다. 버튼에 없는 ‘제외’만 따로 적는다.
      ...(shape.excluded ? [h('p', { class: 'pick-summary' }, `제외한 부스 ${shape.excluded}곳은 루트에 넣지 않습니다.`)] : []),
      label
        ? h(
            'a',
            {
              class: 'btn btn-primary',
              href: appHref('/routes'),
              onclick: (e: Event) => {
                e.preventDefault();
                ctx.navigate('/routes');
              },
            },
            label,
          )
        : h(
            'p',
            { class: 'small' },
            '지금 조건으로는 넣을 부스·발표가 없습니다. ',
            h(
              'a',
              {
                href: appHref('/brief'),
                onclick: (e: Event) => {
                  e.preventDefault();
                  goBrief(ctx, 3, 'sessions-panel-h');
                },
              },
              '필수 발표를 고르거나',
            ),
            ' ',
            h(
              'a',
              {
                href: appHref('/brief'),
                onclick: (e: Event) => {
                  e.preventDefault();
                  goBrief(ctx, 1, 'f-counterpart');
                },
              },
              '만날 상대를 바꿔 보세요',
            ),
            '. 표본 범위: 차량용 센서·차량 소프트웨어·피지컬 AI, 전시사 2곳·발표 8개.',
          ),
    );
  };

  const cards = new Map<string, HTMLElement>();
  function refresh() {
    shape = routeShape();
    for (const c of discovery.candidates) {
      const card = cards.get(c.activityId);
      if (!card) continue;
      const st = stateOf(c.activityId);
      card.dataset.state = st;
      const word = card.querySelector<HTMLElement>('.cand-state');
      if (word) {
        word.querySelector('.word')!.textContent = STATE_WORD[st];
      }
      card.querySelectorAll<HTMLButtonElement>('button[data-act]').forEach((b) => {
        b.setAttribute('aria-pressed', String(b.dataset.act === st));
        if (b.dataset.act === 'none') b.hidden = st === 'none';
      });
    }
    ctaBlocks.forEach(renderCta);
  }

  const card = (c: BoothCandidate, idx: number): HTMLElement => {
    const actBtn = (act: PickState, text: string, mark: string, cls: string, disabled = false) =>
      h(
        'button',
        {
          type: 'button',
          class: `${cls} act`,
          'data-act': act,
          'aria-pressed': 'false',
          disabled,
          'aria-describedby': disabled ? `block-${idx}` : `cand-${idx}`,
          onclick: () => setState(c, act),
        },
        // 마커는 글꼴에 기대지 않고 CSS로 그린다(✓ 체크·× 가위표). 칸은 늘 자리를 차지한다.
        mark ? h('span', { class: `mk mk-${mark}`, 'aria-hidden': 'true' }) : null,
        text,
      );
    const factSources = [...c.products.flatMap((p) => p.sources), ...c.locationSources];
    const el = h(
      'li',
      { class: 'cand', 'data-activity': c.activityId, 'aria-labelledby': `cand-${idx}` },
      h(
        'div',
        { class: 'cand-top' },
        h('h2', { id: `cand-${idx}`, class: 'cand-name' }, c.name),
        h('p', { class: 'cand-state', 'aria-hidden': 'true' }, h('span', { class: 'mk' }), h('span', { class: 'word' }, '미정')),
      ),
      c.namedByCustomer ? h('p', { class: 'cand-tagline' }, '관심 기업으로 입력한 회사입니다. 이름이 아니라 아래 공식 근거로 후보가 됐습니다.') : null,
      h('p', { class: 'why-line cand-fit' }, h('strong', null, '왜 이 회사인가'), h('span', { class: 'kind' }, '운영 해석'), c.fitNote),
      h(
        'p',
        { class: 'cand-fact' },
        h('strong', null, '공식 자료'),
        `${c.products.map((p) => p.text).join(', ')} 전시 · `,
        c.locationConfirmed ? h('span', { class: 'loc num' }, c.locationText) : h('span', { class: 'loc' }, '부스 위치 미확인'),
        srcInline(factSources),
      ),
      h(
        'div',
        { class: 'cand-actions no-print' },
        actBtn('picked', '담기', 'check', 'btn btn-secondary', !c.pickable),
        actBtn('excluded', '제외', 'cross', 'btn btn-secondary'),
        actBtn('none', '복구', '', 'btn btn-text'),
        c.pickBlockReason ? h('p', { class: 'block-reason', id: `block-${idx}` }, c.pickBlockReason) : null,
      ),
      h(
        'details',
        { class: 'cand-more' },
        h('summary', null, '상대 유형 근거와 현장 질문'),
        h(
          'dl',
          null,
          h('dt', null, '상대 유형 (공식 자료)'),
          h('dd', null, c.roleEvidence.map((r, i) => [i > 0 ? h('br') : null, r.text, srcInline(r.sources)])),
          h('dt', null, '현장 질문 (운영 해석)'),
          h('dd', { class: 'ask-line' }, c.question),
          c.nextStepMatch ? null : [h('dt', null, '다음 단계'), h('dd', null, c.nextStepNote)],
        ),
      ),
    );
    cards.set(c.activityId, el);
    return el;
  };

  const rejected = EXHIBITOR_ISSUES.filter((i) => i.rejected).length;
  const topCta = ctaBlock();
  const bottomCta = ctaBlock();
  const node = h(
    'section',
    { class: 'band-paper page booths' },
    h(
      'div',
      { class: 'wrap' },
      h(
        'p',
        { class: 'context-line' },
        `기준: ${PRODUCT_LABELS[brief.productCategory]} · ${COUNTERPART_LABELS[brief.counterpart]} · ${NEXT_STEP_LABELS[brief.nextStep]} `,
        h(
          'a',
          {
            href: appHref('/brief'),
            onclick: (e: Event) => {
              e.preventDefault();
              goBrief(ctx, 1, 'f-productCategory');
            },
          },
          '입력 수정',
        ),
      ),
      h('h1', { class: 'page-title' }, discovery.status === 'ok' ? `검증된 부스 후보 ${discovery.candidates.length}곳` : '검증된 후보 부족'),
      discovery.status === 'ok'
        ? h('p', { class: 'lead-sm' }, `전시 제품이 우리 제품과 연결되고 만나고 싶은 상대를 공식 자료로 확인한 곳만 골랐습니다. 표본 전시사 ${discovery.sampleSize}곳 기준입니다.`)
        : h(
            'div',
            { class: 'problem shortfall', role: 'status' },
            h('p', { class: 'shortfall-line' }, discovery.shortfall ?? ''),
            h('p', { class: 'small' }, `CES에 그런 전시사가 없다는 뜻이 아니라, 현재 표본(전시사 ${discovery.sampleSize}곳)에서 근거를 찾지 못했다는 뜻입니다. 부스 없이 가는 것도 이 조건에서는 정당한 선택입니다.`),
          ),
      brief.productName ? h('p', { class: 'product-line' }, '우리 제품: ', brief.productName) : null,
      dropped.length ? h('p', { class: 'notice', role: 'status' }, dropped.map((d) => `이전에 담은 ${d.name} 부스는 뺐습니다. ${d.reason}`).join(' ')) : null,
      topCta,
      discovery.candidates.length ? h('ol', { class: 'cand-list' }, discovery.candidates.map(card)) : null,
      discovery.interestChecks.length
        ? h(
            'section',
            { class: 'interest-checks', 'aria-labelledby': 'ic-h' },
            h('h2', { id: 'ic-h', class: 'col-label' }, '입력한 관심 기업'),
            h('ul', { class: 'plain-list' }, discovery.interestChecks.map((i) => h('li', null, i.input, h('span', { class: 'block muted small' }, i.text)))),
          )
        : null,
      // 후보가 한 곳이면 위 버튼과 카드가 한 화면에 들어오므로 아래 버튼을 되풀이하지 않는다
      discovery.candidates.length > 1 ? bottomCta : null,
      h(
        'ol',
        { class: 'notes-list' },
        h('li', null, '후보는 공식 자료의 전시 사실과 운영자 해석을 연결한 것입니다. 협업·미팅은 확정되지 않았으며 공식 경로로 별도 요청해야 합니다.'),
        h('li', null, '기업명이 같거나 같은 업종이라는 이유로는 후보에 넣지 않습니다. 목적을 바꾸면 후보를 다시 판단합니다.'),
        rejected ? h('li', null, `운영 데이터 ${rejected}건은 필수 항목이나 공식 출처가 맞지 않아 후보 판단에서 뺐습니다.`) : null,
      ),
      live,
    ),
  );
  refresh();
  return { title: `부스 발견 · ${productTitle()}`, node };
};
