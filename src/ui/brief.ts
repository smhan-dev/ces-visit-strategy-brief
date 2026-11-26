import { DATA_VERIFIED_AT, DEFAULT_REGISTRATION_DATE, PLAN_CONFIG } from '../config.js';
import { COUNTERPART_LABELS, DATE_LABELS, DATE_SHORT, INDUSTRY_LABELS, NEXT_STEP_LABELS, OUTCOME_LABELS, PRODUCT_LABELS, ROLE_LABELS, TOPIC_LABELS } from '../data/labels.js';
import { SAMPLE_DATASET } from '../data/sample.js';
import { venueText } from '../engine/format.js';
import { classifySessions, type SessionChoice } from '../engine/sessionPicker.js';
import type { CounterpartId, IndustryId, NextStepId, Priority, ProductCategoryId, TargetKind, TopicId } from '../engine/types.js';
import { reconcileErrors, validateAll, validateStep, type BriefDraft, type FieldError, type FieldId } from '../engine/validate.js';
import { shortActivityName } from '../engine/verdict.js';
import { getActiveSlot, getDraft, getStep, markSubmitted, resetExample, saveDraft, setActiveSlot, setStep, setUi, takePendingFocus } from '../store.js';
import type { View } from '../router.js';
import { h, type Child } from './dom.js';
import { productTitle } from './layout.js';
import { answerItems, answersList, clearControl, TERMS, takeFlash } from './shared.js';

