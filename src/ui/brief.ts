import { DATA_VERIFIED_AT, DEFAULT_REGISTRATION_DATE, PLAN_CONFIG } from '../config.js';
import { COUNTERPART_LABELS, DATE_LABELS, INDUSTRY_LABELS, NEXT_STEP_LABELS, OUTCOME_LABELS, PRODUCT_LABELS, ROLE_LABELS, TOPIC_LABELS } from '../data/labels.js';
import { SAMPLE_DATASET } from '../data/sample.js';
import { venueText } from '../engine/format.js';
import type { Activity, CounterpartId, IndustryId, NextStepId, Priority, ProductCategoryId, TargetKind, TopicId } from '../engine/types.js';
import { validateAll, validateStep, type BriefDraft, type FieldError, type FieldId } from '../engine/validate.js';
import { clearAll, getActiveSlot, getDraft, getStep, markSubmitted, saveDraft, setActiveSlot, setStep, setUi } from '../store.js';
import type { View } from '../router.js';
import { h, type Child } from './dom.js';
import { productTitle } from './layout.js';

const ds = SAMPLE_DATASET;
const STEP_TITLES = ['방문 목적·제품', '필수 세션·미팅', '일정·예산'] as const;

let flash: string | null = null;

function accessText(a: Activity): string {
  const ac = a.facts.access;
  if (ac.kind === 'standard') return 'Standard 입장';
  if (ac.kind === 'track') return `${ds.tracks.find((t) => t.id === ac.trackId)?.name ?? ac.trackId} 트랙 또는 Premium${a.facts.seating === 'first-come' ? ' · 좌석 선착순' : ''}`;
  return '초청 전용 · 확정 일정에 넣지 않음';
}

function why(text: string): HTMLElement {
  return h('p', { class: 'why' }, h('span', { class: 'why-label' }, '추천 영향'), text);
}

function errorSlot(field: FieldId): HTMLElement {
  return h('p', { class: 'field-error', id: `err-${field}`, 'data-error-for': field, hidden: true });
}

