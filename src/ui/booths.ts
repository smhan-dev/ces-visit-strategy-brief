import { CES_COMPANY_CATALOG, scheduledBoothIds } from '../events/ces2027/companyCatalog.js';
import {purchasePanel} from './requestedPasses.js';
import type {RequestedItem} from '../events/ces2027/requestedPasses.js';
import type {Priority} from '../engine/types.js';
import {visitPanel, type VisitKind} from './companyVisits.js';
import {visitChoices} from '../events/ces2027/visits.js';
import { companyCards } from './companyCards.js';
import { COUNTERPART_LABELS, NEXT_STEP_LABELS, PRODUCT_LABELS } from '../data/labels.js';
import { EXHIBITOR_ISSUES } from '../data/sample.js';
import type { BoothCandidate } from '../engine/discover.js';
import type { VerifiedSource } from '../engine/exhibitors.js';
import { planCesVisit } from '../events/ces2027/plan.js';
import { validateAll, type BriefDraft } from '../engine/validate.js';
import { getActiveSlot, getDraft, isSubmitted, loadExample, saveDraft, setPendingFocus, setStep } from '../store.js';
import type { View, ViewContext } from '../router.js';
import { h } from './dom.js';
import { productTitle } from './layout.js';
import { appHref } from '../base.js';
import { sourceLink } from './links.js';
import { takeFlash } from './shared.js';

type PickState = 'picked' | 'excluded' | 'none';

