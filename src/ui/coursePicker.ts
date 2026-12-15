import { h, nextId } from './dom.js';

export interface CourseChoice {
  id: 'direct' | 'business' | 'industry' | 'overview';
  label: string;
  description: string;
  stops: string[];
  cost: string;
  days: number;
  review: boolean;
}

function courseDetail(choice: CourseChoice, className: string, id?: string) {
  const places = choice.stops.slice(0, 2);
  return h(
    'span',
    { class: className, id },
    choice.description ? h('span', { class: 'course-description' }, choice.description) : null,
    places.length ? h('span', { class: 'course-places' }, places.map((place) => h('span', null, place))) : null,
  );
}

export function coursePicker(
  choices: CourseChoice[],
  active: CourseChoice['id'],
  onChoose: (id: CourseChoice['id']) => void,
): HTMLElement {
  const headingId = nextId('course-picker');
  const current = choices.find((choice) => choice.id === active);

  return h(
    'section',
    { class: 'course-picker', 'aria-labelledby': headingId, hidden: choices.length === 0 },
    h('h2', { id: headingId }, '목적별 방문안'),
    h(
      'div',
      { class: 'course-options', role: 'group', 'aria-labelledby': headingId },
      choices.map((choice) => {
        const id = `${headingId}-${choice.id}`;
        return h(
          'button',
          {
            type: 'button',
            class: 'course-option',
            'data-course': choice.id,
            'aria-pressed': String(choice.id === active),
            'aria-labelledby': `${id}-label`,
            'aria-describedby': `${id}-stats ${id}-detail`,
            onclick: () => onChoose(choice.id),
          },
          h(
            'span',
            { class: 'course-name' },
            h('span', { class: 'course-marker', 'aria-hidden': true }),
            h('strong', { id: `${id}-label` }, choice.label),
          ),
          h(
            'span',
            { class: 'course-stats', id: `${id}-stats` },
            h('span', { class: 'course-count' }, `${choice.days}일 · 방문 ${choice.stops.length}건`),
            h('span', { class: 'course-cost' }, h('span', null, '입장비 '), h('strong', null, choice.cost)),
            choice.review ? h('span', { class: 'course-review' }, '검토 필요') : null,
          ),
          courseDetail(choice, 'course-detail', `${id}-detail`),
        );
      }),
    ),
    current ? courseDetail(current, 'course-mobile-detail') : null,
  );
}
