import { sourceLink } from './links.js';
import { serverMode } from '../api/client.js';
import { demo } from './consultation.js';
import { BRAND } from '../config.js';
import { appHref } from '../base.js';
import type { View } from '../router.js';
import { h } from './dom.js';
import { eventContent, type EventIntroduction } from './eventContent.js';

export function eventLanding(event: EventIntroduction): View {
  return () => {
    const available = serverMode || demo();
    const past = event.pastEdition;
    const actions = h('div', { class: 'event-actions' },
      available ? h('a', { class: 'btn btn-primary', href: appHref('/apply'), 'data-link': true, 'aria-label': '방문 계획 신청' }, '방문 계획 신청') : null,
      h('a', { class: available ? undefined : 'btn btn-primary', 'aria-label': event.example.label, href: appHref(event.example.path), 'data-link': true }, event.example.label),
      available ? null : h('span', { class: 'ux-hint' }, '현재 온라인 신청을 받을 수 없습니다.'),
    );
    return {
      title: event.name + ' 방문 계획 | ' + BRAND.operatorName,
      node: eventContent(event, appHref('/assets/images/' + event.photo.file),
        past ? sourceLink(past.label + ' ↗', past.source) : null, actions),
    };
  };
}
