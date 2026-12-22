import { h, type Child } from './dom.js';
export type Labels = Record<string, string>;
export function button(text: string, fn: () => void, primary = false) {
  return h(
    'button',
    { type: 'button', class: primary ? 'btn btn-primary' : 'text-action', onclick: fn },
    text,
  );
}
export function fieldLabel(title: string, ...notes: string[]) {
  return h('span', { class: 'field-caption' },
    h('span', null, title),
    notes.map((text) => h('small', { class: 'field-note' }, text)),
  );
}

export function textInput(
  id: string,
  label: Child,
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
  label: Child,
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
  let current = selected;
  return h(
    'div',
    { class: 'ux-picks' + (Object.keys(items).length > 4 ? ' pick-list' : ''), 'data-field': name },
    Object.entries(items).map(([id, label]) => {
      const input = h('input', {
        type: single ? 'radio' : 'checkbox',
        name,
        value: id,
        checked: selected.includes(id),
        onchange: () => {
          current = single ? [id] : input.checked ? [...current, id] : current.filter((x) => x !== id);
          input.focus({ preventScroll: true });
          change(current);
        },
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
export function group(label: Child, ...children: Child[]) {
  return h('fieldset', { class: 'ux-group' }, h('legend', null, label), children);
}
// A dependent question may change height above the control that was just used.
export function restoreFocus(action: () => void) {
  const previous = document.activeElement;
  if (!(previous instanceof HTMLElement) || previous === document.body) {
    action();
    return;
  }
  const top = previous.getBoundingClientRect().top;
  const results = previous.closest('.ux-results, .edit-companies');
  const offset = results?.scrollTop;
  action();
  if (previous.isConnected) return;
  const next = previous.id
    ? document.getElementById(previous.id)
    : previous instanceof HTMLInputElement && previous.name
      ? Array.from(document.getElementsByName(previous.name)).find(
          (node) => node instanceof HTMLInputElement && node.value === previous.value,
        )
      : null;
  if (!next || !next.getClientRects().length) return;
  const list = next.closest('.ux-results, .edit-companies');
  if (list && offset !== undefined) list.scrollTop = offset;
  next.focus({ preventScroll: true });
  const delta = next.getBoundingClientRect().top - top;
  if (Math.abs(delta) >= 1) window.scrollBy({ top: delta, behavior: 'instant' });
}
export function note(text: string) {
  return h('p', { class: 'ux-hint' }, text);
}
