import { BRAND } from '../config.js';
import { cesIntroduction as event } from '../events/ces2027/introduction.js';
import { eventContent } from '../ui/eventContent.js';
import { h } from '../ui/dom.js';

declare const __IMWEB_PHOTO__: string;
declare const __IMWEB_APPLY__: string;
declare const __IMWEB_PLANNER__: string;

// Both links navigate the hosting site. Only Imweb decides whether to serve each menu.
const external = (label: string, href: string) =>
  h('a', { href, class: 'src-link', target: '_blank', rel: 'noopener noreferrer' }, label);
const { photo, pastEdition: past } = event;
const actions = h('div', { class: 'event-actions' },
  h('a', { class: 'btn btn-primary', href: __IMWEB_APPLY__, target: '_top' }, '방문 계획 신청'),
  h('a', { href: __IMWEB_PLANNER__, target: '_top' }, '승인 회원 입장'),
);
const main = eventContent(event, __IMWEB_PHOTO__, past ? external(past.label + ' ↗', past.source) : null, actions);
main.querySelector('.event-apply-inner > div')!.append(
  h('p', { class: 'approval-note' }, '로그인 후 신청하시면 BNP가 검토합니다. 승인 후 맞춤 방문안을 만들 수 있습니다.'),
);

document.getElementById('app')!.replaceChildren(
  h('div', { class: 'shell customer-shell' },
    h('header', { class: 'site-header intro-header' },
      h('div', { class: 'wrap header-inner' },
        h('a', { class: 'brand', href: 'https://bnpvc.com/', target: '_top' }, h('span', { class: 'wordmark' }, BRAND.operatorName)),
        h('nav', { class: 'intro-links', 'aria-label': '참관 안내' }, external('CES 공식 일정 ↗', 'https://www.ces.tech/schedule/')),
      ),
    ),
    h('main', { id: 'main' }, main),
    h('footer', { class: 'site-footer' },
      h('div', { class: 'wrap footer-inner' },
        h('details', { class: 'service-info' },
          h('summary', null, '이용 안내 및 출처'),
          h('div', { class: 'service-notes' },
            h('p', null, 'BLT & Partners가 CES·CTA와 독립적으로 운영합니다.'),
            h('nav', { class: 'event-sources', 'aria-label': '공식 출처' }, event.links.map(link => external(link.label, link.href))),
            h('p', null, '사진 · ', photo.caption, ' / ', external(photo.credit, photo.source),
              ' / ', external(photo.license, photo.licenseUrl), ' (일부 잘라 사용)'),
          ),
        ),
      ),
    ),
  ),
);
