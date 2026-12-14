import { BRAND } from '../config.js';
import { appHref } from '../base.js';
import type { View } from '../router.js';
import { h } from './dom.js';

export interface EventIntroduction {
  name: string;
  dates: string;
  place: string;
  organizer: string;
  overview: string;
  visitNote: string;
  links: { label: string; href: string }[];
  photo: {
    file: string;
    alt: string;
    caption: string;
    credit: string;
    source: string;
    license: string;
    licenseUrl: string;
  };
  example: { label: string; path: string };
}

export function eventLanding(event: EventIntroduction): View {
  return () => {
    const photo = event.photo;
    const year = event.name.match(/ \d{4}$/)?.[0] ?? '';
    const heading = event.name + ' 방문 계획';
    return {
      title: heading + ' | ' + BRAND.operatorName,
      node: h(
        'div',
        { class: 'event-landing' },
        h(
          'section',
          { class: 'event-intro', 'aria-labelledby': 'edition-name' },
          h(
            'div',
            { class: 'wrap' },
            h(
              'div',
              { class: 'event-layout' },
              h(
                'div',
                { class: 'event-copy' },
                h(
                  'h1',
                  { id: 'edition-name' },
                  year ? event.name.slice(0, -year.length) : event.name,
                  year ? h('span', null, year) : null,
                ),
                h(
                  'p',
                  { class: 'event-dateline' },
                  h('span', null, event.dates),
                  h('span', null, event.place),
                ),
                h('p', { class: 'event-overview' }, event.overview),
                h('p', { class: 'event-notes' }, event.visitNote),
                h('p', { class: 'event-organizer' }, '주최 · ', event.organizer),
              ),
              h(
                'figure',
                { class: 'event-figure' },
                h('img', {
                  src: appHref('/assets/images/' + photo.file),
                  alt: photo.alt,
                  width: 1440,
                  height: 960,
                  fetchpriority: 'high',
                }),
                h('figcaption', null, photo.caption),
              ),
            ),
          ),
        ),
        h(
          'section',
          { class: 'event-apply', 'aria-labelledby': 'apply-title' },
          h(
            'div',
            { class: 'wrap event-apply-inner' },
            h(
              'div',
              null,
              h('h2', { id: 'apply-title' }, '맞춤 방문 계획'),
              h('p', null, '기업과 발표를 추천받고 패스별 비용과 일정을 비교할 수 있습니다.'),
            ),
            h(
              'div',
              { class: 'event-actions' },
              h(
                'a',
                {
                  class: 'btn btn-primary',
                  href: appHref('/apply'),
                  'aria-label': '방문 계획 신청',
                  'data-link': true,
                },
                '방문 계획 신청',
              ),
              h('a', { href: appHref(event.example.path), 'data-link': true }, event.example.label),
            ),
          ),
        ),
      ),
    };
  };
}
