import { serverMode } from '../api/client.js';
import { COUNTERPART_LABELS, DATE_SHORT, NEXT_STEP_LABELS, OUTCOME_LABELS, PRODUCT_LABELS, ROLE_LABELS, TOPIC_LABELS } from '../data/labels.js';
import { CES_DATASET } from '../events/ces2027/program.js';
import { activityLabel, usd } from '../engine/format.js';
import type { PassOption } from '../engine/types.js';
import type { BriefDraft } from '../engine/validate.js';
import { shortActivityName } from '../engine/verdict.js';
import { cesVersion } from '../events/ces2027/request.js';
import { forgetWidgetCustomer, getActiveSlot, resetCurrentPlan, setPendingFocus, setStep } from '../store.js';
import type { ViewContext } from '../router.js';
import { appHref, imweb } from '../base.js';
import { h } from './dom.js';
import { recording } from '../imweb/member.js';

const ds = CES_DATASET;

/* ---------- 용어 사전: 화면 전체에서 같은 뜻에 같은 말을 쓴다 ---------- */
export const TERMS = {
  must: '필수',
  nice: '선택',
  none: '안 함',
  undecided: '미정',
  unestimated: '미산정',
  unknown: '미확인',
  conditional: '조건부',
} as const;

/** 금액 + 상태어. 상태어는 문장을 읽지 않아도 보이도록 금액 바로 옆에 둔다. */
export function moneyNode(p: PassOption): HTMLElement {
  if (p.unavailable) return h('span', { class: 'amt' }, h('span', { class: 'amt-v' }, '구매 불가'));
  const unknown = p.spend.unknown.length > 0;
  const knownLabel = p.listPrice === null
    ? (p.spend.known === 0 ? '추가 비용 없음' : '추가 비용')
    : p.listPrice.known === p.spend.known ? '공개 정가' : '확인된 금액';
  const statusLabel = unknown ? TERMS.unknown : p.conditional ? TERMS.conditional : knownLabel;
  return h(
    'span',
    { class: 'amt' },
    h('span', { class: 'amt-v num' }, usd(p.spend.known)),
    unknown ? h('span', { class: 'amt-plus' }, ` + 추가금`) : null,
    h('span', { class: `amt-s ${unknown ? 'is-unknown' : p.conditional ? 'is-cond' : 'is-known'}` }, statusLabel),
  );
}

/* ---------- 답 요약(항목·현재 값·그 항목 수정) ---------- */

export interface AnswerItem {
  key: string;
  label: string;
  value: string;
  /** 수정 시 돌아갈 단계와 질문 id. booths면 부스 화면 */
  step: 1 | 2 | 3 | 'booths';
  focusId: string;
}

export function answerItems(d: BriefDraft, opts: { picked?: string[]; include?: (1 | 2 | 3 | 'booths')[] } = {}): AnswerItem[] {
  const tgt = (kind: 'session' | 'meeting', pr?: 'must' | 'nice') =>
    d.targets.filter((t) => t.kind === kind && (!pr || t.priority === pr));
  const sessionName = (id: string) => {
    const a = ds.activities.find((x) => x.id === id);
    return a ? shortActivityName(a, ds) : id;
  };
  const sessionsText =
    [
      ...tgt('session', 'must').map((t) => `${TERMS.must} ${sessionName(t.refId)}`),
      ...tgt('session', 'nice').map((t) => `${TERMS.nice} ${sessionName(t.refId)}`),
    ].join(', ') || '없음';
  const meetingsText = tgt('meeting').map((t) => ds.companies.find((c) => c.id === t.refId)?.name ?? t.refId).join(', ') || '없음';
  const items: AnswerItem[] = [
    { key: 'product', label: '우리 제품', value: d.productCategory ? PRODUCT_LABELS[d.productCategory] + (d.productName ? ` · ${d.productName}` : '') : '—', step: 1, focusId: 'f-productCategory' },
    { key: 'counterpart', label: '만날 상대', value: d.counterpart ? COUNTERPART_LABELS[d.counterpart] : '—', step: 1, focusId: 'f-counterpart' },
    { key: 'nextStep', label: '방문 목표', value: d.nextStep ? NEXT_STEP_LABELS[d.nextStep] : '—', step: 1, focusId: 'f-nextStep' },
    {
      key: 'role',
      label: '역할·성과',
      value: d.role && d.outcome ? `${ROLE_LABELS[d.role]} · ${OUTCOME_LABELS[d.outcome]}` : '—',
      step: 1,
      focusId: 'f-role',
    },
    {
      key: 'interests',
      label: '관심 기술',
      value: [...d.interests.map((t) => TOPIC_LABELS[t]), ...(d.interestOtherOn && d.interestOther ? [`기타: ${d.interestOther}`] : [])].join(', ') || '선택 안 함',
      step: 1,
      focusId: 'f-interests',
    },
    { key: 'date', label: '방문', value: (d.visitDays ?? [d]).map(w=>w.date ? `${DATE_SHORT[w.date]} ${w.availStart}–${w.availEnd}` : '—').join(' / '), step: 2, focusId: 'f-date' },
    { key: 'budget', label: '입장 예산', value: d.budgetUndecided ? TERMS.undecided : d.budgetText ? `${d.budgetPolicy === 'limit' ? '절대 상한' : '희망 예산'} $${d.budgetText}` : '—', step: 2, focusId: 'f-budget' },
    {
      key: 'pass',
      label: '보유 패스·대표단',
      value: `${d.heldPass === 'none' ? '보유 없음' : d.heldPass === 'standard' ? 'Standard 보유' : 'Premium 보유'} · 대표단 ${d.delegation === 'none' ? '없음' : d.delegation === 'reviewing' ? '검토 중' : '확보'} · 등록 ${d.registrationDate}`,
      step: 2,
      focusId: 'f-heldPass',
    },
    { key: 'sessions', label: '발표', value: sessionsText, step: 3, focusId: 'sessions-panel-h' },
    { key: 'meetings', label: '미팅 희망', value: meetingsText, step: 3, focusId: 'meetings-panel-h' },
  ];
  if (opts.picked) {
    items.push({
      key: 'booths',
      label: '선택한 부스',
      value: opts.picked.map((id) => {
        const a = ds.activities.find((x) => x.id === id);
        return a ? activityLabel(a, ds) : id;
      }).join(', ') || '없음',
      step: 'booths',
      focusId: '',
    });
  }
  return opts.include ? items.filter((i) => opts.include!.includes(i.step)) : items;
}

