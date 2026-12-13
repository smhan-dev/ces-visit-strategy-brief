import { CES_COMPANY_CATALOG, scheduledBoothIds } from '../events/ces2027/companyCatalog.js';
import {purchasePanel} from './requestedPasses.js';
import type {RequestedItem} from '../events/ces2027/requestedPasses.js';
import type {Priority} from '../engine/types.js';
import {visitPanel, type VisitKind} from './companyVisits.js';
import {visitChoices} from '../events/ces2027/visits.js';
import { companyCards } from './companyCards.js';
import { COUNTERPART_LABELS, NEXT_STEP_LABELS, PRODUCT_LABELS } from '../data/labels.js';
import {candidateLocations} from './candidateLocations.js';
import type { BoothCandidate } from '../engine/discover.js';
import type { VerifiedSource } from '../engine/exhibitors.js';
import { planCesVisit } from '../events/ces2027/plan.js';
import { validateAll } from '../engine/validate.js';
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
            ? '방문 조건과 목적을 입력하면 추천 기업과 활동을 확인할 수 있습니다.'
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
  return { title: `기업·활동 선택 · ${productTitle()}`, node };
}

export const boothsView: View = (ctx) => {
  const slot = getActiveSlot();
  let draft = getDraft(slot);
  if (!isSubmitted(slot)) {
    const started = draft.date !== '' || draft.budgetText !== '' || draft.role !== '' || draft.productCategory !== '' || draft.targets.length > 0;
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
  const restoreCompanies = CES_COMPANY_CATALOG.registrations.filter(c => {
    const booth = scheduledBoothIds[c.id];
    return draft.excludedBooths.includes(matches.edition + '/' + c.id) ||
      (booth && !legacyCards.has(booth) && draft.excludedBooths.includes(booth));
  });
  const excludeCompany = (key: string, remove: boolean) => {
    const companyId = key.slice(matches.edition.length + 1);
    const excluded = draft.excludedBooths.filter(x => x !== key && x !== scheduledBoothIds[companyId]);
    if (remove) excluded.push(key);
    const removedChoices = new Set(visitChoices(companyId).map((item) => item.id));
    saveDraft({...draft, excludedBooths:excluded, companyVisits:remove ? draft.companyVisits.filter((id) => !removedChoices.has(id)) : draft.companyVisits}, slot);
    ctx.rerender({focusMain:true});
  };

  // 목적이 바뀌어 근거가 사라진 선택은 이번 계산에서만 빼고 저장값은 그대로 둔다(조건을 되돌리면 다시 반영).
  const removedVisits = plan.inactiveVisits.length;
  const dropped = selection.dropped;

  // Earlier drafts stored a fixed booth as either its route ID or a company visit ID.
  // A change of objective can switch the card used to edit the same physical visit.
  const boothByVisit = new Map<string,string>();
  for (const [registration,booth] of Object.entries(scheduledBoothIds)) {
    for (const v of visitChoices(registration)) if (v.activityId === booth) boothByVisit.set(v.id, booth);
  }
  const stateOf = (activityId: string): PickState =>
    draft.excludedBooths.includes(activityId) ? 'excluded' : currentPlan.selection.picked.includes(activityId) ? 'picked' : 'none';

  const live = h('p', { class: 'sr-only', 'aria-live': 'polite' });
  const setState = (c: BoothCandidate, next: PickState) => {
    const id = c.activityId;
    const targets = draft.targets.filter((t) => !(t.kind === 'booth' && t.refId === id));
    const excludedBooths = draft.excludedBooths.filter((x) => x !== id);
    draft.companyVisits = draft.companyVisits.filter(v => boothByVisit.get(v) !== id);
    draft.optionalCompanyVisits = draft.optionalCompanyVisits.filter(v => boothByVisit.get(v) !== id);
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
    live.textContent = `${c.name} · ${STATE_WORD[next]} · 담은 활동 ${currentPlan.requestedPasses.items.length}개`;
  };

  /** 지금 상태로 루트를 계산하면 실제로 무엇이 들어가는지(버튼 문구가 실제 행동과 맞도록) */
  const buttons: HTMLElement[] = [];
  const isSelected = (kind: VisitKind, id: string) => {
    if (kind === 'session') return draft.targets.some(t => t.kind === 'session' && t.refId === id);
    const booth = boothByVisit.get(id);
    return draft.companyVisits.includes(id) || Boolean(booth && currentPlan.selection.picked.includes(booth));
  };
  const toggleVisit = (kind: VisitKind, id: string) => {
    const remove = isSelected(kind, id);
    if (kind === 'company') {
      const booth = boothByVisit.get(id);
      if (booth) draft.targets = draft.targets.filter(t => t.kind !== 'booth' || t.refId !== booth);
      draft.optionalCompanyVisits = draft.optionalCompanyVisits.filter((v) => v !== id);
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
    const panel = visitPanel(companyId, (draft.visitDays??[draft]).map(d=>d.date), isSelected, toggleVisit, legacyBooth);
    if (panel) buttons.push(...panel.querySelectorAll<HTMLElement>('button[data-visit-kind]'));
    return panel;
  };
  const purchaseHost = h('div', {class:'purchase-host'});
  const locationHost = h('div', {class:'location-host', id:'picked-locations', tabindex:'-1'});
  let currentPlan = plan;
  function changePriority(item: RequestedItem, priority: Priority) {
    if (item.kind === 'company') {
      const booth = boothByVisit.get(item.key);
      if (booth) draft.targets = draft.targets.filter(t => t.kind !== 'booth' || t.refId !== booth);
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
    live.textContent = '방문 우선순위와 입장 조건을 반영했습니다.';
  }
  const cta = h('div', {class:'route-cta no-print'},
    h('a', {class:'btn btn-primary',href:appHref('/compare'),'data-link':true}, '패스별 방문안 비교'));

  const cards = new Map<string, HTMLElement>();
  function refresh(recompute = true) {
    if (recompute) {
      const next = validateAll(draft).brief;
      if (next) currentPlan = planCesVisit(next);
    }
    locationHost.replaceChildren(candidateLocations(currentPlan.requestedPasses.items));
    purchaseHost.replaceChildren(purchasePanel(currentPlan.requestedPasses, currentPlan.selection.brief, changePriority, changeAccess,(draft.visitDays?.length??0)>1));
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
      h('p', { class: 'why-line cand-fit' }, h('strong', {class:'sr-only'}, '방문 추천 이유'), c.fitNote),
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
        h('summary', null, '추천 근거와 현장 질문'),
        h(
          'dl',
          null,
          h('dt', null, '공식 전시 정보'),
          h('dd', { class: 'cand-fact' }, `${c.products.map((p) => p.text).join(', ')} 전시`, srcInline(factSources)),
          h('dt', null, '상대 유형(공식 자료)'),
          h('dd', null, c.roleEvidence.map((r, i) => [i > 0 ? h('br') : null, r.text, srcInline(r.sources)])),
          h('dt', null, '현장 질문(BLT 제안)'),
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

  function priorityCards() {
    const byBooth = new Map([...plan.rankByRegistration].map(([id, rank]) => [scheduledBoothIds[id],rank]));
    return plan.objectiveGroups.map(({rank}) => {
      const booths = discovery.candidates.filter(c => (byBooth.get(c.activityId) ?? 1) === rank);
      const companies = additional.filter(m => plan.rankByRegistration.get(m.company.id) === rank);
      const label = plan.objectiveGroups.length > 1 ? rank + '순위 목적 · 우선 방문 기업' : '우선 방문 기업';
      return [
        booths.length ? h('ol', { class:'cand-list' }, booths.map(c => card(c,discovery.candidates.indexOf(c)))) : null,
        companyCards(label, companies, key => excludeCompany(key, true), id => controls(id)),
      ];
    });
  }

  const companyInterest = (input: string) => {
    const name = input.trim().toLocaleLowerCase();
    const company = CES_COMPANY_CATALOG.registrations.find(c => c.name.toLocaleLowerCase() === name || c.id === input);
    if (!company || discovery.candidates.some(c => c.activityId === scheduledBoothIds[company.id])) return null;
    if (matches.priority.some(m => m.company.id === company.id)) return '제품과 역할의 근거를 확인한 우선 상담 기업입니다.';
    if (matches.conditional.some(m => m.company.id === company.id)) return '거래 조건을 추가로 확인할 기업입니다.';
    return '검토한 기업입니다. 현재 조건에서 우선 추천할 근거는 미확인입니다.';
  };


  const node = h(
    'section',
    { class: 'band-paper page booths' },
    h(
      'div',
      { class: 'wrap' },
      h(
        'p',
        { class: 'context-line' },
        h('span', {class:'product-line'}, PRODUCT_LABELS[brief.productCategory],
          brief.productName && brief.productName !== PRODUCT_LABELS[brief.productCategory] ? ` (${brief.productName})` : null),
        ` · ${COUNTERPART_LABELS[brief.counterpart]} · ${NEXT_STEP_LABELS[brief.nextStep]} `,
        h(
          'a',
          {
            href: appHref('/brief'),
            onclick: (e: Event) => {
              e.preventDefault();
              goBrief(ctx, 1, 'f-productCategory');
            },
          },
          '방문 목적 수정',
        ),
      ),
      h('h1', { class: 'page-title' }, priorityCount ? `추천 기업 ${priorityCount}곳` : matches.conditional.length ? '거래 조건 확인이 필요합니다' : '조건에 맞는 기업이 없습니다'),
      h('p', { class: 'criteria-line' }, `전시사 ${matches.reviewed}곳의 제품과 협력 분야를 검토했습니다.`),
      priorityCount > 0
        ? null
        : h(
            'div',
            { class: 'problem shortfall', role: 'status' },
            h('p', { class: 'shortfall-line' }, `검토한 ${matches.reviewed}곳에서 요청하신 ${COUNTERPART_LABELS[brief.counterpart]} 역할과 제품 관련성을 함께 확인한 우선 추천 기업이 없습니다.`),
            h('p', { class: 'small' }, '관련 발표를 선택해 방문 일정을 검토할 수 있습니다.'),
          ),
      h('details',{class:'pc-disclosure',open:!!brief.additionalObjectives?.length || !priorityCount},
        h('summary',null,'추천 기준과 확인 요청'),
        brief.companyContext ? h('p',null,'BNP 확인 요청 · '+brief.companyContext):null,
        plan.objectiveGroups.map(g=>h('section',null,h('h3',null,g.rank+'순위 · '+PRODUCT_LABELS[g.objective.productCategory]+' · '+COUNTERPART_LABELS[g.objective.counterpart]),
          g.matches.map(m=>h('p',null,(m.market ? m.market+' 시장 · ' : '')+'근거 확인 '+m.priority.length+'곳'+
            (m.priority.length?' · '+m.priority.map(x=>x.company.name).join(', '):'')+' / 추가 확인 '+m.conditional.length+'곳'+
            (m.conditional.length?' · '+m.conditional.map(x=>x.company.name).join(', '):''))),
          ['buyer','distributor'].includes(g.objective.counterpart) && !g.matches.some(m=>m.priority.length)
            ? h('p',{class:'small'},g.objective.counterpart === 'buyer'
              ? '이 제품의 구매 역할을 확인한 바이어가 없습니다. BNP의 개별 검토가 필요합니다.'
              : '이 제품을 직접 유통한다는 근거가 부족합니다. 조달 지원과 판매 대행 여부는 별도로 확인해야 합니다.') : null,
          h('p',{class:'small'},'현장에서 논의할 목표 · '+NEXT_STEP_LABELS[g.objective.nextStep]),
          g.objective.productCategory==='other' && g.objective.productName ? h('p',{class:'small'},
            g.productTerms.length ? '추천에 반영한 제품 용어 · '+g.productTerms.join(', ') : 'BNP 제품 범위 확인 요청 · '+g.objective.productName):null,
          g.objective.note ? h('p',null,'BNP 확인 요청 · '+g.objective.note):null,
          g.objective.salesMarket && !g.matches.some(m=>m.market) ? h('p',null,'BNP 확인 요청 · 해당 역할의 활동 시장 '+g.objective.salesMarket):null))),
      removedVisits ? h('p', {class:'notice',role:'status'}, `이전에 담은 기업 활동 ${removedVisits}개는 현재 추천 조건에 맞지 않아 이번 일정과 견적에서 뺐습니다. 조건을 되돌리면 다시 반영합니다.`) : null,
      dropped.length ? h('p', { class: 'notice', role: 'status' }, dropped.map((d) => `이전에 선택한 ${d.name} 부스: ${d.reason}`).join(' ')) : null,
      h('div', {class:'candidate-layout'},
        h('div', {class:'candidate-options'},
          h('div', {class:'activity-search'},
            h('a', {href:appHref('/brief'), class:'btn btn-secondary', onclick:(e:Event) => {
              e.preventDefault();
              goBrief(ctx, 3, 'sessions-panel-h');
            }}, '전체 발표·활동에서 추가'),
            h('a',{class:'btn btn-text',href:'#picked-locations',onclick:(e:Event)=>{
              e.preventDefault(); locationHost.focus(); locationHost.scrollIntoView({block:'start'});
            }},'담은 위치 보기')),
          priorityCards(),
          companyCards('추가 확인이 필요한 기업', matches.conditional, key => excludeCompany(key, true), id => controls(id)),
          restoreCompanies.length ? h('section', null, h('h2', {class:'col-label'}, '제외한 기업'),
            restoreCompanies.map(c => h('button', {type:'button', class:'btn btn-text',
              onclick:() => excludeCompany(matches.edition + '/' + c.id, false)}, c.name + ' 제외 취소'))) : null,
          purchaseHost,
        ),
        h('aside',{class:'candidate-aside','aria-label':'방문 후보 위치와 다음 단계'}, locationHost, cta),
      ),
      discovery.interestChecks.length
        ? h(
            'section',
            { class: 'interest-checks', 'aria-labelledby': 'ic-h' },
            h('h2', { id: 'ic-h', class: 'col-label' }, '입력한 관심 기업'),
            h('ul', { class: 'plain-list' }, discovery.interestChecks.map((i) => h('li', null, i.input, h('span', { class: 'block muted small' }, companyInterest(i.input) ?? i.text)))),
          )
        : null,

      live,
    ),
  );
  refresh(false);
  return { title: `기업·활동 선택 · ${productTitle()}`, node };
};
