import { sourceLink } from './links.js';
import { serverMode } from '../api/client.js';
import { demo } from './consultation.js';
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
  compact?: { venues: string; preview: string };
  pastEdition?: { label: string; exhibitors: string; attendees: number; source: string };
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

export function eventLanding(event: EventIntroduction, widgetPhoto?: string): View {
  return () => {
    const available = !!widgetPhoto || serverMode || demo();
    const photo = event.photo;
    const past = event.pastEdition;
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
                past
                  ? h(
                      'div',
                      { class: 'event-scale' },
                      sourceLink(past.label + ' ↗', past.source),
                      h('span', null, '전시사 ', h('b', null, past.exhibitors)),
                      h('span', null, '참가자 ', h('b', null, past.attendees.toLocaleString('ko-KR') + '명')),
                    )
                  : null,
                event.compact
                  ? h(
                      'details',
                      { class: 'phone-only event-more' },
                      h('summary', null, '행사 정보'),
                      h(
                        'dl',
                        null,
                        h('dt', null, '전시장'),
                        h('dd', null, event.compact.venues),
                        h('dt', null, '미디어 데이'),
                        h('dd', null, event.compact.preview),
                        h('dt', null, '주최'),
                        h('dd', null, event.organizer),
                      ),
                    )
                  : null,
                h('p', { class: 'event-notes' }, event.visitNote),
                h('p', { class: 'event-organizer' }, '주최 · ', event.organizer),
              ),
              h(
                'figure',
                { class: 'event-figure' },
                h('img', {
                  src: widgetPhoto ?? appHref('/assets/images/' + photo.file),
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
              h('h2', { id: 'apply-title' }, '기업 맞춤 참관 계획'),
              h(
                'p',
                null,
                'BLT & Partners는 기업의 해외 시장 조사를 지원합니다. 방문 목적에 맞는 전시와 발표를 찾아 일정과 패스별 입장비를 안내합니다.',
              ),
            ),
            h(
              'div',
              { class: 'event-actions' },
              available
                ? h('a', { class: 'btn btn-primary', href: appHref('/apply'), 'data-link': true, 'aria-label': '방문 계획 신청' }, '방문 계획 신청')
                : null,
              !widgetPhoto && h('a', { class: available ? undefined : 'btn btn-primary', 'aria-label': event.example.label, href: appHref(event.example.path), 'data-link': true }, event.example.label),
              available ? null : h('span', { class: 'ux-hint' }, '현재 온라인 신청을 받을 수 없습니다.'),
            ),
          ),
        ),
      ),
    };
  };
}
