import { COUNTERPART_LABELS, NEXT_STEP_LABELS, PRODUCT_LABELS } from '../data/labels.js';
import { EXHIBITOR_ISSUES } from '../data/sample.js';
import type { BoothCandidate } from '../engine/discover.js';
import type { VerifiedSource } from '../engine/exhibitors.js';
import { planFromBrief } from '../engine/plan.js';
import { validateAll, type BriefDraft } from '../engine/validate.js';
import { getActiveSlot, getDraft, isSubmitted, loadExample, saveDraft, setStep } from '../store.js';
import type { View, ViewContext } from '../router.js';
import { h } from './dom.js';
import { productTitle } from './layout.js';
import { appHref } from '../base.js';
import { sourceLink } from './links.js';

type PickState = 'picked' | 'excluded' | 'none';

/** 카드 하나의 공식 출처를 한 번만 적는다(사실마다 같은 출처를 반복하지 않음). */
function sourcesLine(c: BoothCandidate): HTMLElement {
  const all = new Map<string, VerifiedSource>();
  for (const p of c.products) p.sources.forEach((s) => all.set(s.url, s));
  c.locationSources.forEach((s) => all.set(s.url, s));
  for (const r of c.roleEvidence) r.sources.forEach((s) => all.set(s.url, s));
  const list = [...all.values()];
  const dates = [...new Set(list.map((s) => s.verifiedAt))].join(', ');
  return h('p', { class: 'fact-src' }, '출처: ', list.map((s, i) => [i > 0 ? ', ' : '', sourceLink(s.label, s.url)]), ` · 확인일 ${dates}`);
}

/** 이전 목적에서 담았지만 지금은 후보가 아닌 부스를 저장값에서도 뺀다. */
export function pruneDroppedPicks(draft: BriefDraft, droppedIds: string[]): BriefDraft {
  if (droppedIds.length === 0) return draft;
  return { ...draft, targets: draft.targets.filter((t) => !(t.kind === 'booth' && droppedIds.includes(t.refId))) };
}