export const briefView: View = (ctx) => {
  const slot = getActiveSlot();
  let draft: BriefDraft = getDraft(slot);
  let step = getStep();
  const save = () => saveDraft(draft, slot);
  const set = <K extends keyof BriefDraft>(k: K, v: BriefDraft[K]) => {
    draft = { ...draft, [k]: v };
    save();
  };

  const stepper = h('ol', { class: 'stepper', 'aria-label': '진행 단계' });
  const errorBox = h('div', { class: 'error-summary', role: 'alert', tabindex: '-1', hidden: true });
  const stepHost = h('div', { class: 'step-host' });
  const live = h('p', { class: 'sr-only', 'aria-live': 'polite' });

  /* ---------- 공통 컨트롤 ---------- */

  const radioGroup = (
    field: FieldId | string,
    legend: string,
    options: [string, string][],
    current: string,
    onChange: (v: string) => void,
    whyText?: string,
    hint?: string,
  ): HTMLElement =>
    h(
      'fieldset',
      { class: 'field choice', id: `f-${field}`, 'aria-describedby': `err-${field}` },
      h('legend', null, legend),
      hint ? h('p', { class: 'hint' }, hint) : null,
      h(
        'div',
        { class: 'choice-row' },
        options.map(([v, t]) =>
          h(
            'label',
            { class: 'choice-opt' },
            h('input', { type: 'radio', name: `r-${field}`, value: v, checked: current === v, onchange: () => onChange(v) }),
            h('span', null, t),
          ),
        ),
      ),
      whyText ? why(whyText) : null,
      errorSlot(field as FieldId),
    );

  const textField = (
    field: FieldId,
    labelText: string,
    value: string,
    onInput: (v: string) => void,
    extra: Record<string, unknown> = {},
    hint?: string,
    whyText?: string,
  ): HTMLElement => {
    const id = `f-${field}`;
    const described = [hint ? `hint-${field}` : null, `err-${field}`].filter(Boolean).join(' ');
    return h(
      'div',
      { class: 'field' },
      h('label', { for: id }, labelText),
      hint ? h('p', { class: 'hint', id: `hint-${field}` }, hint) : null,
      h('input', { id, value, 'aria-describedby': described, oninput: (e: Event) => onInput((e.target as HTMLInputElement).value), ...extra }),
      whyText ? why(whyText) : null,
      errorSlot(field),
    );
  };

  /* ---------- 목표 지정 ---------- */

  const getPriority = (kind: TargetKind, refId: string): '' | Priority =>
    draft.targets.find((t) => t.kind === kind && t.refId === refId)?.priority ?? '';
  const setPriority = (kind: TargetKind, refId: string, p: '' | Priority) => {
    const rest = draft.targets.filter((t) => !(t.kind === kind && t.refId === refId));
    set('targets', p ? [...rest, { kind, refId, priority: p }] : rest);
  };

  const priorityControl = (kind: TargetKind, refId: string, labelText: string): HTMLElement => {
    const name = `p-${kind}-${refId}`;
    const cur = getPriority(kind, refId);
    return h(
      'fieldset',
      { class: 'seg' },
      h('legend', { class: 'sr-only' }, `${labelText} 우선순위`),
      (
        [
          ['', '안 함'],
          ['nice', '관심'],
          ['must', '필수'],
        ] as const
      ).map(([v, t]) =>
        h(
          'label',
          { class: 'seg-opt' },
          h('input', { type: 'radio', name, value: v, checked: cur === v, onchange: () => setPriority(kind, refId, v) }),
          h('span', null, t),
        ),
      ),
    );
  };

  const pickRow = (kind: TargetKind, refId: string, title: string, meta: Child[]): HTMLElement =>
    h(
      'div',
      { class: 'pick-row' },
      h('div', { class: 'pick-main' }, h('p', { class: 'pick-title' }, title), h('p', { class: 'pick-meta' }, ...meta)),
      priorityControl(kind, refId, title),
    );

  /* ---------- 단계별 화면 ---------- */

  const step1 = (): Child[] => {
    const otherInput = textField('interestOther', '기타 관심 분야', draft.interestOther, (v) => set('interestOther', v), { maxlength: 40, autocomplete: 'off' });
    otherInput.hidden = !draft.interestOtherOn;
    const industryOther = textField('industryOther', '기타 업종', draft.industryOther, (v) => set('industryOther', v), { maxlength: 40, autocomplete: 'off' });
    industryOther.hidden = draft.industry !== 'other';
    return [
      h('h3', { class: 'sub-head' }, '부스 발견 기준'),
      radioGroup(
        'productCategory',
        '우리 제품 또는 기술',
        (Object.keys(PRODUCT_LABELS) as ProductCategoryId[]).map((k) => [k, PRODUCT_LABELS[k]]),
        draft.productCategory,
        (v) => set('productCategory', v as ProductCategoryId),
        '전시 제품·기술이 이 분류와 연결된다고 확인된 부스만 후보가 됩니다.',
      ),
      textField(
        'productName',
        '제품명 또는 한 줄 설명 (선택)',
        draft.productName,
        (v) => set('productName', v),
        { maxlength: 80, autocomplete: 'off' },
        '예: 차량용 센서 모듈. 실제 고객 정보·기밀은 넣지 마세요.',
        '화면과 메모에만 표시하고 추천 판단에는 쓰지 않습니다.',
      ),
      radioGroup(
        'counterpart',
        '만나고 싶은 상대 유형',
        (Object.keys(COUNTERPART_LABELS) as CounterpartId[]).map((k) => [k, COUNTERPART_LABELS[k]]),
        draft.counterpart,
        (v) => set('counterpart', v as CounterpartId),
        '이 역할을 공식 자료로 확인한 전시사만 후보가 됩니다. 같은 업종이거나 이름이 같다는 이유로는 넣지 않습니다.',
      ),
      radioGroup(
        'nextStep',
        '현장에서 얻고 싶은 다음 단계',
        (Object.keys(NEXT_STEP_LABELS) as NextStepId[]).map((k) => [k, NEXT_STEP_LABELS[k]]),
        draft.nextStep,
        (v) => set('nextStep', v as NextStepId),
        '조건을 통과한 후보의 순서와 현장에서 물을 질문을 정합니다.',
      ),
      textField(
        'interestCompanies',
        '관심 기업명 (선택, 여러 곳은 쉼표로 구분)',
        draft.interestCompaniesText,
        (v) => set('interestCompaniesText', v),
        { maxlength: 300, autocomplete: 'off' },
        '비워 두어도 부스를 추천합니다.',
        '이름이 일치해도 상대 유형 근거를 대신하지 않습니다. 표본에 없으면 ‘확인 필요’로 남깁니다.',
      ),
      h('h3', { class: 'sub-head' }, '세션 추천 기준'),
      textField(
        'companyName',
        '우리 회사명 또는 별칭 (선택)',
        draft.companyName,
        (v) => set('companyName', v),
        { maxlength: 60, autocomplete: 'organization' },
        '실명이 아니어도 됩니다. 전화·이메일·내부 자료는 받지 않습니다.',
        '결과 제목과 메모에만 표시합니다.',
      ),
      h(
        'div',
        { class: 'field' },
        h('label', { for: 'f-industry' }, '업종 (선택)'),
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
        why('추천 계산에는 쓰지 않고 메모 머리말에만 넣습니다.'),
      ),
      industryOther,
      h(
        'fieldset',
        { class: 'field choice', id: 'f-interests' },
        h('legend', null, '관심 기술 (여러 개 선택)'),
        h(
          'div',
          { class: 'choice-row wrap-row' },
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
              h('span', null, TOPIC_LABELS[t]),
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
            h('span', null, '기타(지원 영역 밖)'),
          ),
        ),
        why('고른 주제와 겹치는 부스·세션을 자동 후보에 넣습니다. ‘기타’는 표본에 근거가 없으면 ‘확인 필요’로 남깁니다.'),
      ),
      otherInput,
      radioGroup(
        'role',
        '방문자 역할',
        (Object.keys(ROLE_LABELS) as (keyof typeof ROLE_LABELS)[]).map((k) => [k, ROLE_LABELS[k]]),
        draft.role,
        (v) => set('role', v as BriefDraft['role']),
        '같은 활동이라도 역할에 따라 추천 이유와 현장 질문이 달라집니다.',
      ),
      radioGroup(
        'outcome',
        '최우선 성과',
        (Object.keys(OUTCOME_LABELS) as (keyof typeof OUTCOME_LABELS)[]).map((k) => [k, OUTCOME_LABELS[k]]),
        draft.outcome,
        (v) => set('outcome', v as BriefDraft['outcome']),
        '파트너 발굴은 담당자 접점(부스)을, 시장 조사는 세션을 더 앞에 둡니다.',
      ),
    ];
  };

  const step2 = (): Child[] => {
    const sessions = ds.activities.filter((a) => a.type !== 'booth');
    const byDate = (d: string) => sessions.filter((a) => a.facts.timing.kind === 'fixed' && a.facts.timing.date === d);

    const nameInput = h('input', { id: 'f-unlisted', maxlength: 60, autocomplete: 'off', 'aria-describedby': 'hint-unlisted err-unlisted' });
    const kindSel = h(
      'select',
      { id: 'f-unlisted-kind', 'aria-label': '목록 밖 회사 목적' },
      h('option', { value: 'session' }, '들을 발표'),
      h('option', { value: 'meeting' }, '담당자 미팅 희망'),
    );
    const prioSel = h('select', { id: 'f-unlisted-prio', 'aria-label': '목록 밖 회사 우선순위' }, h('option', { value: 'nice' }, '관심'), h('option', { value: 'must' }, '필수'));
    const list = h('ul', { class: 'unlisted-list' });
    const renderList = () => {
      list.replaceChildren(
        ...draft.unlisted.map((u, i) =>
          h(
            'li',
            null,
            h('span', null, `${u.name} · ${u.kind === 'booth' ? '부스' : u.kind === 'session' ? '발표' : '미팅 희망'} · ${u.priority === 'must' ? '필수' : '관심'} · 확인 필요`),
            h(
              'button',
              {
                type: 'button',
                class: 'btn btn-text',
                'aria-label': `${u.name} 삭제`,
                onclick: () => {
                  set('unlisted', draft.unlisted.filter((_, j) => j !== i));
                  renderList();
                  nameInput.focus();
                },
              },
              '삭제',
            ),
          ),
        ),
      );
    };
    renderList();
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
      set('unlisted', [
        ...draft.unlisted,
        { name: name.slice(0, 60), kind: kindSel.value as TargetKind, priority: prioSel.value as Priority },
      ]);
      nameInput.value = '';
      renderList();
      live.textContent = `${name}을(를) 확인 필요 목록에 추가했습니다.`;
      nameInput.focus();
    };

    return [
      h('p', { class: 'step-note' }, '반드시 들을 발표와 미팅 희망만 고릅니다. 부스는 다음 화면(부스 발견)에서 공식 근거가 있는 후보 중에 담습니다. 정한 것이 없으면 비워 두고 넘어가도 됩니다.'),
      why('‘필수’는 반드시 넣고 못 넣으면 이유와 완화 조건을 보여줍니다. ‘관심’은 시간·비용이 맞을 때만 넣습니다.'),
      h(
        'section',
        { class: 'pick-group', 'aria-labelledby': 'g-session' },
        h('h3', { id: 'g-session' }, '들을 발표'),
        h('p', { class: 'hint' }, '시각은 현지 PST 공식 일정입니다. 선택한 방문일과 다른 날 발표를 필수로 고르면 결과에서 충돌로 알려줍니다.'),
        (['2027-01-06', '2027-01-07'] as const).map((d) =>
          h(
            'div',
            { class: 'pick-day' },
            h('h4', null, DATE_LABELS[d]),
            byDate(d).map((a) => {
              const t = a.facts.timing as { start: string; end: string };
              return pickRow('session', a.id, a.facts.title, [
                h('span', { class: 'num' }, `${t.start}–${t.end}`),
                ` · ${venueText(a)} · ${accessText(a)}`,
                a.facts.companyNote ? ` · ${a.facts.companyNote}` : '',
              ]);
            }),
          ),
        ),
      ),
      h(
        'section',
        { class: 'pick-group', 'aria-labelledby': 'g-meeting' },
        h('h3', { id: 'g-meeting' }, '담당자와 미팅 희망'),
        h('p', { class: 'hint' }, '미팅은 캘린더 약속이 아닙니다. 일정에 넣지 않고, 공식 경로로 요청할 준비 메모를 만듭니다.'),
        ds.companies.map((c) => pickRow('meeting', c.id, c.name, [c.meetingFact])),
      ),
      h(
        'section',
        { class: 'pick-group', 'aria-labelledby': 'g-unlisted' },
        h('h3', { id: 'g-unlisted' }, '목록에 없는 발표·미팅 상대'),
        h('p', { class: 'hint', id: 'hint-unlisted' }, '검증 표본에 없는 회사는 결과에 ‘확인 필요’로 남깁니다. CES에 참가하지 않는다는 뜻이 아닙니다.'),
        h(
          'div',
          { class: 'unlisted-form' },
          h('div', { class: 'field grow' }, h('label', { for: 'f-unlisted' }, '회사 이름'), nameInput),
          h('div', { class: 'field' }, h('label', { for: 'f-unlisted-kind' }, '목적'), kindSel),
          h('div', { class: 'field' }, h('label', { for: 'f-unlisted-prio' }, '우선순위'), prioSel),
          h('button', { type: 'button', class: 'btn btn-secondary', onclick: addUnlisted }, '확인 필요에 추가'),
        ),
        errorSlot('unlisted'),
        list,
      ),
    ];
  };

  const step3 = (): Child[] => {
    const budgetInput = h('input', {
      id: 'f-budget',
      inputmode: 'decimal',
      autocomplete: 'off',
      value: draft.budgetText,
      disabled: draft.budgetUndecided,
      'aria-describedby': 'hint-budget err-budget',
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
        (v) => set('date', v as BriefDraft['date']),
        '세션은 날짜마다 다릅니다. 다른 날의 필수 발표는 충돌로 표시합니다.',
      ),
      h(
        'fieldset',
        { class: 'field' },
        h('legend', null, '현지 가용 시간 (PST)'),
        h(
          'div',
          { class: 'inline-fields' },
          h(
            'div',
            { class: 'field' },
            h('label', { for: 'f-availStart' }, '시작'),
            h('input', {
              id: 'f-availStart',
              type: 'time',
              step: 300,
              value: draft.availStart,
              'aria-describedby': 'err-availStart',
              oninput: (e: Event) => set('availStart', (e.target as HTMLInputElement).value),
            }),
            errorSlot('availStart'),
          ),
          h(
            'div',
            { class: 'field' },
            h('label', { for: 'f-availEnd' }, '종료'),
            h('input', {
              id: 'f-availEnd',
              type: 'time',
              step: 300,
              value: draft.availEnd,
              'aria-describedby': 'err-availEnd',
              oninput: (e: Event) => set('availEnd', (e.target as HTMLInputElement).value),
            }),
            errorSlot('availEnd'),
          ),
        ),
        why(
          `이 시간 밖의 세션은 빼고, 부스는 ${PLAN_CONFIG.boothWindow.start}–${PLAN_CONFIG.boothWindow.end} 안에서 ${PLAN_CONFIG.boothVisitMin}분씩 제안합니다(공식 운영시간 아님).`,
        ),
      ),
      textField(
        'registrationDate',
        '등록 예정일',
        draft.registrationDate,
        (v) => set('registrationDate', v),
        { type: 'date', min: DATA_VERIFIED_AT, max: '2027-01-07' },
        `시연 기본값은 ${DEFAULT_REGISTRATION_DATE}입니다. 데이터 기준일(${DATA_VERIFIED_AT})과는 별개로, 패스 가격 구간을 정하는 데만 씁니다.`,
        '2026-11-30까지와 2026-12-01부터 패스 정가가 다릅니다. 보유 패스가 있으면 기본 패스 가격 계산에 쓰지 않습니다.',
      ),
      h(
        'div',
        { class: 'field' },
        h('label', { for: 'f-budget' }, '1인 입장 예산 (USD)'),
        h('p', { class: 'hint', id: 'hint-budget' }, '패스 입장비만 비교합니다. 항공·숙박은 넣지 마세요.'),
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
            h('span', null, '미정'),
          ),
        ),
        why('확인되지 않은 트랙 추가금이 있으면 예산 안이라고 단정하지 않습니다.'),
        errorSlot('budget'),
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
        '이미 산 패스는 다시 청구하지 않고, 지금부터의 추가 지출만 계산합니다.',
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
        '초청을 확보하고 전용 경로로 등록한다고 가정할 때만 조건부 할인을 반영합니다. 검토 중이면 반영하지 않습니다.',
      ),
      h(
        'details',
        { class: 'field local-costs', open: draft.transportText !== '' || draft.mealsText !== '' },
        h('summary', null, '현지 교통비·식비 직접 추산 (선택)'),
        h('p', { class: 'hint' }, '입력한 값만 더합니다. 비워 두면 $0이 아니라 ‘미산정’으로 표시합니다.'),
        h(
          'div',
          { class: 'inline-fields' },
          textField('transport', '현지 교통비 (USD, 1인)', draft.transportText, (v) => set('transportText', v), { inputmode: 'decimal', autocomplete: 'off' }),
          textField('meals', '식비 (USD, 1인)', draft.mealsText, (v) => set('mealsText', v), { inputmode: 'decimal', autocomplete: 'off' }),
        ),
      ),
    ];
  };

  /* ---------- 오류 표시 ---------- */

  const clearErrors = () => {
    errorBox.hidden = true;
    errorBox.replaceChildren();
    stepHost.querySelectorAll<HTMLElement>('[data-error-for]').forEach((e) => {
      e.hidden = true;
      e.textContent = '';
    });
    stepHost.querySelectorAll('[aria-invalid]').forEach((e) => e.removeAttribute('aria-invalid'));
  };

  const showErrors = (errs: FieldError[]) => {
    clearErrors();
    const seen = new Set<string>();
    for (const e of errs) {
      if (seen.has(e.field)) continue;
      seen.add(e.field);
      const slotEl = stepHost.querySelector<HTMLElement>(`[data-error-for="${e.field}"]`);
      if (slotEl) {
        slotEl.textContent = e.message;
        slotEl.hidden = false;
      }
      const target = document.getElementById(`f-${e.field}`);
      target?.setAttribute('aria-invalid', 'true');
    }
    errorBox.replaceChildren(
      h('p', { class: 'error-title' }, `확인할 항목 ${seen.size}개`),
      h(
        'ul',
        null,
        errs
          .filter((e, i) => errs.findIndex((x) => x.field === e.field) === i)
          .map((e) =>
            h(
              'li',
              null,
              h(
                'a',
                {
                  href: `#f-${e.field}`,
                  onclick: (ev: Event) => {
                    ev.preventDefault();
                    const t = document.getElementById(`f-${e.field}`);
                    const focusable = t?.matches('input,select,textarea') ? t : t?.querySelector<HTMLElement>('input,select,textarea');
                    (focusable ?? t)?.focus();
                  },
                },
                e.message,
              ),
            ),
          ),
      ),
    );
    errorBox.hidden = false;
    errorBox.focus();
  };

  /* ---------- 단계 렌더링 ---------- */

  const goTo = (n: 1 | 2 | 3, focus = true) => {
    step = n;
    setStep(n);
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
    renderStepper();
    const body = step === 1 ? step1() : step === 2 ? step2() : step3();
    const heading = h('h2', { class: 'step-title', tabindex: '-1' }, `${step}. ${STEP_TITLES[step - 1]}`);
    const nav = h(
      'div',
      { class: 'form-nav' },
      step > 1 ? h('button', { type: 'button', class: 'btn btn-secondary', onclick: () => goTo((step - 1) as 1 | 2) }, '이전 단계') : null,
      step < 3
        ? h(
            'button',
            {
              type: 'button',
              class: 'btn btn-primary',
              onclick: () => {
                const errs = validateStep(draft, step);
                if (errs.length) showErrors(errs);
                else goTo((step + 1) as 2 | 3);
              },
            },
            '다음 단계',
          )
        : h('button', { type: 'submit', class: 'btn btn-primary' }, '부스 후보 보기'),
    );
    stepHost.replaceChildren(heading, h('div', { class: 'step-body' }, body), nav);
    clearErrors();
    if (focus) heading.focus();
  }

  const onSubmit = (e: Event) => {
    e.preventDefault();
    if (step < 3) return;
    const { errors } = validateAll(draft);
    if (errors.length) {
      const first = Math.min(...errors.map((x) => x.step)) as 1 | 2 | 3;
      if (first !== step) goTo(first, false);
      showErrors(errors.filter((x) => x.step === first));
      return;
    }
    markSubmitted(slot);
    setUi({ optionId: null, stopNumber: null });
    ctx.navigate('/booths');
  };

  /* ---------- 입력 지우기 ---------- */

  const confirmRow = h('div', { class: 'confirm-row', hidden: true, role: 'group', 'aria-label': '입력 지우기 확인' });
  const clearBtn = h('button', { type: 'button', class: 'btn btn-text', 'aria-expanded': 'false' }, '입력 지우기');
  clearBtn.addEventListener('click', () => {
    confirmRow.hidden = false;
    clearBtn.setAttribute('aria-expanded', 'true');
    (confirmRow.querySelector('button') as HTMLButtonElement | null)?.focus();
  });
  confirmRow.append(
    h('span', null, '이 탭에 저장한 브리프와 예시 수정값을 모두 지웁니다.'),
    h(
      'button',
      {
        type: 'button',
        class: 'btn btn-secondary',
        onclick: () => {
          clearAll();
          flash = '입력을 지웠습니다. 1단계부터 다시 시작합니다.';
          ctx.rerender({ focusMain: true });
        },
      },
      '모두 지우기',
    ),
    h(
      'button',
      {
        type: 'button',
        class: 'btn btn-text',
        onclick: () => {
          confirmRow.hidden = true;
          clearBtn.setAttribute('aria-expanded', 'false');
          clearBtn.focus();
        },
      },
      '취소',
    ),
  );

  const message = flash;
  flash = null;

  const node = h(
    'section',
    { class: 'band-paper page' },
    h(
      'div',
      { class: 'wrap narrow' },
      h('p', { class: 'kicker' }, slot === 'example' ? '회사 브리프 · 예시 프로필 수정 중' : '회사 브리프'),
      h('h1', { class: 'page-title' }, '회사 브리프'),
      h('p', { class: 'lead-sm' }, '세 단계로 목적·제품, 필수 세션, 일정과 예산을 받은 뒤 부스 후보를 보여줍니다. 입력은 이 탭에만 저장되고 서버·URL로 보내지 않습니다.'),
      slot === 'example'
        ? h(
            'div',
            { class: 'notice' },
            h('p', null, '가상 기업 ‘한빛모빌리티’ 예시를 수정하고 있습니다. 바꾼 값으로 바로 다른 추천을 볼 수 있습니다.'),
            h(
              'button',
              {
                type: 'button',
                class: 'btn btn-secondary',
                onclick: () => {
                  setActiveSlot('own');
                  ctx.rerender({ focusMain: true });
                },
              },
              '내 회사 입력으로 전환',
            ),
          )
        : null,
      message ? h('p', { class: 'notice', role: 'status' }, message) : null,
      stepper,
      errorBox,
      h('form', { class: 'brief-form', novalidate: true, onsubmit: onSubmit }, stepHost),
      h('div', { class: 'clear-area' }, clearBtn, confirmRow),
      live,
    ),
  );

  renderStep(false);
  return { title: `회사 브리프 · ${productTitle()}`, node };
};