/** 각 행에 ‘수정’ 링크. 누르면 해당 질문으로 바로 가서 초점을 둔다. */
export function answersList(items: AnswerItem[], ctx: ViewContext, onLocalEdit?: (item: AnswerItem) => boolean): HTMLElement {
  return h(
    'dl',
    { class: 'answers' },
    items.map((it) =>
      h(
        'div',
        { class: 'answer-row' },
        h('dt', null, it.label),
        h('dd', null, it.value),
        h(
          'dd',
          { class: 'answer-edit' },
          h(
            'a',
            {
              href: appHref(it.step === 'booths' ? '/booths' : '/brief'),
              onclick: (e: Event) => {
                e.preventDefault();
                if (onLocalEdit?.(it)) return;
                if (it.step === 'booths') {
                  ctx.navigate('/booths');
                  return;
                }
                setPendingFocus({ step: it.step, id: it.focusId });
                setStep(it.step);
                ctx.navigate('/brief');
              },
            },
            '수정',
            h('span', { class: 'sr-only' }, ` ${it.label}`),
          ),
        ),
      ),
    ),
  );
}

/* ---------- 입력 지우기: 브리프·결과에서 같은 확인 절차 ---------- */

let flashMessage: string | null = null;
export function takeFlash(): string | null {
  const m = flashMessage;
  flashMessage = null;
  return m;
}

export function clearControl(ctx: ViewContext): HTMLElement {
  const example = getActiveSlot() !== 'own';
  const dialog = h('dialog', { class: 'plan-reset', id: 'clear-confirm', 'aria-labelledby': 'reset-title',
    'aria-describedby': 'reset-description' });
  const trigger = h('button', {
    type: 'button', class: 'reset-link', 'aria-haspopup': 'dialog',
    onclick: () => dialog.showModal(),
  }, example ? '예시 초기화' : '입력 지우기');
  dialog.append(
    h('h2', { id: 'reset-title' }, example ? '처음 예시로 돌아가시겠습니까?' : '방문 계획을 지우시겠습니까?'),
    h('p', { id: 'reset-description' }, example
      ? '이 예시에서 바꾼 조건과 저장한 일정을 지웁니다. 직접 작성한 방문 계획은 유지됩니다.'
      : imweb ? '이 탭에서 입력한 기업 정보와 설문, 선택한 방문안을 지웁니다.' + (recording() ? ' BNP에 이미 전달한 기록은 유지됩니다.' : '')
      : serverMode
        ? '현재 탭의 설문 응답과 방문지 선택을 지웁니다. 계정에 저장한 방문안과 상담 내역은 신청 내역에서 확인할 수 있습니다.'
        : '이 탭의 설문 응답과 선택한 활동, 저장한 방문안을 지웁니다. 신청 내역과 승인 상태는 유지됩니다.'),
    h('div', { class: 'reset-actions' },
      h('button', { type: 'button', class: 'btn btn-secondary', autofocus: true, onclick: () => dialog.close() }, '취소'),
      h('button', { type: 'button', class: 'btn reset-accept', onclick: () => {
        dialog.close();
        resetCurrentPlan(cesVersion.editionId);
        if (imweb && !example) forgetWidgetCustomer();
        flashMessage = example ? '예시를 초기화했습니다.' : '입력을 지웠습니다.';
        ctx.navigate(imweb ? '/purpose' : getActiveSlot() === 'visit-example' ? '/visit-example' : '/brief');
      } }, example ? '초기화' : '지우기')),
  );
  return h('div', { class: 'plan-tools no-print' }, trigger, dialog);
}

export function planTools(ctx: ViewContext) {
  return h('div', { class: 'plan-utility no-print' },
    h('span', { class: 'save-note' }, '이 탭에 임시 저장됩니다.'), clearControl(ctx));
}

/** 화면 안에서 위치로 이동(주소·기록을 바꾸지 않고 초점까지 옮긴다) */
export function jumpTo(id: string): void {
  const el = document.getElementById(id);
  if (!el) return;
  if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'start', behavior: 'instant' as ScrollBehavior });
}