const ds = SAMPLE_DATASET;
const STEP_TITLES = ['방문 목적', '일정·예산', '발표·미팅'] as const;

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
  /** 3단계에서 값이 바뀔 때 요약·버튼 문구를 다시 맞춘다 */
  let onDraftChange: (() => void) | null = null;

  const save = () => saveDraft(draft, slot);
  const set = <K extends keyof BriefDraft>(k: K, v: BriefDraft[K]) => {
    draft = { ...draft, [k]: v };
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

  /* ---------- 1단계: 방문 목적 ---------- */

  const step1 = (): Child[] => {
    const otherInput = textField('interestOther', '기타 관심 분야', draft.interestOther, (v) => set('interestOther', v), { maxlength: 40, autocomplete: 'off' });
    otherInput.hidden = !draft.interestOtherOn;
    const industryOther = textField('industryOther', '기타 업종', draft.industryOther, (v) => set('industryOther', v), { maxlength: 40, autocomplete: 'off' });
    industryOther.hidden = draft.industry !== 'other';
    const optionalFilled = !!(draft.companyName || draft.productName || draft.industry || draft.interestCompaniesText);
    return [
      radioGroup(
        'productCategory',
        '우리 제품 또는 기술',
        (Object.keys(PRODUCT_LABELS) as ProductCategoryId[]).map((k) => [k, PRODUCT_LABELS[k]]),
        draft.productCategory,
        (v) => set('productCategory', v as ProductCategoryId),
        '이 분류와 전시 제품이 연결된 부스만 후보가 됩니다.',
      ),
      radioGroup(
        'counterpart',
        '만나고 싶은 상대',
        (Object.keys(COUNTERPART_LABELS) as CounterpartId[]).map((k) => [k, COUNTERPART_LABELS[k]]),
        draft.counterpart,
        (v) => set('counterpart', v as CounterpartId),
        '이 역할을 공식 자료로 확인한 전시사만 후보가 됩니다.',
      ),
      radioGroup(
        'nextStep',
        '현장에서 얻고 싶은 다음 단계',
        (Object.keys(NEXT_STEP_LABELS) as NextStepId[]).map((k) => [k, NEXT_STEP_LABELS[k]]),
        draft.nextStep,
        (v) => set('nextStep', v as NextStepId),
        '후보 순서와 현장에서 물을 질문이 달라집니다.',
      ),
      radioGroup(
        'role',
        '방문자 역할',
        (Object.keys(ROLE_LABELS) as (keyof typeof ROLE_LABELS)[]).map((k) => [k, ROLE_LABELS[k]]),
        draft.role,
        (v) => set('role', v as BriefDraft['role']),
        '발표 추천 이유와 질문 문구를 역할에 맞춥니다.',
      ),
      radioGroup(
        'outcome',
        '최우선 성과',
        (Object.keys(OUTCOME_LABELS) as (keyof typeof OUTCOME_LABELS)[]).map((k) => [k, OUTCOME_LABELS[k]]),
        draft.outcome,
        (v) => set('outcome', v as BriefDraft['outcome']),
        '담당자 접점(부스)과 시장 흐름(발표) 중 무엇을 앞에 둘지 정합니다.',
      ),
      h(
        'fieldset',
        { class: 'field choice', id: 'f-interests', 'aria-describedby': 'why-interests' },
        h('legend', null, '관심 기술 (여러 개 고를 수 있음)'),
        h('p', { class: 'why', id: 'why-interests' }, '고른 주제와 겹치는 발표를 루트 후보로 올립니다.'),
        h(
          'div',
          { class: 'choice-row' },
          (Object.keys(TOPIC_LABELS) as TopicId[]).map((t) =>
            h(
              'label',
              { class: 'choice-opt' },
              h('input', {
                type: 'checkbox',
                value: t,
                checked: draft.interests.includes(t),
                onchange: (e: Event) => {
                  const on = (e.target as HTMLInputElement).checked;
                  set('interests', on ? [...draft.interests.filter((x) => x !== t), t] : draft.interests.filter((x) => x !== t));
                },
              }),
              h('span', { class: 'choice-text' }, TOPIC_LABELS[t]),
            ),
          ),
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
            h('span', { class: 'choice-text' }, '기타(지원 영역 밖)'),
          ),
        ),
      ),
      otherInput,
      h(
        'details',
        { class: 'optional', open: optionalFilled, id: 'optional-1' },
        h('summary', null, '표시용 정보 (선택) — 회사·제품 이름, 업종, 관심 기업'),
        h('p', { class: 'hint' }, '추천 판단에는 쓰지 않고 결과 제목과 메모에 씁니다. 관심 기업명만 ‘표본에 있는지’ 확인에 씁니다. 실제 고객 정보·기밀은 넣지 마세요.'),
        textField('companyName', '우리 회사명 또는 별칭', draft.companyName, (v) => set('companyName', v), { maxlength: 60, autocomplete: 'organization' }),
        textField('productName', '제품명 또는 한 줄 설명', draft.productName, (v) => set('productName', v), { maxlength: 80, autocomplete: 'off' }, '예: 차량용 센서 모듈'),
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
          '이름이 같아도 상대 유형 근거를 대신하지 않습니다. 표본에 없으면 ‘확인 필요’로 남깁니다.',
        ),
      ),
    ];
  };

  /* ---------- 2단계: 일정·예산 ---------- */

  const otherDayNote = h('p', { class: 'field-note', id: 'date-note', 'aria-live': 'polite' });
  const updateDateNote = () => {
    const off = draft.targets
      .filter((t) => t.kind === 'session')
      .map((t) => ds.activities.find((a) => a.id === t.refId))
      .filter((a) => a && a.facts.timing.kind === 'fixed' && draft.date && a.facts.timing.date !== draft.date);
    otherDayNote.textContent = off.length
      ? `이미 고른 발표 ${off.length}개(${off.map((a) => `${shortActivityName(a!, ds)} ${DATE_SHORT[(a!.facts.timing as { date: string }).date]}`).join(', ')})는 이 방문일과 다른 날입니다. 지우지 않고 3단계와 결과에서 충돌로 표시합니다.`
      : '';
    otherDayNote.hidden = off.length === 0;
  };

  const step2 = (): Child[] => {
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
    return [
      radioGroup(
        'date',
        '방문일 (CES 2027, 하루)',
        [
          ['2027-01-06', DATE_LABELS['2027-01-06']!],
          ['2027-01-07', DATE_LABELS['2027-01-07']!],
        ],
        draft.date,
        (v) => {
          set('date', v as BriefDraft['date']);
          updateDateNote();
        },
        '발표 후보가 이 날짜로 정해집니다.',
        otherDayNote,
      ),
      h(
        'fieldset',
        { class: 'field', id: 'f-avail', 'aria-describedby': 'why-avail' },
        h('legend', null, '현지 가용 시간 (PST)'),
        h('p', { class: 'why', id: 'why-avail' }, `이 시간 밖의 발표는 빼고, 부스는 ${PLAN_CONFIG.boothWindow.start}–${PLAN_CONFIG.boothWindow.end} 안에서 ${PLAN_CONFIG.boothVisitMin}분씩 제안합니다(공식 운영시간 아님).`),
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
      h(
        'div',
        { class: 'field' },
        h('label', { for: 'f-budget' }, '1인 입장 예산 (USD)'),
        h('p', { class: 'why', id: 'why-budget' }, '입장비만 비교합니다. 확인되지 않은 트랙 추가금이 있으면 예산 안이라고 단정하지 않습니다.'),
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
              },
            }),
            h('span', { class: 'choice-text' }, TERMS.undecided),
          ),
        ),
      ),
      radioGroup(
        'heldPass',
        '이미 보유한 패스',
        [
          ['none', '없음'],
          ['standard', 'Standard'],
          ['premium', 'Premium'],
        ],
        draft.heldPass,
        (v) => set('heldPass', v as BriefDraft['heldPass']),
        '이미 산 패스는 다시 청구하지 않고 지금부터의 추가 지출만 계산합니다.',
      ),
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
        '확보하고 전용 경로로 등록할 때만 조건부 할인을 반영합니다. 검토 중이면 반영하지 않습니다.',
      ),
      textField(
        'registrationDate',
        '등록 예정일',
        draft.registrationDate,
        (v) => set('registrationDate', v),
        { type: 'date', min: DATA_VERIFIED_AT, max: '2027-01-07' },
        `패스 정가 구간(2026-11-30까지 / 12-01부터)을 정합니다. 기본값 ${DEFAULT_REGISTRATION_DATE}.`,
      ),
      h(
        'details',
        { class: 'optional', open: draft.transportText !== '' || draft.mealsText !== '' },
        h('summary', null, '현지 교통비·식비 직접 추산 (선택)'),
        h('p', { class: 'hint' }, `입력한 값만 더합니다. 비워 두면 $0이 아니라 ‘${TERMS.unestimated}’으로 표시합니다.`),
        h(
          'div',
          { class: 'inline-fields' },
          textField('transport', '현지 교통비 (USD, 1인)', draft.transportText, (v) => set('transportText', v), { inputmode: 'decimal', autocomplete: 'off' }),
          textField('meals', '식비 (USD, 1인)', draft.mealsText, (v) => set('mealsText', v), { inputmode: 'decimal', autocomplete: 'off' }),
        ),
      ),
    ];
  };

  /* ---------- 3단계: 발표·미팅(필요할 때만) ---------- */

  const flagsText = (c: SessionChoice): string => {
    const f: string[] = [];
    if (!c.onDate) f.push(`방문일과 다른 날(${DATE_SHORT[(c.activity.facts.timing as { date: string }).date]})`);
    if (c.inviteOnly) f.push('초청 전용 — 일정에 넣지 않음');
    if (c.outsideHours) f.push('가용 시간 밖');
    if (c.conflictsWith.length) {
      f.push(
        `${c.conflictsWith
          .map((id) => ds.activities.find((a) => a.id === id))
          .filter(Boolean)
          .map((a) => shortActivityName(a!, ds))
          .join(', ')}과 함께 들을 수 없음`,
      );
    }
    return f.join(' · ');
  };

  const step3 = (): Child[] => {
    const classify = () => classifySessions({ date: draft.date, availStart: draft.availStart, availEnd: draft.availEnd, targets: draft.targets }, ds, PLAN_CONFIG);
    const sessionRow = (c: SessionChoice): HTMLElement => {
      const a = c.activity;
      const t = a.facts.timing as { start: string; end: string };
      return h(
        'div',
        { class: 'pick-row', 'data-id': a.id },
        h(
          'div',
          { class: 'pick-main' },
          h('p', { class: 'pick-title' }, h('span', { class: 'num pick-time' }, `${t.start}–${t.end}`), a.facts.title),
          h('p', { class: 'pick-meta' }, `${venueText(a)} · ${accessLabel(a.id)}${a.facts.companyNote ? ` · ${a.facts.companyNote}` : ''}`),
          h('p', { class: 'pick-flag', 'data-flag-for': a.id }, flagsText(c)),
        ),
        priorityControl('session', a.id, a.facts.title),
      );
    };
    const accessLabel = (id: string) => {
      const a = ds.activities.find((x) => x.id === id)!;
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

    const dateLabel = draft.date ? DATE_LABELS[draft.date] : '선택한 방문일';
    const otherDay = panel(
      'other-day-panel',
      `다른 날 발표도 보기 (${groups.otherDate.length}개)`,
      [
        h('p', { class: 'hint' }, '방문일과 다른 날 일정입니다. 필수로 고르면 결과에서 충돌로 표시합니다.'),
        groups.otherDate.map(sessionRow),
      ],
      groups.otherDate.some((c) => c.priority),
    );
    const sessions = panel(
      'sessions-panel',
      '발표 목록에서 추가',
      [
        h('h3', { id: 'sessions-panel-h', tabindex: '-1' }, `${dateLabel} 발표`),
        h('p', { class: 'hint' }, `‘${TERMS.must}’는 반드시 넣고, 넣을 수 없으면 이유를 보여줍니다. ‘${TERMS.nice}’은 시간과 비용이 맞을 때만 넣습니다. 시각은 현지 PST 공식 일정입니다.`),
        groups.onDate.length ? groups.onDate.map(sessionRow) : h('p', null, '방문일을 먼저 고르면 그날 발표를 보여줍니다.'),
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
          err.textContent = '추가할 회사 이름을 입력하세요.';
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
      live.textContent = `${name}을(를) 확인 필요 목록에 추가했습니다.`;
      nameInput.focus();
    };
    const meetings = panel(
      'meetings-panel',
      '담당팀 미팅 희망 추가',
      [
        h('h3', { id: 'meetings-panel-h', tabindex: '-1' }, '담당팀 미팅 희망'),
        h('p', { class: 'hint' }, '미팅은 일정에 넣지 않습니다. 공식 경로로 요청할 준비 메모를 만듭니다.'),
        ds.companies.map((c) =>
          h(
            'div',
            { class: 'pick-row', 'data-id': c.id },
            h('div', { class: 'pick-main' }, h('p', { class: 'pick-title' }, c.name), h('p', { class: 'pick-meta' }, c.meetingFact)),
            priorityControl('meeting', c.id, c.name),
          ),
        ),
        h('h3', { id: 'unlisted-h' }, '목록에 없는 발표·미팅 상대'),
        h('p', { class: 'hint', id: 'hint-unlisted' }, '표본에 없는 회사는 결과에 ‘확인 필요’로 남깁니다. CES에 참가하지 않는다는 뜻이 아닙니다.'),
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
                  live.textContent = `${shortActivityName(a, ds)}를 뺐습니다.`;
                  (chosen.querySelector('button') ?? submitBtn).focus();
                },
              },
              '빼기',
              h('span', { class: 'sr-only' }, ` ${shortActivityName(a, ds)}`),
            ),
          ),
        );
      }
      for (const m of mtgs) {
        const name = ds.companies.find((c) => c.id === m.refId)?.name ?? m.refId;
        items.push(h('li', null, h('span', { class: 'chosen-prio' }, m.priority === 'must' ? TERMS.must : TERMS.nice), h('span', null, `${name} 담당팀 미팅 희망 · 일정 아님`)));
      }
      for (const u of draft.unlisted) {
        items.push(h('li', null, h('span', { class: 'chosen-prio' }, u.priority === 'must' ? TERMS.must : TERMS.nice), h('span', null, `${u.name} · 표본 밖, 확인 필요`)));
      }
      chosen.replaceChildren(
        h('h3', { class: 'col-label' }, '고른 발표·미팅'),
        items.length ? h('ul', { class: 'chosen-list' }, items) : h('p', { class: 'small' }, '아직 없습니다. 정해 둔 것이 없으면 그대로 다음으로 가세요. 관심 기술로 발표를 추천합니다.'),
      );
      submitBtn.textContent = items.length ? '부스 후보 보기' : '정해 둔 발표·미팅 없이 부스 후보 보기';
      // 패널 안 행의 충돌·다른 날 표시만 갱신(다시 그리지 않아 초점 유지)
      for (const c of [...g.onDate, ...g.otherDate]) {
        const el = stepHost.querySelector<HTMLElement>(`[data-flag-for="${c.activity.id}"]`);
        if (el) el.textContent = flagsText(c);
      }
    };
    onDraftChange = renderChosen;
    renderChosen();

    return [
      h('p', { class: 'step-note' }, '반드시 들을 발표나 만나고 싶은 담당팀이 있을 때만 고릅니다. 부스는 다음 화면에서 공식 근거가 있는 후보 중에 담습니다.'),
      chosen,
      h('div', { class: 'panel-toggles' }, sessions.btn, meetings.btn),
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
      ...STEP_TITLES.map((t, i) => {
        const n = (i + 1) as 1 | 2 | 3;
        const state = n === step ? 'current' : n < step ? 'done' : 'todo';
        const labelNode = [h('span', { class: 'step-num num' }, String(n)), h('span', null, t), state === 'done' ? h('span', { class: 'sr-only' }, ' (입력함, 눌러서 수정)') : null];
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
    const body = step === 1 ? step1() : step === 2 ? step2() : step3();
    const heading = h('h2', { class: 'step-title', tabindex: '-1' }, `${step}. ${STEP_TITLES[step - 1]}`);
    const nextLabel = step === 1 ? '다음: 일정·예산' : '다음: 발표·미팅';
    const nav = h(
      'div',
      { class: 'form-nav' },
      step > 1 ? h('button', { type: 'button', class: 'btn btn-text', onclick: () => goTo((step - 1) as 1 | 2) }, '이전 단계') : null,
      step < 3
        ? h(
            'button',
            {
              type: 'button',
              class: 'btn btn-primary',
              onclick: () => {
                const errs = validateStep(draft, step);
                if (errs.length) {
                  shown = errs.filter((e, i) => errs.findIndex((x) => x.field === e.field) === i);
                  renderErrors(true);
                } else goTo((step + 1) as 2 | 3);
              },
            },
            nextLabel.replace('다음: ', '다음 단계 · '),
          )
        : null,
    );
    const answers =
      step > 1
        ? h(
            'section',
            { class: 'answers-box', 'aria-labelledby': 'answers-h' },
            h('h3', { id: 'answers-h', class: 'col-label' }, '지금까지 고른 것'),
            answersList(answerItems(draft, { include: step === 2 ? [1] : [1, 2] }), ctx, (it) => {
              if (typeof it.step === 'number') {
                goTo(it.step, false);
                focusField(it.focusId);
                return true;
              }
              return false;
            }),
          )
        : null;
    stepHost.replaceChildren(heading, h('div', { class: 'step-body' }, body), nav, answers ?? '');
    renderErrors(false);
    if (focus) heading.focus();
  }

  const onSubmit = (e: Event) => {
    e.preventDefault();
    if (step < 3) return;
    const { errors } = validateAll(draft);
    if (errors.length) {
      const first = Math.min(...errors.map((x) => x.step)) as 1 | 2 | 3;
      if (first !== step) goTo(first, false);
      const errs = errors.filter((x) => x.step === first);
      shown = errs.filter((er, i) => errs.findIndex((x) => x.field === er.field) === i);
      renderErrors(true);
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
      h('h1', { class: 'page-title' }, '회사 브리프'),
      h('p', { class: 'lead-sm' }, '방문 목적, 일정과 예산, 꼭 들을 발표를 차례로 정하면 맞는 부스 후보와 루트를 계산합니다. 입력은 이 탭에만 저장됩니다.'),
      slot === 'example'
        ? h(
            'div',
            { class: 'notice' },
            h('p', null, '가상 기업 ‘한빛모빌리티’ 예시를 고치고 있습니다. 내 회사 입력은 따로 보존됩니다.'),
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
      h('nav', { class: 'progress', 'aria-label': '브리프 단계' }, stepper),
      errorBox,
      h('form', { class: 'brief-form', novalidate: true, onsubmit: onSubmit }, stepHost),
      clearControl(ctx),
      live,
    ),
  );

  renderStep(false);
  return {
    title: `회사 브리프 · ${productTitle()}`,
    node,
    afterMount: () => (pending ? focusField(pending.id) : false),
  };
};