const STATE_WORD: Record<PickState, string> = { picked: '선택됨', excluded: '제외', none: '선택 전' };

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
      h('h1', { class: 'page-title' }, kind === 'invalid' ? '입력에 확인할 항목이 있습니다.' : kind === 'draft' ? '입력 중인 방문 조건이 있습니다.' : '아직 방문 조건이 없습니다.'),
      h(
        'p',
        { class: 'lead-sm' },
        message ??
          (kind === 'draft'
            ? '3단계까지 마치고 ‘부스 후보 보기’를 누르면 후보가 나타납니다.'
            : '우리 제품, 만나고 싶은 상대, 방문 목표를 입력하면 조건에 맞는 부스를 보여 드립니다.'),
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
          kind === 'none' ? '방문 조건 입력' : kind === 'draft' ? '이어서 입력' : '조건 수정',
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
  return { title: `부스 선택 · ${productTitle()}`, node };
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
  const plan = planCesVisit(brief);
  const { discovery, selection } = plan;
  const matches = plan.companyMatches;
  const legacyCards = new Set(discovery.candidates.map(c => c.activityId));
  const additional = matches.priority.filter(m => !legacyCards.has(scheduledBoothIds[m.company.id] ?? ''));
  const priorityCount = matches.priority.length;
  const restoreCompanies = CES_COMPANY_CATALOG.registrations.filter(c => draft.excludedBooths.includes(matches.edition + '/' + c.id));
  const excludeCompany = (key: string, remove: boolean) => {
    const excluded = draft.excludedBooths.filter(x => x !== key);
    if (remove) excluded.push(key);
    const companyId = key.slice(matches.edition.length + 1);
    const removedChoices = new Set(visitChoices(companyId).map((item) => item.id));
    saveDraft({...draft, excludedBooths:excluded, companyVisits:remove ? draft.companyVisits.filter((id) => !removedChoices.has(id)) : draft.companyVisits}, slot);
    ctx.rerender({focusMain:true});
  };

  // 목적이 바뀌어 근거가 사라진 이전 선택은 저장값에서도 뺀다(이전 목적의 후보를 다시 쓰지 않음).
  const previousVisitCount = draft.companyVisits.length;
  draft.companyVisits = plan.visits.map((v) => v.id);
  const removedVisits = previousVisitCount - draft.companyVisits.length;
  if (removedVisits) saveDraft(draft, slot);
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
    if (next === 'excluded') {
      excludedBooths.push(id);
      const companyId = Object.keys(scheduledBoothIds).find((key) => scheduledBoothIds[key] === id);
      if (companyId) {
        const choices = new Set(visitChoices(companyId).map((v) => v.id));
        draft.companyVisits = draft.companyVisits.filter((v) => !choices.has(v));
      }
    }
    draft = { ...draft, targets, excludedBooths };
    saveDraft(draft, slot);
    refresh();
    live.textContent = `${c.name} 부스: ${STATE_WORD[next]}. ${summaryText()}`;
  };

  /** 지금 상태로 루트를 계산하면 실제로 무엇이 들어가는지(버튼 문구가 실제 행동과 맞도록) */
  const buttons: HTMLElement[] = [];
  const isSelected = (kind: VisitKind, id: string) => kind === 'company' ? draft.companyVisits.includes(id) :
    draft.targets.some((t) => t.kind === 'session' && t.refId === id);
  const toggleVisit = (kind: VisitKind, id: string) => {
    const remove = isSelected(kind, id);
    if (kind === 'company') draft.optionalCompanyVisits = draft.optionalCompanyVisits.filter((v) => v !== id);
    if (kind === 'company') {
      draft.companyVisits = remove ? draft.companyVisits.filter((v) => v !== id) : [...draft.companyVisits, id];
    } else {
      draft.targets = draft.targets.filter((t) => t.kind !== 'session' || t.refId !== id);
      draft.excludedSessions = draft.excludedSessions.filter((v) => v !== id);
      if (remove) draft.excludedSessions.push(id);
      else draft.targets.push({kind:'session', refId:id, priority:'must'});
    }
    saveDraft(draft, slot);
    refresh();
    live.textContent = remove ? '선택을 취소했습니다.' : '방문 계획에 담았습니다.';
  };
  const controls = (companyId: string, legacyBooth?: string) => {
    const panel = visitPanel(companyId, brief.date, isSelected, toggleVisit, legacyBooth);
    if (panel) buttons.push(...panel.querySelectorAll<HTMLElement>('button[data-visit-kind]'));
    return panel;
  };
  const purchaseHost = h('div', {class:'purchase-host'});
  let currentPlan = plan;
  function changePriority(item: RequestedItem, priority: Priority) {
    if (item.kind === 'company') {
      draft.optionalCompanyVisits = draft.optionalCompanyVisits.filter((id) => id !== item.key);
      if (priority === 'nice') draft.optionalCompanyVisits.push(item.key);
    } else if (item.kind === 'unlisted') {
      draft.unlisted = draft.unlisted.map((v,i) => String(i) === item.key ? {...v,priority} : v);
    } else {
      draft.targets = draft.targets.map((t) => t.kind === item.kind && t.refId === item.key ? {...t,priority} : t);
    }
    updatePurchaseInputs();
  }
  function changeAccess(id:string, value:string) {
    draft.confirmedAccess = draft.confirmedAccess.filter((v) => v !== id);
    draft.deniedAccess = draft.deniedAccess.filter((v) => v !== id);
    if (value === 'confirmed') draft.confirmedAccess.push(id);
    if (value === 'denied') draft.deniedAccess.push(id);
    updatePurchaseInputs();
  }
  function updatePurchaseInputs() {
    saveDraft(draft, slot);
    const focus = document.activeElement?.id;
    refresh();
    if (focus) document.getElementById(focus)?.focus({preventScroll:true});
    live.textContent = '입력한 조건으로 패스 비교를 갱신했습니다.';
  }
  const routeShape = () => {
    const b = validateAll(draft).brief;
    if (!b) return { picked: 0, excluded: 0, keptMust: 0, hasRoute: false, suggested: 0 };
    const p = planCesVisit(b);
    currentPlan = p;
    const primary = p.rec.options[0];
    const keptMust = primary ? primary.stops.filter((s) => s.isMust && p.dataset.activities.find((a) => a.id === s.activityId)?.type !== 'booth').length : 0;
    return { picked: p.selection.picked.length, excluded: p.selection.excluded.length, keptMust, hasRoute: !!primary, suggested: p.companyMatches.priority.length };
  };
  let shape = routeShape();
  const summaryText = () => `선택한 부스 ${shape.picked}곳 · 제외 ${shape.excluded}곳 · 루트에 들어갈 필수 발표 ${shape.keptMust}개`;
  /** 버튼 문구는 실제로 루트에 들어갈 것을 말한다. 부스를 담지 않았으면 ‘발표만’이라고 밝힌다. */
  const ctaLabel = () =>
    shape.picked > 0 ? `선택한 부스 ${shape.picked}곳${shape.keptMust ? ` · 필수 발표 ${shape.keptMust}개` : ''} 일정 보기` : shape.suggested && additional.length ? '추천 방문안 보기' : shape.hasRoute ? '발표 일정 보기' : shape.suggested || draft.companyVisits.length || draft.targets.some((t) => t.kind === 'session') ? '추천 방문안 보기' : matches.conditional.length ? '거래 조건 확인 결과 보기' : null;
  // 이 화면의 주 행동은 부스 선택다. 담을 수 있는 후보가 있는데 아직 담지 않았으면 넘어가기는 보조 링크로 낮춘다.
  const pickableCount = discovery.candidates.filter((c) => c.pickable).length;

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
              class: shape.picked > 0 || pickableCount === 0 ? 'btn btn-primary' : 'btn-text route-skip',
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
            '현재 시간표에 배치할 활동이 없습니다. ',
            h(
              'a',
              {
                href: appHref('/brief'),
                onclick: (e: Event) => {
                  e.preventDefault();
                  goBrief(ctx, 3, 'sessions-panel-h');
                },
              },
              '참석할 발표 선택',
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
              '방문 조건 수정',
            ),
            '.',
          ),
    );
  };

  const cards = new Map<string, HTMLElement>();
  function refresh() {
    shape = routeShape();
    purchaseHost.replaceChildren(purchasePanel(currentPlan.requestedPasses, currentPlan.selection.brief, changePriority, changeAccess));
    for (const btn of buttons) {
      const on = isSelected(btn.dataset.visitKind as VisitKind, btn.dataset.visitId!);
      btn.setAttribute('aria-pressed', String(on));
      btn.textContent = on ? '선택 취소' : btn.dataset.idleLabel!;
    }
    for (const c of discovery.candidates) {
      const card = cards.get(c.activityId);
      if (!card) continue;
      const st = stateOf(c.activityId);
      card.dataset.state = st;
      const word = card.querySelector<HTMLElement>('.cand-state .word');
      if (word) word.textContent = STATE_WORD[st];
      card.querySelectorAll<HTMLButtonElement>('button[data-act]').forEach((b) => {
        b.setAttribute('aria-pressed', String(b.dataset.act === st));
        if (b.dataset.act === 'none') {
          b.hidden = st === 'none';
          b.textContent = st === 'excluded' ? '제외 취소' : '선택 취소';
        }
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
        h('p', { class: 'cand-state', 'aria-hidden': 'true' }, h('span', { class: 'mk' }), h('span', { class: 'word' }, STATE_WORD.none)),
      ),
      c.namedByCustomer ? h('p', { class: 'cand-tagline' }, '관심 기업으로 입력한 회사입니다. 공식 전시 자료를 근거로 추천했습니다.') : null,
      // 추천 이유(BLT 해석)와 공식 사실(위치·전시 정보)을 나눠 둔다
      h('p', { class: 'why-line cand-fit' }, h('strong', null, '방문 추천 이유'), c.fitNote),
      h('p', { class: 'cand-loc' }, c.locationConfirmed ? h('span', { class: 'loc num' }, c.locationText.replace(/ #/, ' · #')) : h('span', { class: 'loc' }, '부스 위치 미확인')),
      h(
        'div',
        { class: 'cand-actions no-print' },
        actBtn('picked', '부스 선택', 'check', 'btn btn-primary', !c.pickable),
        actBtn('excluded', '제외', 'cross', 'btn btn-secondary'),
        actBtn('none', '선택 취소', '', 'btn btn-text'),
        c.pickBlockReason ? h('p', { class: 'block-reason', id: `block-${idx}` }, c.pickBlockReason) : null,
      ),
      h(
        'details',
        { class: 'cand-more' },
        h('summary', null, '추천 근거(공식 자료)와 미팅 질문'),
        h(
          'dl',
          null,
          h('dt', null, '공식 전시 정보'),
          h('dd', { class: 'cand-fact' }, `${c.products.map((p) => p.text).join(', ')} 전시`, srcInline(factSources)),
          h('dt', null, '상대 유형(공식 자료)'),
          h('dd', null, c.roleEvidence.map((r, i) => [i > 0 ? h('br') : null, r.text, srcInline(r.sources)])),
          h('dt', null, '미팅 질문(BLT 제안)'),
          h('dd', { class: 'ask-line' }, c.question),
          c.nextStepMatch ? null : [h('dt', null, '방문 목표'), h('dd', null, c.nextStepNote)],
        ),
      ),
    );
    const reg = Object.entries(scheduledBoothIds).find(([,id]) => id === c.activityId)?.[0];
    if (reg) { const panel = controls(reg, c.activityId); if (panel) el.append(panel); }
    cards.set(c.activityId, el);
    return el;
  };

  const companyInterest = (input: string) => {
    const name = input.trim().toLocaleLowerCase();
    const company = CES_COMPANY_CATALOG.registrations.find(c => c.name.toLocaleLowerCase() === name || c.id === input);
    if (!company || discovery.candidates.some(c => c.activityId === scheduledBoothIds[company.id])) return null;
    if (matches.priority.some(m => m.company.id === company.id)) return '제품과 역할의 근거를 확인한 우선 상담 기업입니다.';
    if (matches.conditional.some(m => m.company.id === company.id)) return '거래 조건을 추가로 확인할 기업입니다.';
    return '검토한 기업입니다. 현재 조건에서 우선 추천할 근거는 미확인입니다.';
  };
  const rejected = EXHIBITOR_ISSUES.filter((i) => i.rejected).length;
  const cta = ctaBlock();
  const node = h(
    'section',
    { class: 'band-paper page booths' },
    h(
      'div',
      { class: 'wrap' },
      h(
        'p',
        { class: 'context-line' },
        `${PRODUCT_LABELS[brief.productCategory]} · ${COUNTERPART_LABELS[brief.counterpart]} · ${NEXT_STEP_LABELS[brief.nextStep]} `,
        h(
          'a',
          {
            href: appHref('/brief'),
            onclick: (e: Event) => {
              e.preventDefault();
              goBrief(ctx, 1, 'f-productCategory');
            },
          },
          '조건 수정',
        ),
      ),
      h('h1', { class: 'page-title' }, priorityCount ? `추천 기업 ${priorityCount}곳` : matches.conditional.length ? '거래 조건 확인이 필요합니다' : '조건에 맞는 기업이 없습니다'),
      h('p', { class: 'criteria-line' }, `검토 범위: 전시사 ${matches.reviewed}곳 · 제품과 상대 역할의 근거를 확인했습니다.`),
      priorityCount > 0
        ? null
        : h(
            'div',
            { class: 'problem shortfall', role: 'status' },
            h('p', { class: 'shortfall-line' }, `검토한 ${matches.reviewed}곳에서 요청하신 ${COUNTERPART_LABELS[brief.counterpart]} 역할과 제품 관련성을 함께 확인한 우선 추천 기업이 없습니다.`),
            h('p', { class: 'small' }, '관련 발표를 선택해 방문 일정을 검토할 수 있습니다.'),
          ),
      brief.productName ? h('p', { class: 'product-line' }, '우리 제품: ', brief.productName) : null,
      removedVisits ? h('p', {class:'notice',role:'status'}, `이전에 담은 기업 활동 ${removedVisits}개가 현재 추천 조건에서 빠졌습니다.`) : null,
      dropped.length ? h('p', { class: 'notice', role: 'status' }, dropped.map((d) => `이전에 선택한 ${d.name} 부스는 뺐습니다. ${d.reason}`).join(' ')) : null,
      discovery.candidates.length ? h('ol', { class: 'cand-list' }, discovery.candidates.map(card)) : null,
      companyCards('우선 상담 기업', additional, key => excludeCompany(key, true), id => controls(id)),
      companyCards('추가 확인이 필요한 기업', matches.conditional, key => excludeCompany(key, true), id => controls(id)),
      restoreCompanies.length ? h('section', null, h('h2', {class:'col-label'}, '제외한 기업'),
        restoreCompanies.map(c => h('button', {type:'button', class:'btn btn-text',
          onclick:() => excludeCompany(matches.edition + '/' + c.id, false)}, c.name + ' 제외 취소'))) : null,
      purchaseHost,
      // 넘어가기는 후보를 본 다음에 한 번만
      cta,
      discovery.interestChecks.length
        ? h(
            'section',
            { class: 'interest-checks', 'aria-labelledby': 'ic-h' },
            h('h2', { id: 'ic-h', class: 'col-label' }, '입력한 관심 기업'),
            h('ul', { class: 'plain-list' }, discovery.interestChecks.map((i) => h('li', null, i.input, h('span', { class: 'block muted small' }, companyInterest(i.input) ?? i.text)))),
          )
        : null,
      h(
        'ol',
        { class: 'notes-list' },
        h('li', null, '미팅과 협업은 확정되지 않았습니다. 해당 기업의 공식 문의 경로를 확인할 수 있습니다.'),
        rejected ? h('li', null, `운영 데이터 ${rejected}건은 필수 항목이나 공식 출처가 맞지 않아 후보 판단에서 뺐습니다.`) : null,
      ),
      live,
    ),
  );
  refresh();
  return { title: `부스 선택 · ${productTitle()}`, node };
};
