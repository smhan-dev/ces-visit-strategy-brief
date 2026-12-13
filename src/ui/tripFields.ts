import { EVENT } from '../config.js';
import { DATE_LABELS, PRODUCT_LABELS, COUNTERPART_LABELS, NEXT_STEP_LABELS } from '../data/labels.js';
import type { VisitObjective } from '../engine/types.js';
import type { BriefDraft } from '../engine/validate.js';
import { h } from './dom.js';

export function visitWindows(d: BriefDraft) {
  return [{ date: d.date, availStart: d.availStart, availEnd: d.availEnd }, ...(d.visitDays ?? []).slice(1)];
}

export function extraDates(get: () => BriefDraft, change: (days: BriefDraft['visitDays']) => void) {
  const rows = visitWindows(get());
  const box = h('div', { class: 'extra-dates' });
  function save() {
    change(rows.length > 1 ? rows.map((r) => ({ ...r })) : undefined);
  }
  function render() {
    const d = get();
    rows[0] = visitWindows(d)[0]!;
    const available = EVENT.supportedDates.filter((day) => !rows.some((r) => r.date === day));
    box.replaceChildren(
      ...rows.slice(1).map((r, i) =>
        h(
          'fieldset',
          { class: 'field' },
          h('legend', null, `추가 방문일 ${i + 1}`),
          h(
            'div',
            { class: 'inline-fields' },
            h(
              'label',
              null,
              '방문일',
              h(
                'select',
                {
                  onchange: (e: Event) => {
                    r.date = (e.target as HTMLSelectElement).value as typeof r.date;
                    save();
                    render();
                  },
                },
                EVENT.supportedDates.map((day) =>
                  h(
                    'option',
                    {
                      value: day,
                      selected: day === r.date,
                      disabled: rows.some((other) => other !== r && other.date === day),
                    },
                    DATE_LABELS[day],
                  ),
                ),
              ),
            ),
            ...(['availStart', 'availEnd'] as const).map((k, j) =>
              h(
                'label',
                null,
                j ? '종료' : '시작',
                h('input', {
                  type: 'time',
                  value: r[k],
                  oninput: (e: Event) => {
                    r[k] = (e.target as HTMLInputElement).value;
                    save();
                  },
                }),
              ),
            ),
            h(
              'button',
              {
                type: 'button',
                class: 'btn btn-text',
                onclick: () => {
                  rows.splice(i + 1, 1);
                  save();
                  render();
                },
              },
              '날짜 삭제',
            ),
          ),
        ),
      ),
      h(
        'button',
        {
          type: 'button',
          class: 'btn btn-secondary',
          disabled: !available.length,
          onclick: () => {
            const d = get();
            rows[0] = visitWindows(d)[0]!;
            const free = EVENT.supportedDates.filter((day) => !rows.some((r) => r.date === day));
            const next = free.find((day) => day > rows.at(-1)!.date) ?? free[0];
            if (!next) return;
            rows.push({ date: next, availStart: d.availStart, availEnd: d.availEnd });
            save();
            render();
          },
        },
        '방문일 추가',
      ),
    );
  }
  render();
  return box;
}

