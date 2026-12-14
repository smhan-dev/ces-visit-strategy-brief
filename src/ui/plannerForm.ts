import { h, nextId, type Child } from './dom.js';

// Both the example editor and an approved application use the same page hierarchy.
export function plannerHeading(heading: HTMLElement, context: string, summary: Child, action?: Child) {
  return h(
    'header',
    { class: 'planner-heading' },
    h(
      'div',
      { class: 'wrap' },
      h('div', { class: 'planner-title' }, h('p', null, context), heading),
      h('div', { class: 'planner-context' }, summary, action),
    ),
  );
}

export function questionRow(title: string, hint: string, ...content: Child[]) {
  const id = nextId('question-');
  return h(
    'section',
    { class: 'question-row', 'aria-labelledby': id },
    h('div', { class: 'question-intro' }, h('h2', { id }, title), hint ? h('p', null, hint) : null),
    h('div', { class: 'question-fields' }, content),
  );
}
