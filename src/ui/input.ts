import { h, type Child } from './dom.js';
export type Labels = Record<string, string>;
export function button(text: string, fn: () => void, primary = false) {
  return h(
    'button',
    { type: 'button', class: primary ? 'btn btn-primary' : 'text-action', onclick: fn },
    text,
  );
}
export function textInput(
  id: string,
  label: string,
  value: string,
  update: (v: string) => void,
  attrs: Record<string, unknown> = {},
) {
  const field = h('input', {
    id,
    value,
    maxLength: 80,
    autocomplete: 'off',
    required: true,
    ...attrs,
    oninput: () => update(field.value),
  });
  return h('label', { class: 'ux-field' }, label, field);
}
export const labels = (values: string[]) => Object.fromEntries(values.map((v) => [v, v]));
export function choice(
  id: string,
  label: string,
  items: Labels,
  current: string,
  change: (v: string) => void,
  placeholder = '선택',
  required = true,
) {
  const select = h(
    'select',
    { id, required, onchange: () => change(select.value) },
    h('option', { value: '' }, placeholder),
    Object.entries(items).map(([v, s]) => h('option', { value: v, selected: v === current }, s)),
  );
  return h('label', { class: 'ux-field' }, label, select);
}
export function picks(
  name: string,
  items: Labels,
  selected: string[],
  change: (v: string[]) => void,
  single = false,
) {
  return h(
    'div',
    { class: 'ux-picks' + (Object.keys(items).length > 4 ? ' pick-list' : ''), 'data-field': name },
    Object.entries(items).map(([id, label]) => {
      const input = h('input', {
        type: single ? 'radio' : 'checkbox',
        name,
        value: id,
        checked: selected.includes(id),
        onchange: () =>
          change(single ? [id] : input.checked ? [...selected, id] : selected.filter((x) => x !== id)),
      });
      const date = name === 'days' ? label.match(/^(\d+\/\d+)\((.)\)$/) : null;
      return h(
        'label',
        null,
        input,
        date ? [h('b', null, date[1]), h('span', null, date[2] + '요일')] : label,
      );
    }),
  );
}
export function group(label: string, ...children: Child[]) {
  return h('fieldset', { class: 'ux-group' }, h('legend', null, label), children);
}
export function restoreFocus(action: () => void) {
  const el = document.activeElement as HTMLInputElement | null;
  action();
  if (!el) return;
  if (el.id) document.getElementById(el.id)?.focus({ preventScroll: true });
  else if (el.name)
    Array.from(document.getElementsByName(el.name))
      .find((e) => (e as HTMLInputElement).value === el.value)
      ?.focus({ preventScroll: true });
}
export function note(text: string) {
  return h('p', { class: 'ux-hint' }, text);
}