function emptyState(ctx: ViewContext, kind: 'none' | 'draft' | 'invalid', message?: string) {
  const node = h(
    'section',
    { class: 'band-paper page' },
    h(
      'div',
      { class: 'wrap narrow' },
      h('h1', { class: 'page-title' }, kind === 'invalid' ? '입력에 확인할 항목이 있습니다.' : kind === 'draft' ? '작성 중인 브리프가 있습니다.' : '아직 부스를 찾을 브리프가 없습니다.'),
      h(
        'p',
        { class: 'lead-sm' },
        message ??
          (kind === 'draft'
            ? '3단계까지 입력하고 ‘부스 후보 보기’를 누르면 후보가 여기에 나타납니다.'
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
              setStep(1);
              ctx.navigate('/brief');
            },
          },
          kind === 'none' ? '회사 브리프 작성' : kind === 'draft' ? '이어서 작성' : '조건 수정',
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

  const setState = (activityId: string, next: PickState) => {
    const targets = draft.targets.filter((t) => !(t.kind === 'booth' && t.refId === activityId));
    const excludedBooths = draft.excludedBooths.filter((x) => x !== activityId);
    if (next === 'picked') targets.push({ kind: 'booth', refId: activityId, priority: 'must' });
    if (next === 'excluded') excludedBooths.push(activityId);
    draft = { ...draft, targets, excludedBooths };
    saveDraft(draft, slot);
    refresh();
  };

  const mustSessions = brief.targets.filter((t) => t.kind === 'session' && t.priority === 'must');
  const summary = h('p', { class: 'pick-summary', role: 'status', 'aria-live': 'polite' });
  const cards = new Map<string, HTMLElement>();

  function refresh() {
    const pickedCount = discovery.candidates.filter((c) => stateOf(c.activityId) === 'picked').length;
    summary.textContent = `담은 부스 ${pickedCount}곳 · 필수 발표 ${mustSessions.length}개로 루트를 비교합니다.`;
    for (const c of discovery.candidates) {
      const card = cards.get(c.activityId);
      if (!card) continue;
      const st = stateOf(c.activityId);
      card.dataset.state = st;
      const label = card.querySelector<HTMLElement>('.pick-state');
      if (label) label.textContent = st === 'picked' ? '루트에 담음' : st === 'excluded' ? '제외함' : '고르지 않음';
      card.querySelectorAll<HTMLButtonElement>('button[data-act]').forEach((b) => {
        b.setAttribute('aria-pressed', String(b.dataset.act === st));
        if (b.dataset.act === 'picked') b.textContent = st === 'picked' ? '담음' : '담기';
        if (b.dataset.act === 'none') b.hidden = st === 'none';
      });
    }
  }

  const card = (c: BoothCandidate, idx: number): HTMLElement => {
    const actBtn = (act: PickState, text: string, cls: string, disabled = false) =>
      h(
        'button',
        {
          type: 'button',
          class: cls,
          'data-act': act,
          'aria-pressed': 'false',
          disabled,
          'aria-describedby': disabled ? `block-${idx}` : null,
          onclick: () => setState(c.activityId, act),
        },
        text,
      );
    const el = h(
      'li',
      { class: 'cand', 'data-activity': c.activityId, 'aria-labelledby': `cand-${idx}` },
      h(
        'div',
        { class: 'cand-head' },
        h('h2', { id: `cand-${idx}`, class: 'cand-name' }, c.name),
        h(
          'p',
          { class: 'cand-tags' },
          c.namedByCustomer ? h('span', { class: 'tagword' }, '관심 기업으로 입력') : null,
          c.locationConfirmed ? null : h('span', { class: 'tagword' }, '위치 미확인'),
          h('span', { class: 'pick-state' }, ''),
        ),
        h('p', { class: 'cand-meta' }, c.locationText, ' · ', c.products.map((p) => p.text).join(', ')),
      ),
      h(
        'div',
        { class: 'cand-grid' },
        h(
          'section',
          { class: 'fact-block', 'aria-label': `${c.name} 공식 사실` },
          h('h3', { class: 'block-label' }, '공식 사실'),
          h(
            'dl',
            null,
            h('dt', null, '전시'),
            h('dd', null, c.products.map((p) => p.text).join(', ')),
            h('dt', null, '부스 위치'),
            h('dd', null, c.locationConfirmed ? c.locationText : '공식 자료로 확인되지 않음'),
            h('dt', null, '상대 유형'),
            h('dd', null, c.roleEvidence.map((r) => r.text).join(' ')),
          ),
          sourcesLine(c),
        ),
        h(
          'section',
          { class: 'interp-block', 'aria-label': `${c.name} 추천 해석` },
          h('h3', { class: 'block-label' }, '추천 해석(운영자)'),
          h('p', { class: 'why-line' }, h('strong', null, '왜 우리 회사에 맞는지'), c.whyFit),
          h('p', { class: 'ask-line' }, h('strong', null, '현장에서 물어볼 질문'), c.question),
          c.nextStepMatch ? null : h('p', { class: 'muted xsmall' }, c.nextStepNote),
        ),
      ),
      h(
        'div',
        { class: 'cand-actions no-print' },
        actBtn('picked', '담기', 'btn btn-secondary', !c.pickable),
        actBtn('excluded', '제외', 'btn btn-secondary'),
        actBtn('none', '선택 취소', 'btn btn-text'),
        c.pickBlockReason ? h('p', { class: 'muted small', id: `block-${idx}` }, c.pickBlockReason) : null,
      ),
    );
    cards.set(c.activityId, el);
    return el;
  };

  const editBrief = (e: Event) => {
    e.preventDefault();
    setStep(1);
    ctx.navigate('/brief');
  };

  const rejected = EXHIBITOR_ISSUES.filter((i) => i.rejected).length;
  const node = h(
    'section',
    { class: 'band-paper page booths' },
    h(
      'div',
      { class: 'wrap' },
      h(
        'p',
        { class: 'context-line' },
        `${PRODUCT_LABELS[brief.productCategory]} · ${COUNTERPART_LABELS[brief.counterpart]} · ${NEXT_STEP_LABELS[brief.nextStep]} 기준 · `,
        h('a', { href: appHref('/brief'), onclick: editBrief }, '입력 수정'),
      ),
      h('h1', { class: 'page-title' }, discovery.status === 'ok' ? `검증된 부스 후보 ${discovery.candidates.length}곳` : '검증된 후보 부족'),
      h(
        'p',
        { class: 'lead-sm' },
        `전시 제품이 우리 제품과 연결되고, 만나고 싶은 상대 유형을 공식 자료로 확인한 부스만 보여줍니다. 표본 전시사 ${discovery.sampleSize}곳 중에서 골랐습니다.`,
      ),
      brief.productName ? h('p', { class: 'product-line' }, '우리 제품: ', brief.productName) : null,
      dropped.length
        ? h('p', { class: 'notice', role: 'status' }, dropped.map((d) => `이전에 담은 ${d.name} 부스는 뺐습니다. ${d.reason}`).join(' '))
        : null,
      discovery.status === 'insufficient'
        ? h(
            'section',
            { class: 'problem shortfall', 'aria-labelledby': 'sf-h' },
            h('h2', { id: 'sf-h' }, '확인하지 못한 근거'),
            h('p', { class: 'shortfall-line' }, discovery.shortfall ?? ''),
            h(
              'p',
              { class: 'muted small' },
              mustSessions.length
                ? `부스 없이 필수 발표 ${mustSessions.length}개로 세션 중심 루트를 계산할 수 있습니다.`
                : '부스 없이 관심 주제의 세션으로 루트를 계산할 수 있습니다. 필수 발표는 브리프 2단계에서 고릅니다.',
            ),
          )
        : null,
      discovery.candidates.length ? h('ol', { class: 'cand-list' }, discovery.candidates.map(card)) : null,
      discovery.interestChecks.length
        ? h(
            'section',
            { class: 'interest-checks', 'aria-labelledby': 'ic-h' },
            h('h2', { id: 'ic-h' }, '입력한 관심 기업'),
            h('ul', { class: 'plain-list' }, discovery.interestChecks.map((i) => h('li', null, h('strong', null, i.input), h('span', { class: 'block muted' }, i.text)))),
          )
        : null,
      h(
        'ol',
        { class: 'notes-list' },
        h('li', null, '후보는 공식 자료의 전시 사실과 운영자 해석을 연결한 것입니다. 협업·미팅은 확정되지 않았으며 공식 경로로 별도 요청해야 합니다.'),
        h('li', null, '기업명이 같거나 같은 업종이라는 이유로는 후보에 넣지 않습니다. 목적을 바꾸면 후보를 다시 판단합니다.'),
        rejected ? h('li', null, `운영 데이터 ${rejected}건은 필수 항목이나 공식 출처가 맞지 않아 후보 판단에서 뺐습니다.`) : null,
      ),
      h(
        'div',
        { class: 'pick-bar no-print' },
        summary,
        h(
          'a',
          {
            class: 'btn btn-primary',
            href: appHref('/routes'),
            onclick: (e: Event) => {
              e.preventDefault();
              ctx.navigate('/routes');
            },
          },
          '선택한 부스로 루트 비교',
        ),
      ),
    ),
  );
  refresh();
  return { title: `부스 발견 · ${productTitle()}`, node };
};
