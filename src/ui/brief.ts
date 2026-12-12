import {visitWindows, extraDates, objectiveFields, contextField} from './tripFields.js';
import {validateCesTripDraft} from '../events/ces2027/trip.js';
import {routeBooths} from '../events/ces2027/movement.js';
import { DATA_VERIFIED_AT, EVENT, PLAN_CONFIG } from '../config.js';
import { COUNTERPART_LABELS, DATE_LABELS, DATE_SHORT, INDUSTRY_LABELS, NEXT_STEP_LABELS, OUTCOME_LABELS, PRODUCT_LABELS, ROLE_LABELS, PROGRAM_TOPIC_LABELS, TOPIC_LABELS } from '../data/labels.js';
import { CES_DATASET } from '../events/ces2027/program.js';
import { venueText } from '../engine/format.js';
import { classifySessions, type SessionChoice } from '../engine/sessionPicker.js';
import type { CounterpartId, IndustryId, NextStepId, Priority, ProductCategoryId, TargetKind, TopicId } from '../engine/types.js';
import { reconcileErrors, validateStep, type BriefDraft, type FieldError, type FieldId } from '../engine/validate.js';
import { shortActivityName } from '../engine/verdict.js';
import { getActiveSlot, getDraft, getStep, markSubmitted, resetExample, saveDraft, setActiveSlot, setStep, setUi, takePendingFocus } from '../store.js';
import type { View } from '../router.js';
import { sourceLink } from './links.js';
import { h, type Child } from './dom.js';
import { productTitle } from './layout.js';
import { answerItems, answersList, clearControl, TERMS, takeFlash } from './shared.js';

const ds = CES_DATASET;
// Store and validation use stable section IDs. Customer-facing order is conditions first.
const STEP_ORDER = [2, 1, 3] as const;
const STEP_TITLES = { 1: '방문 목적', 2: '방문 조건', 3: '방문 활동 추가' } as const;
/** 단계 제목 아래 한 줄: 서비스 설명이 아니라 사용자에게 묻는 말 */
const STEP_QUESTIONS = {
  1: '어떤 기업을 만나 무엇을 논의하고 싶으십니까?',
  2: '방문일과 시간을 정하고, 이미 구매한 패스와 추가 입장 예산을 입력합니다.',
  3: '방문하고 싶은 부스와 발표를 담고 우선순위를 정합니다.',
} as const;

function errorSlot(field: FieldId): HTMLElement {
  return h('p', { class: 'field-error', id: `err-${field}`, 'data-error-for': field, hidden: true });
}

