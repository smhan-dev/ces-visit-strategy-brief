import { h } from './dom.js';
import { DATE_SHORT } from '../data/labels.js';
import type { ComparisonPlan } from './passDifferences.js';

export const phoneWidth = '(max-width: 600px)';

// Reuse the actual step controls, including the availability rules for this application.
export function compactNavigation(nav: HTMLElement) {
  const steps = nav.querySelectorAll('li.step');
  const index = Array.from(steps).findIndex((s) => s.hasAttribute('aria-current'));
  if (index < 0) return;
  const current = steps[index]!.textContent ?? '';
  const toggle = h(
    'button',
    {
      type: 'button',
      class: 'phone-only step-toggle',
      'aria-expanded': 'false',
      'aria-label': current + ' · ' + (index + 1) + '/' + steps.length + ' · 단계 메뉴',
      onclick: () => open(toggle.getAttribute('aria-expanded') !== 'true'),
    },
    h('strong', null, current),
    h('span', null, index + 1 + ' / ' + steps.length),
  );
  const open = (yes: boolean) => {
    toggle.setAttribute('aria-expanded', String(yes));
    nav.classList.toggle('expanded', yes);
  };
  nav.classList.add('compact-nav');
  nav.style.setProperty('--progress', String(((index + 1) / steps.length) * 100) + '%');
  nav.prepend(toggle);
  nav.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && nav.classList.contains('expanded')) {
      open(false);
      toggle.focus();
    }
  });
  nav.addEventListener('focusout', (e) => {
    if (e.relatedTarget instanceof Node && !nav.contains(e.relatedTarget)) open(false);
  });
  return () => open(false);
}

export function switcher(
  label: string,
  choices: Record<string, string>,
  value: string,
  change: (key: string) => void,
) {
  const list = h('div', { class: 'phone-only phone-switch', role: 'group', 'aria-label': label });
  for (const [key, name] of Object.entries(choices)) {
    list.append(
      h(
        'button',
        {
          type: 'button',
          'aria-pressed': String(value === key),
          'data-mode': key,
          onclick: () => {
            for (const b of list.querySelectorAll('button'))
              b.setAttribute('aria-pressed', String(b.dataset.mode === key));
            change(key);
          },
        },
        name,
      ),
    );
  }
  return list;
}

export function dayPicker(
  plan: ComparisonPlan,
  body: HTMLElement,
  selected: string,
  save: (day: string) => void,
) {
  const days = plan.days;
  if (days.length <= 1) return '';
  const tabs = switcher(
    '방문 날짜',
    Object.fromEntries(days.map((day) => [day.date, DATE_SHORT[day.date]])),
    selected,
    (day) => {
      for (const section of body.querySelectorAll('.route-day'))
        section.classList.toggle('phone-inactive', section.getAttribute('aria-label') !== day);
      save(day);
    },
  );
  tabs.classList.add('date-picker');
  return tabs;
}

// CSS chooses the visible text, so rotation never requires a new plan or loses form input.
export function concise(wide: string, phone: string) {
  return [h('span', { class: 'wide-copy' }, wide), h('span', { class: 'phone-only phone-copy' }, phone)];
}