export function objectiveFields(
  get: () => BriefDraft,
  change: (patch: Partial<BriefDraft>, redraw?: boolean) => void,
) {
  const box = h('div', { class: 'objective-fields' });
  function render() {
    const d = get(),
      goals = [...(d.additionalObjectives ?? [])];
    const save = () => change({ additionalObjectives: goals.map((g) => ({ ...g })) });
    const field = (label: string, el: HTMLElement) => h('label', { class: 'field' }, label, el);
    const controls = goals.map((g, i) => {
      function select<K extends 'productCategory' | 'counterpart' | 'nextStep'>(
        k: K,
        label: string,
        options: Record<VisitObjective[K], string>,
      ) {
        return field(
          label,
          h(
            'select',
            {
              'aria-label': label,
              onchange: (e: Event) => {
                g[k] = (e.target as HTMLSelectElement).value as VisitObjective[K];
                save();
              },
            },
            Object.entries(options).map(([v, t]) =>
              h('option', { value: v, selected: v === g[k] }, String(t)),
            ),
          ),
        );
      }
      const input = (k: 'salesMarket' | 'productName' | 'note', label: string, max: number) =>
        field(
          label,
          h('input', {
            value: g[k],
            maxlength: max,
            oninput: (e: Event) => {
              g[k] = (e.target as HTMLInputElement).value;
              save();
            },
          }),
        );
      return h(
        'fieldset',
        { class: 'field secondary-objective' },
        h('legend', null, i + 2 + '순위 출장 목적'),
        select('productCategory', '제품·기술', PRODUCT_LABELS),
        input('productName', '제품명 또는 설명', 80),
        select('counterpart', '만나고 싶은 상대', COUNTERPART_LABELS),
        input('salesMarket', '희망 시장 (여러 곳은 쉼표로 구분)', 160),
        select('nextStep', '방문 목표', NEXT_STEP_LABELS),
        input('note', '기타 목적·BNP 확인 요청', 400),
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn-text',
            onclick: () => {
              if (i > 0) {
                [goals[i - 1], goals[i]] = [goals[i]!, goals[i - 1]!];
                save();
                render();
                return;
              }
              const current = get();
              if (!current.productCategory || !current.counterpart || !current.nextStep) return;
              goals[0] = {
                productCategory: current.productCategory,
                productName: current.productName,
                counterpart: current.counterpart,
                salesMarket: current.salesMarket,
                nextStep: current.nextStep,
                note: current.primaryNote ?? '',
              };
              change(
                {
                  productCategory: g.productCategory,
                  productName: g.productName,
                  counterpart: g.counterpart,
                  salesMarket: g.salesMarket,
                  nextStep: g.nextStep,
                  primaryNote: g.note,
                  additionalObjectives: goals,
                },
                true,
              );
            },
          },
          '우선순위 올리기',
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn-text',
            onclick: () => {
              goals.splice(i, 1);
              save();
              render();
            },
          },
          '목적 삭제',
        ),
      );
    });
    box.replaceChildren(
      ...controls,
      h(
        'button',
        {
          type: 'button',
          class: 'btn btn-secondary',
          onclick: () => {
            const current = get();
            goals.push({
              productCategory: current.productCategory || 'other',
              productName: current.productName,
              counterpart: 'product-provider',
              salesMarket: '',
              nextStep: 'demo',
              note: '',
            });
            save();
            render();
          },
        },
        '다른 제품·출장 목적 추가',
      ),
    );
  }
  render();
  return box;
}

export function contextField(
  get: () => BriefDraft,
  change: (patch: Partial<BriefDraft>, redraw?: boolean) => void,
) {
  const d = get();
  const suggestions = h('div', { class: 'context-suggestions' });
  function refresh(value: string) {
    const terms: [RegExp, string, Partial<BriefDraft>][] = [
      [/차량용?\s*센서/, '제품 · 차량용 센서', { productCategory: 'vehicle-sensor' }],
      [/검증\s*파트너/, '상대 · 기술 검증 파트너', { counterpart: 'validation-partner' }],
      [/유통사/, '상대 · 해외 유통사', { counterpart: 'distributor' }],
      [/샘플\s*공급/, '방문 목표 · 샘플 공급', { nextStep: 'sample-supply' }],
    ];
    const buttons = terms
      .filter(
        ([re, , patch]) =>
          re.test(value) && !Object.entries(patch).every(([k, v]) => get()[k as keyof BriefDraft] === v),
      )
      .map(([, label, patch]) =>
        h(
          'button',
          { type: 'button', class: 'btn btn-text', onclick: () => change(patch, true) },
          label + ' 적용',
        ),
      );
    suggestions.replaceChildren(
      ...(buttons.length
        ? [h('p', { class: 'small' }, '1순위 목적에 반영할 조건을 선택할 수 있습니다.'), ...buttons]
        : []),
    );
  }
  refresh(d.companyContext ?? '');
  return h(
    'div',
    { class: 'field company-context' },
    h('label', { for: 'company-context' }, '회사 특성·기타 목적'),
    h(
      'textarea',
      {
        id: 'company-context',
        maxlength: 400,
        rows: 2,
        oninput: (e: Event) => {
          const value = (e.target as HTMLTextAreaElement).value;
          change({ companyContext: value });
          refresh(value);
        },
      },
      d.companyContext ?? '',
    ),
    suggestions,
    h('details', {class:'optional', open:!!d.primaryNote},
      h('summary', null, '1순위 방문 목적 보충 설명 (선택)'), fieldNote()),
  );
  function fieldNote() {
    return h(
      'label',
      null,
      h('input', {
        'aria-label':'1순위 방문 목적 보충 설명 (선택)',
        maxlength: 400,
        value: d.primaryNote ?? '',
        oninput: (e: Event) => change({ primaryNote: (e.target as HTMLInputElement).value }),
      }),
    );
  }
}