export const briefView: View = (ctx) => {
  const slot = getActiveSlot();
  let draft: BriefDraft = getDraft(slot);
  const pending = takePendingFocus();
  let step = pending?.step ?? getStep();
  if (pending) setStep(step);

  let shown: FieldError[] = [];
  const stepper = h('ol', { class: 'stepper' });
  const errorBox = h('div', { class: 'error-summary', role: 'alert', tabindex: '-1', 'aria-labelledby': 'err-title', hidden: true });
  const stepHost = h('div', { class: 'step-host' });
  const live = h('p', { class: 'sr-only', 'aria-live': 'polite' });
  /** 활동 선택에서 값이 바뀔 때 요약·버튼 문구를 다시 맞춘다 */
  let onDraftChange: (() => void) | null = null;

  const save = () => saveDraft(draft, slot);
  const set = <K extends keyof BriefDraft>(k: K, v: BriefDraft[K]) => {
    draft = { ...draft, [k]: v };
    if(draft.visitDays && ['date','availStart','availEnd'].includes(k)) draft.visitDays=visitWindows(draft);
    save();
    if (shown.length) {
      const before = shown.length;
      shown = reconcileErrors(shown, validateStep(draft, step));
      if (shown.length !== before) {
        renderErrors(false);
        live.textContent = shown.length ? `오류 ${before - shown.length}개를 고쳤습니다. 남은 항목 ${shown.length}개.` : '모든 오류를 고쳤습니다.';
      } else renderErrors(false);
    }
    onDraftChange?.();
  };

  /* ---------- 공통 컨트롤: 네이티브 라디오·체크박스, 라벨 전체가 입력 ---------- */

  const radioGroup = (field: FieldId | string, legend: string, options: [string, string][], current: string, onChange: (v: string) => void, whyText?: string, extra?: Child): HTMLElement =>
    h(
      'fieldset',
      { class: 'field choice', id: `f-${field}`, 'aria-describedby': [whyText ? `why-${field}` : null, `err-${field}`].filter(Boolean).join(' ') },
      h('legend', null, legend),
      whyText ? h('p', { class: 'why', id: `why-${field}` }, whyText) : null,
      errorSlot(field as FieldId),
      h(
        'div',
        { class: 'choice-row' },
        options.map(([v, t]) =>
          h('label', { class: 'choice-opt' }, h('input', { type: 'radio', name: `r-${field}`, value: v, checked: current === v, onchange: () => onChange(v) }), h('span', { class: 'choice-text' }, t)),
        ),
      ),
      extra ?? null,
    );

  const textField = (field: FieldId, labelText: string, value: string, onInput: (v: string) => void, extra: Record<string, unknown> = {}, hint?: string): HTMLElement => {
    const id = `f-${field}`;
    return h(
      'div',
      { class: 'field' },
      h('label', { for: id }, labelText),
      hint ? h('p', { class: 'hint', id: `hint-${field}` }, hint) : null,
      errorSlot(field),
      h('input', {
        id,
        value,
        'aria-describedby': [hint ? `hint-${field}` : null, `err-${field}`].filter(Boolean).join(' '),
        oninput: (e: Event) => onInput((e.target as HTMLInputElement).value),
        ...extra,
      }),
    );
  };

  /* ---------- 우선순위(안 함·선택·필수): 단일선택이지만 의미가 다르므로 별도 모양 ---------- */

  const getPriority = (kind: TargetKind, refId: string): '' | Priority => draft.targets.find((t) => t.kind === kind && t.refId === refId)?.priority ?? '';
  const setPriority = (kind: TargetKind, refId: string, p: '' | Priority) => {
    if (p && kind === 'session' && draft.excludedSessions.includes(refId))
      set('excludedSessions', draft.excludedSessions.filter((id) => id !== refId));
    const rest = draft.targets.filter((t) => !(t.kind === kind && t.refId === refId));
    set('targets', p ? [...rest, { kind, refId, priority: p }] : rest);
  };
  const priorityControl = (kind: TargetKind, refId: string, labelText: string): HTMLElement => {
    const name = `p-${kind}-${refId}`;
    const cur = getPriority(kind, refId);
    return h(
      'fieldset',
      { class: 'prio', id: `prio-${kind}-${refId}` },
      h('legend', { class: 'sr-only' }, `${labelText} 우선순위`),
      (
        [
          ['', TERMS.none],
          ['nice', TERMS.nice],
          ['must', TERMS.must],
        ] as const
      ).map(([v, t]) =>
        h('label', { class: 'prio-opt' }, h('input', { type: 'radio', name, value: v, checked: cur === v, onchange: () => setPriority(kind, refId, v) }), h('span', null, t)),
      ),
    );
  };

  /* ---------- 방문 목적 ---------- */

  const topicOption = (topic: TopicId) =>
    h('label', {class:'choice-opt'},
      h('input', {type:'checkbox', value:topic, checked:draft.interests.includes(topic),
        onchange:(e:Event) => {
          const other = draft.interests.filter(t => t !== topic);
          set('interests', (e.target as HTMLInputElement).checked ? [...other,topic] : other);
        }}),
      h('span', {class:'choice-text'}, TOPIC_LABELS[topic]));

  const purposeFields = (): Child[] => {
    const otherInput = textField('interestOther', '기타 관심 분야', draft.interestOther, (v) => set('interestOther', v), { maxlength: 40, autocomplete: 'off' });
    otherInput.hidden = !draft.interestOtherOn;
    const industryOther = textField('industryOther', '기타 업종', draft.industryOther, (v) => set('industryOther', v), { maxlength: 40, autocomplete: 'off' });
    industryOther.hidden = draft.industry !== 'other';
    const update=(patch:Partial<BriefDraft>,redraw=false)=>{draft={...draft,...patch};save();if(redraw) renderStep(false);};
    const optionalFilled = !!(draft.companyName || draft.industry || draft.interestCompaniesText);
    return [
      radioGroup(
        'productCategory',
        '1순위 출장 목적 · 주력 제품 또는 기술',
        (Object.keys(PRODUCT_LABELS) as ProductCategoryId[]).map((k) => [k, PRODUCT_LABELS[k]]),
        draft.productCategory,
        (v) => set('productCategory', v as ProductCategoryId),
      ),
      textField('productName', '제품명 또는 한 줄 설명', draft.productName, v => set('productName', v),
        { maxlength: 80, autocomplete: 'off' }, '그 외 제품을 선택한 경우에도 분광 센서, 배터리, 의료기기처럼 제품의 용도를 입력하면 관련 기업을 찾을 수 있습니다.'),
      radioGroup(
        'counterpart',
        '만나고 싶은 상대',
        (Object.keys(COUNTERPART_LABELS) as CounterpartId[]).map((k) => [k, COUNTERPART_LABELS[k]]),
        draft.counterpart,
        (v) => set('counterpart', v as CounterpartId),
      ),
      textField('salesMarket', '희망 시장 (여러 곳은 쉼표로 구분)', draft.salesMarket, v => set('salesMarket', v),
        { maxlength: 160, placeholder: '예: 미국, 일본' }, '바이어·유통사는 입력한 시장별로 근거를 확인합니다. 한 시장에서라도 근거가 확인되면 해당 시장의 후보로 표시합니다.'),
      radioGroup(
        'nextStep',
        '방문 목표',
        (Object.keys(NEXT_STEP_LABELS) as NextStepId[]).map((k) => [k, NEXT_STEP_LABELS[k]]),
        draft.nextStep,
        (v) => set('nextStep', v as NextStepId),
      ),
      contextField(()=>draft,update),
      objectiveFields(()=>draft,update),
      radioGroup(
        'role',
        '대표 방문자의 주 역할',
        (Object.keys(ROLE_LABELS) as (keyof typeof ROLE_LABELS)[]).map((k) => [k, ROLE_LABELS[k]]),
        draft.role,
        (v) => set('role', v as BriefDraft['role']),
      ),
      radioGroup(
        'outcome',
        '최우선 성과',
        (Object.keys(OUTCOME_LABELS) as (keyof typeof OUTCOME_LABELS)[]).map((k) => [k, OUTCOME_LABELS[k]]),
        draft.outcome,
        (v) => set('outcome', v as BriefDraft['outcome']),
      ),
      h(
        'fieldset',
        { class: 'field choice', id: 'f-interests' },
        h('legend', null, '관심 기술 (여러 개 고를 수 있음)'),
        h(
          'div',
          { class: 'choice-row' },
          (Object.keys(TOPIC_LABELS) as TopicId[]).filter(t => !Object.hasOwn(PROGRAM_TOPIC_LABELS, t)).map(topicOption),
          h(
            'label',
            { class: 'choice-opt' },
            h('input', {
              type: 'checkbox',
              checked: draft.interestOtherOn,
              onchange: (e: Event) => {
                const on = (e.target as HTMLInputElement).checked;
                set('interestOtherOn', on);
                otherInput.hidden = !on;
                if (on) otherInput.querySelector('input')?.focus();
              },
            }),
            h('span', { class: 'choice-text' }, '그 외 관심 분야'),
          ),
        ),
        h('details', { class: 'optional', open: draft.interests.some(t => Object.hasOwn(PROGRAM_TOPIC_LABELS, t)) },
          h('summary', null, 'CES 공식 발표 분야에서 더 선택'),
          h('p', {class:'hint'}, '발표·시연에 등록된 분야를 기준으로 관련 회차를 찾습니다.'),
          h('div', {class:'choice-row'}, (Object.keys(PROGRAM_TOPIC_LABELS) as (keyof typeof PROGRAM_TOPIC_LABELS)[])
            .sort((a,b) => TOPIC_LABELS[a].localeCompare(TOPIC_LABELS[b], 'ko')).map(topicOption))),
      ),
      otherInput,
      h(
        'details',
        { class: 'optional', open: optionalFilled, id: 'optional-1' },
        h('summary', null, '회사·제품 이름, 업종, 관심 기업 (선택 사항)'),
        h('p', { class: 'hint' }, '회사와 제품 정보는 화면과 메모에 표시합니다. 관심 기업은 등록된 전시사와 대조합니다. 기밀 정보는 입력하지 마십시오.'),
        textField('companyName', '우리 회사명 또는 별칭', draft.companyName, (v) => set('companyName', v), { maxlength: 60, autocomplete: 'organization' }),

        h(
          'div',
          { class: 'field' },
          h('label', { for: 'f-industry' }, '업종'),
          h(
            'select',
            {
              id: 'f-industry',
              onchange: (e: Event) => {
                const v = (e.target as HTMLSelectElement).value as IndustryId | '';
                set('industry', v);
                industryOther.hidden = v !== 'other';
              },
            },
            h('option', { value: '', selected: draft.industry === '' }, '선택 안 함'),
            (Object.keys(INDUSTRY_LABELS) as IndustryId[]).map((k) => h('option', { value: k, selected: draft.industry === k }, INDUSTRY_LABELS[k])),
          ),
        ),
        industryOther,
        textField(
          'interestCompanies',
          '관심 기업명 (여러 곳은 쉼표로 구분)',
          draft.interestCompaniesText,
          (v) => set('interestCompaniesText', v),
          { maxlength: 300, autocomplete: 'off' },
          '검토 범위에 없는 회사는 ‘확인 필요’로 표시합니다.',
        ),
      ),
    ];
  };

  /* ---------- 방문 조건 ---------- */

  const otherDayNote = h('p', { class: 'field-note', id: 'date-note', 'aria-live': 'polite' });
  const updateDateNote = () => {
    const off = draft.targets
      .filter((t) => t.kind === 'session')
      .map((t) => ds.activities.find((a) => a.id === t.refId))
      .filter((a) => a && a.facts.timing.kind === 'fixed' && draft.date && !visitWindows(draft).some(d=>d.date===(a.facts.timing as {date:string}).date));
    otherDayNote.textContent = off.length
      ? `고른 발표 ${off.map((a) => `${shortActivityName(a!, ds)}(${DATE_SHORT[(a!.facts.timing as { date: string }).date]})`).join(', ')}는 다른 날입니다. 지우지 않고 충돌로 표시합니다.`
      : '';
    otherDayNote.hidden = off.length === 0;
  };

  const conditionFields = (): Child[] => {
    updateDateNote();
    const budgetInput = h('input', {
      id: 'f-budget',
      inputmode: 'decimal',
      autocomplete: 'off',
      value: draft.budgetText,
      disabled: draft.budgetUndecided,
      'aria-describedby': 'why-budget err-budget',
      oninput: (e: Event) => set('budgetText', (e.target as HTMLInputElement).value),
    });
    const budgetPolicy = radioGroup('budgetPolicy', '입장 예산 적용 방식',
      [['target','희망 예산'],['limit','절대 상한']], draft.budgetPolicy, (v) => set('budgetPolicy',v as BriefDraft['budgetPolicy']),
      '희망 예산을 넘으면 초과액을 표시합니다. 절대 상한을 선택하면 예산 이내에서 확인된 방문안을 우선합니다.');
    budgetPolicy.hidden = draft.budgetUndecided;
    const receipts = (field: 'ownedTracks' | 'ownedTickets', options: {id:string;name:string}[]) => options.map((o) =>
      h('label',{class:'choice-opt'}, h('input',{type:'checkbox',value:o.id,checked:draft[field].includes(o.id),
        onchange:(e:Event) => set(field,(e.target as HTMLInputElement).checked
          ? [...new Set([...draft[field],o.id])] : draft[field].filter((id) => id !== o.id))}),o.name));
    const tracks = h('fieldset',{hidden:draft.heldPass !== 'standard'},h('legend',null,'보유 Standard에 추가한 유료 트랙'),receipts('ownedTracks',ds.tracks));
    return [
      radioGroup(
        'date',
        '첫 방문일 (CES 2027)',
        EVENT.supportedDates.map((day) => [day, DATE_LABELS[day]!]),
        draft.date,
        (v) => {
          set('date', v as BriefDraft['date']);
          updateDateNote();
        },
        undefined,
        otherDayNote,
      ),
      h(
        'fieldset',
        { class: 'field', id: 'f-avail', 'aria-describedby': 'why-avail' },
        h('legend', null, '방문 가능 시간 (현지 PST)'),
        h('p', { class: 'why', id: 'why-avail' }, `부스 한 곳당 방문 시간은 ${PLAN_CONFIG.boothVisitMin}분으로 계획합니다. 행사장 운영시간은 부스별로 확인합니다.`),
        h(
          'div',
          { class: 'inline-fields' },
          h(
            'div',
            { class: 'field' },
            h('label', { for: 'f-availStart' }, '시작'),
            errorSlot('availStart'),
            h('input', { id: 'f-availStart', type: 'time', step: 300, value: draft.availStart, 'aria-describedby': 'err-availStart', oninput: (e: Event) => set('availStart', (e.target as HTMLInputElement).value) }),
          ),
          h(
            'div',
            { class: 'field' },
            h('label', { for: 'f-availEnd' }, '종료'),
            errorSlot('availEnd'),
            h('input', { id: 'f-availEnd', type: 'time', step: 300, value: draft.availEnd, 'aria-describedby': 'err-availEnd', oninput: (e: Event) => set('availEnd', (e.target as HTMLInputElement).value) }),
          ),
        ),
      ),
      extraDates(()=>draft,days=>{set('visitDays',days?.map((r,i)=>i?r:{date:draft.date,availStart:draft.availStart,availEnd:draft.availEnd}));updateDateNote();}),
      h(
        'div',
        { class: 'field' },
        h('label', { for: 'f-budget' }, '1인 입장 예산 (USD)'),
        h('p', { class: 'why', id: 'why-budget' }, '입장비만 비교합니다. 항공·숙박은 넣지 않습니다.'),
        errorSlot('budget'),
        h(
          'div',
          { class: 'inline-fields' },
          budgetInput,
          h(
            'label',
            { class: 'choice-opt' },
            h('input', {
              type: 'checkbox',
              id: 'f-budget-undecided',
              checked: draft.budgetUndecided,
              onchange: (e: Event) => {
                const on = (e.target as HTMLInputElement).checked;
                set('budgetUndecided', on);
                budgetInput.disabled = on;
                budgetPolicy.hidden = on;
              },
            }),
            h('span', { class: 'choice-text' }, TERMS.undecided),
          ),
        ),
      ),
      budgetPolicy,
      radioGroup(
        'heldPass',
        '이미 보유한 패스',
        [
          ['none', '없음'],
          ['standard', 'Standard'],
          ['premium', 'Premium'],
        ],
        draft.heldPass,
        (v) => { set('heldPass', v as BriefDraft['heldPass']); tracks.hidden = v !== 'standard'; },
        '이미 산 패스는 비용에 다시 넣지 않습니다.',
      ),
      h('details', {class:'optional', open:(draft.heldPass === 'standard' && draft.ownedTracks.length > 0) || draft.ownedTickets.length > 0},
        h('summary',null,'이미 구매한 트랙·별도 티켓'), tracks,
        h('fieldset',null,h('legend',null,'구매한 별도 티켓'),
          receipts('ownedTickets',ds.activities.filter((a) => a.facts.access.kind === 'separate-ticket' || a.facts.program?.externalFee != null).map((a) => ({id:a.id,name:a.facts.title}))))),
      radioGroup(
        'delegation',
        '한국 대표단 전용 초청',
        [
          ['none', '없음'],
          ['reviewing', '검토 중'],
          ['secured', '확보'],
        ],
        draft.delegation,
        (v) => set('delegation', v as BriefDraft['delegation']),
        '‘확보’일 때만 조건부 할인을 반영합니다.',
      ),
      textField(
        'registrationDate',
        '등록 예정일',
        draft.registrationDate,
        (v) => set('registrationDate', v),
        { type: 'date', min: DATA_VERIFIED_AT, max: draft.date || EVENT.supportedDates.at(-1) },
        `가격 구간은 2026-11-30까지와 12-01부터로 나뉩니다. 입력한 등록 예정일을 기준으로 계산합니다.`,
      ),
      h(
        'details',
        { class: 'optional', open: draft.transportText !== '' || draft.mealsText !== '' },
        h('summary', null, '현지 교통비·식비 (선택 사항)'),
        h('p', { class: 'hint' }, `비워 두면 ‘${TERMS.unestimated}’으로 표시합니다($0 아님).`),
        h(
          'div',
          { class: 'inline-fields' },
          textField('transport', '현지 교통비 (USD, 1인)', draft.transportText, (v) => set('transportText', v), { inputmode: 'decimal', autocomplete: 'off' }),
          textField('meals', '식비 (USD, 1인)', draft.mealsText, (v) => set('mealsText', v), { inputmode: 'decimal', autocomplete: 'off' }),
        ),
      ),
    ];
  };

  /* ---------- 추가 활동 선택 ---------- */

  const flagsText = (c: SessionChoice): string => {
    const f: string[] = [];
    if (!c.onDate) f.push(`방문일과 다른 날(${DATE_SHORT[(c.activity.facts.timing as { date: string }).date]})`);
    if (c.inviteOnly) f.push('초청 전용 — 일정에 넣지 않음');
    if (c.outsideHours) f.push('방문 가능 시간 밖');
    if (c.conflictsWith.length) {
      f.push(
        `${c.conflictsWith
          .map((id) => ds.activities.find((a) => a.id === id))
          .filter(Boolean)
          .map((a) => shortActivityName(a!, ds))
          .join(', ')} 일정과 함께 배치하기 어려움`,
      );
    }
    return f.join(' · ');
  };

  const activityFields = (): Child[] => {
    const classify = () => {
      const days=visitWindows(draft);
      const lists=days.map(d=>classifySessions({...d,targets:draft.targets},ds,PLAN_CONFIG));
      return {onDate:lists.flatMap(l=>l.onDate),otherDate:lists[0]!.otherDate.filter(c=>!days.some(d=>d.date===(c.activity.facts.timing as {date:string}).date))};
    };
    const sessionRow = (c: SessionChoice): HTMLElement => {
      const a = c.activity;
      const t = a.facts.timing as { start: string; end: string };
      return h(
        'div',
        { class: 'pick-row', 'data-id': a.id },
        h(
          'div',
          { class: 'pick-main' },
          h('p', { class: 'pick-title' }, h('span', { class: 'num pick-time' }, `${c.onDate && visitWindows(draft).length===1 ? '' : DATE_SHORT[(a.facts.timing as {date: string}).date] + ' '}${t.start}–${t.end}`), a.facts.title),
          h('p', { class: 'pick-meta' }, `${venueText(a)} · ${accessLabel(a.id)}${a.facts.companyNote ? ` · ${a.facts.companyNote}` : ''}`),
          a.facts.program ? h('div', { class: 'small muted' },
            a.facts.program.conditions.join(' · '), ' ', sourceLink('회차 원문', a.facts.sources[0]!.url)) : null,
          h('p', { class: 'pick-flag', 'data-flag-for': a.id }, flagsText(c)),
        ),
        priorityControl('session', a.id, a.facts.title),
      );
    };
    const accessLabel = (id: string) => {
      const a = ds.activities.find((x) => x.id === id)!;
      if (a.facts.program) return a.facts.program.admission;
      const ac = a.facts.access;
      if (ac.kind === 'standard') return 'Standard 입장';
      if (ac.kind === 'track') return `${ds.tracks.find((t) => t.id === ac.trackId)?.name ?? ac.trackId} 트랙 또는 Premium${a.facts.seating === 'first-come' ? ' · 좌석 선착순' : ''}`;
      return '초청 전용';
    };

    const groups = classify();
    const panel = (id: string, label: string, body: Child[], open = false) => {
      const region = h('div', { class: 'panel', id, hidden: !open }, body);
      const btn = h(
        'button',
        {
          type: 'button',
          class: 'btn btn-secondary panel-toggle',
          'aria-expanded': String(open),
          'aria-controls': id,
          onclick: () => {
            const nowOpen = region.hidden;
            region.hidden = !nowOpen;
            btn.setAttribute('aria-expanded', String(nowOpen));
            if (nowOpen) region.querySelector<HTMLElement>('h3')?.focus();
          },
        },
        label,
      );
      return { btn, region };
    };

    const booths = panel('survey-booths', '추가 전시 부스 선택', [
      h('h3', {tabindex:'-1'}, '전시 부스'),
      ...routeBooths.map((a) => h('div',{class:'pick-row','data-id':a.id},
        h('div',{class:'pick-main'},h('strong',null,a.facts.title),
          h('p',{class:'small'},venueText(a),' · ',sourceLink('공식 도면',a.facts.sources[1]!.url))),
        priorityControl('booth',a.id,a.facts.title))),
    ]);

    const dateLabel = visitWindows(draft).map(d=>d.date ? DATE_SHORT[d.date] : '선택한 방문일').join(', ');
    const todayRows = groups.onDate.map(sessionRow);
    const otherRows = groups.otherDate.map(sessionRow);
    const searchable = [...groups.onDate, ...groups.otherDate].map(({activity: a}) =>
      [a.facts.title, a.facts.program?.track, venueText(a), a.facts.program?.admission, a.facts.companyNote].join(' ').toLowerCase());
    const count = h('p', {class: 'small', role: 'status'}, `방문일 ${todayRows.length}회 · 다른 날 ${otherRows.length}회`);
    const rows = [...todayRows, ...otherRows];
    const search = h('input', {id: 'program-search', type: 'search', oninput: (e: Event) => {
      const query = (e.target as HTMLInputElement).value.trim().toLowerCase();
      let today = 0, other = 0;
      rows.forEach((row, i) => {
        row.hidden = !searchable[i]!.includes(query);
        if (!row.hidden) { if (i < todayRows.length) today++; else other++; }
      });
      count.textContent = `방문일 ${today}회 · 다른 날 ${other}회`;
    }});
    const otherDay = panel(
      'other-day-panel',
      `다른 날 발표도 보기 (${groups.otherDate.length}개)`,
      [
        h('p', { class: 'hint' }, '방문일과 다른 날입니다. 필수로 고르면 충돌로 표시합니다.'),
        otherRows,
      ],
      groups.otherDate.some((c) => c.priority),
    );
    const sessions = panel(
      'sessions-panel',
      '발표 목록에서 추가',
      [
        h('h3', { id: 'sessions-panel-h', tabindex: '-1' }, `${dateLabel} 발표`),
        h('p', { class: 'hint' }, `${TERMS.must}: 우선 반영 · ${TERMS.nice}: 시간과 비용이 맞으면 넣음 · 시각은 현지 PST`),
        h('label', { for: 'program-search' }, '발표·행사명, 트랙, 장소 검색'), search, count,
        groups.onDate.length ? todayRows : h('p', null, '방문일을 먼저 고르면 그날 발표를 보여줍니다.'),
        otherDay.btn,
        otherDay.region,
      ],
      pending?.id === 'sessions-panel-h',
    );

    const nameInput = h('input', { id: 'f-unlisted', maxlength: 60, autocomplete: 'off', 'aria-describedby': 'hint-unlisted err-unlisted' });
    const kindSel = h('select', { id: 'f-unlisted-kind' }, h('option', { value: 'session' }, '들을 발표'), h('option', { value: 'meeting' }, '담당자 미팅 희망'));
    const prioSel = h('select', { id: 'f-unlisted-prio' }, h('option', { value: 'nice' }, TERMS.nice), h('option', { value: 'must' }, TERMS.must));
    const addUnlisted = () => {
      const name = nameInput.value.trim();
      const err = document.getElementById('err-unlisted');
      if (!name) {
        if (err) {
          err.textContent = '추가할 회사 이름을 입력하십시오.';
          err.hidden = false;
        }
        nameInput.setAttribute('aria-invalid', 'true');
        nameInput.focus();
        return;
      }
      if (err) err.hidden = true;
      nameInput.removeAttribute('aria-invalid');
      set('unlisted', [...draft.unlisted, { name: name.slice(0, 60), kind: kindSel.value as TargetKind, priority: prioSel.value as Priority }]);
      nameInput.value = '';
      live.textContent = `‘${name}’ 항목을 확인 필요 목록에 추가했습니다.`;
      nameInput.focus();
    };
    const meetings = panel(
      'meetings-panel',
      '담당팀 미팅 희망 추가',
      [
        h('h3', { id: 'meetings-panel-h', tabindex: '-1' }, '담당팀 미팅 희망'),
        h('p', { class: 'hint' }, '미팅을 희망하는 기업은 준비 메모에 기록합니다. 실제 일정은 해당 기업과 별도로 협의해야 합니다.'),
        ds.companies.map((c) =>
          h(
            'div',
            { class: 'pick-row', 'data-id': c.id },
            h('div', { class: 'pick-main' }, h('p', { class: 'pick-title' }, c.name), h('p', { class: 'pick-meta' }, c.meetingFact)),
            priorityControl('meeting', c.id, c.name),
          ),
        ),
        h('h3', { id: 'unlisted-h' }, '목록에 없는 발표·미팅 상대'),
        h('p', { class: 'hint', id: 'hint-unlisted' }, '검토 범위에 없는 회사는 ‘확인 필요’로 표시합니다.'),
        h(
          'div',
          { class: 'unlisted-form' },
          h('div', { class: 'field grow' }, h('label', { for: 'f-unlisted' }, '회사 이름'), nameInput),
          h('div', { class: 'field' }, h('label', { for: 'f-unlisted-kind' }, '목적'), kindSel),
          h('div', { class: 'field' }, h('label', { for: 'f-unlisted-prio' }, '우선순위'), prioSel),
          h('button', { type: 'button', class: 'btn btn-secondary', onclick: addUnlisted }, '확인 필요에 추가'),
        ),
        errorSlot('unlisted'),
      ],
      pending?.id === 'meetings-panel-h' || draft.unlisted.length > 0,
    );

    // 고른 항목 요약(항목·현재 값·바꾸기/빼기)
    const chosen = h('div', { class: 'chosen', id: 'chosen' });
    const submitBtn = h('button', { type: 'submit', class: 'btn btn-primary' });
    const renderChosen = () => {
      const g = classify();
      const all = [...g.onDate, ...g.otherDate].filter((c) => c.priority);
      const mtgs = draft.targets.filter((t) => t.kind === 'meeting');
      const items: HTMLElement[] = [];
      for (const c of all) {
        const a = c.activity;
        const t = a.facts.timing as { date: string; start: string; end: string };
        const flag = flagsText(c);
        items.push(
          h(
            'li',
            null,
            h('span', { class: 'chosen-prio' }, c.priority === 'must' ? TERMS.must : TERMS.nice),
            h('span', null, `${shortActivityName(a, ds)} · ${DATE_SHORT[t.date]} ${t.start}–${t.end}`),
            flag ? h('span', { class: 'chosen-flag' }, flag) : null,
            h(
              'button',
              {
                type: 'button',
                class: 'btn-text',
                onclick: () => {
                  setPriority('session', a.id, '');
                  live.textContent = `‘${shortActivityName(a, ds)}’ 항목을 제외했습니다.`;
                  (chosen.querySelector('button') ?? submitBtn).focus();
                },
              },
              '빼기',
              h('span', { class: 'sr-only' }, ` ${shortActivityName(a, ds)}`),
            ),
          ),
        );
      }
      for (const a of routeBooths) {
        const priority = getPriority('booth',a.id);
        if (priority) items.push(h('li',null, h('span',{class:'chosen-prio'},priority === 'must' ? TERMS.must : TERMS.nice),a.facts.title));
      }
      for (const m of mtgs) {
        const name = ds.companies.find((c) => c.id === m.refId)?.name ?? m.refId;
        items.push(h('li', null, h('span', { class: 'chosen-prio' }, m.priority === 'must' ? TERMS.must : TERMS.nice), h('span', null, `${name} 담당팀 미팅 희망 · 일정 아님`)));
      }
      for (const u of draft.unlisted) {
        items.push(h('li', null, h('span', { class: 'chosen-prio' }, u.priority === 'must' ? TERMS.must : TERMS.nice), h('span', null, `${u.name} · 자료 범위 밖, 확인 필요`)));
      }
      chosen.replaceChildren(
        h('h3', { class: 'col-label' }, '선택한 활동'),
        items.length ? h('ul', { class: 'chosen-list' }, items) : h('p', { class: 'small' }, '선택 사항입니다.'),
      );
      submitBtn.textContent = '기업·활동 선택으로 돌아가기';
      // 패널 안 행의 충돌·다른 날 표시만 갱신(다시 그리지 않아 초점 유지)
      for (const c of [...g.onDate, ...g.otherDate]) {
        const el = stepHost.querySelector<HTMLElement>(`[data-flag-for="${c.activity.id}"]`);
        if (el) el.textContent = flagsText(c);
      }
    };
    onDraftChange = renderChosen;
    renderChosen();

    return [
      chosen,
      h('div', { class: 'panel-toggles' }, sessions.btn, booths.btn, meetings.btn),
      booths.region,
      sessions.region,
      meetings.region,
      submitBtn,
    ];
  };

  /* ---------- 오류 요약 ↔ 인라인 오류 ---------- */

  function renderErrors(focusSummary: boolean) {
    stepHost.querySelectorAll<HTMLElement>('[data-error-for]').forEach((e) => {
      if (e.id === 'err-unlisted') return;
      e.hidden = true;
      e.textContent = '';
    });
    stepHost.querySelectorAll('[aria-invalid]').forEach((e) => {
      if ((e as HTMLElement).id !== 'f-unlisted') e.removeAttribute('aria-invalid');
    });
    stepHost.querySelectorAll('.field.has-error').forEach((e) => e.classList.remove('has-error'));
    for (const e of shown) {
      const slotEl = stepHost.querySelector<HTMLElement>(`[data-error-for="${e.field}"]`);
      if (slotEl) {
        slotEl.textContent = e.message;
        slotEl.hidden = false;
        slotEl.closest('.field')?.classList.add('has-error');
      }
      document.getElementById(`f-${e.field}`)?.setAttribute('aria-invalid', 'true');
    }
    if (shown.length === 0) {
      errorBox.hidden = true;
      errorBox.replaceChildren();
      return;
    }
    errorBox.replaceChildren(
      h('h2', { class: 'error-title', id: 'err-title' }, `확인할 항목 ${shown.length}개`),
      h(
        'ul',
        null,
        shown.map((e) =>
          h(
            'li',
            null,
            h(
              'a',
              {
                href: `#f-${e.field}`,
                onclick: (ev: Event) => {
                  ev.preventDefault();
                  focusField(`f-${e.field}`);
                },
              },
              e.message,
            ),
          ),
        ),
      ),
    );
    errorBox.hidden = false;
    if (focusSummary) errorBox.focus();
  }

  function focusField(id: string): boolean {
    const t = document.getElementById(id);
    if (!t) return false;
    const panelEl = t.closest<HTMLElement>('.panel');
    if (panelEl?.hidden) {
      panelEl.hidden = false;
      stepHost.querySelector(`[aria-controls="${panelEl.id}"]`)?.setAttribute('aria-expanded', 'true');
    }
    const det = t.closest('details');
    if (det && !det.open) det.open = true;
    const focusable = t.matches('input,select,textarea,h3,h2')
      ? t
      : (t.querySelector<HTMLElement>('input:checked') ?? t.querySelector<HTMLElement>('input,select,textarea'));
    (focusable ?? t).focus();
    (focusable ?? t).scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior });
    return true;
  }

  /* ---------- 단계 렌더링 ---------- */

  const goTo = (n: 1 | 2 | 3, focus = true) => {
    step = n;
    setStep(n);
    shown = [];
    renderStep(focus);
  };

  function renderStepper() {
    stepper.replaceChildren(
      ...STEP_ORDER.map((n, i) => {
        const t = n === 3 ? '기업·활동 선택' : STEP_TITLES[n];
        const state = n === step ? 'current' : i < STEP_ORDER.indexOf(step) ? 'done' : 'todo';
        const labelNode = [h('span', { class: 'step-num num' }, String(i + 1)), h('span', null, t), state === 'done' ? h('span', { class: 'sr-only' }, ' (입력함, 눌러서 수정)') : null];
        return h(
          'li',
          { class: `step ${state}`, 'aria-current': state === 'current' ? 'step' : null },
          state === 'done' ? h('button', { type: 'button', class: 'step-btn', onclick: () => goTo(n) }, labelNode) : h('span', { class: 'step-btn' }, labelNode),
        );
      }),
    );
  }

  function renderStep(focus: boolean) {
    onDraftChange = null;
    renderStepper();
    const body = step === 1 ? purposeFields() : step === 2 ? conditionFields() : activityFields();
    const screenNumber = STEP_ORDER.indexOf(step) + 1;
    const heading = h('h1', { class: 'step-title', tabindex: '-1', 'data-step': String(step) },
      h('span', { class: 'sr-only' }, `${screenNumber}단계 · `), STEP_TITLES[step]);
    const question = h('p', { class: 'step-q' }, STEP_QUESTIONS[step]);
    const nav = h('div', {class:'form-nav'},
      step === 1 ? h('button', { type: 'button', class: 'btn btn-text', onclick: () => goTo(2) }, '이전 단계') : null,
      step === 3 ? null : h('button', { type:'submit', class:'btn btn-primary' },
        step === 2 ? '다음 단계 · 방문 목적' : '추천 기업·활동 보기'));
    const answers =
      step !== 2
        ? h(
            'section',
            { class: 'answers-box', 'aria-labelledby': 'answers-h' },
            h('h2', { id: 'answers-h', class: 'col-label' }, '입력한 조건'),
            answersList(answerItems(draft, { include: step === 1 ? [2] : [2, 1] }), ctx, (it) => {
              if (typeof it.step === 'number') {
                goTo(it.step, false);
                focusField(it.focusId);
                return true;
              }
              return false;
            }),
          )
        : null;
    stepHost.replaceChildren(heading, question, h('div', { class: 'step-body' }, body), nav, answers ?? '');
    document.title = `${STEP_TITLES[step]} · 방문 조건 · ${productTitle()}`;
    renderErrors(false);
    if (focus) heading.focus();
  }

  const onSubmit = (e: Event) => {
    e.preventDefault();
    const errors = validateCesTripDraft(draft).errors.filter(e=>step!==2 || e.step===2).map(e=>({...e,message:e.step===2 && visitWindows(draft).length>1 ? (e.dayIndex+1)+'번째 방문일 · '+e.message:e.message}));
    if (errors.length) {
      const first = STEP_ORDER.find(section => errors.some(error => error.step === section))!;
      if (first !== step) goTo(first, false);
      const errs = errors.filter((x) => x.step === first);
      shown = errs.filter((er, i) => errs.findIndex((x) => x.field === er.field) === i);
      renderErrors(true);
      return;
    }
    if (step === 2) {
      goTo(1);
      return;
    }
    markSubmitted(slot);
    setUi({ optionId: null, stopNumber: null });
    ctx.navigate('/booths');
  };

  const message = takeFlash();
  const node = h(
    'section',
    { class: 'band-paper page brief' },
    h(
      'div',
      { class: 'wrap narrow' },
      slot !== 'own'
        ? h(
            'div',
            { class: 'notice' },
            h('p', null, '가상 기업 예시를 고치는 중입니다. 내 회사 입력은 따로 남아 있습니다.'),
            h(
              'button',
              {
                type: 'button',
                class: 'btn btn-text',
                onclick: () => {
                  setActiveSlot('own');
                  ctx.rerender({ focusMain: true });
                },
              },
              '내 회사 입력으로 전환',
            ),
            h(
              'button',
              {
                type: 'button',
                class: 'btn btn-text',
                onclick: () => {
                  resetExample();
                  ctx.rerender({ focusMain: true });
                },
              },
              '예시 처음 값으로',
            ),
          )
        : null,
      message ? h('p', { class: 'notice', role: 'status' }, message) : null,
      h('nav', { class: 'progress', 'aria-label': '입력 단계' }, stepper),
      errorBox,
      h('form', { class: 'brief-form', novalidate: true, onsubmit: onSubmit }, stepHost),
      h('div', { class: 'save-area' }, h('p', { class: 'save-note' }, '입력 내용은 현재 브라우저 탭에 임시 저장됩니다.'), clearControl(ctx)),
      live,
    ),
  );

  renderStep(false);
  return {
    title: `${STEP_TITLES[step]} · 방문 조건 · ${productTitle()}`,
    node,
    afterMount: () => (pending ? focusField(pending.id) : false),
  };
};
