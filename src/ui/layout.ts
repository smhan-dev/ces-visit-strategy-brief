import { BRAND, DATA_VERIFIED_AT } from '../config.js';
import { SAMPLE_DATASET } from '../data/sample.js';
import { h } from './dom.js';
import { appHref } from '../base.js';

export function productTitle(): string {
  return `${BRAND.productName}${BRAND.productNameNote ? ` (${BRAND.productNameNote})` : ''}`;
}

export function layout(path: string, content: Node): Node {
  const onDark = path === '/';
  return h(
    'div',
    { class: 'shell' },
    h('a', { class: 'skip-link', href: '#main' }, '본문 바로가기'),
    h(
      'header',
      { class: `site-header${onDark ? ' on-ink' : ''}` },
      h(
        'div',
        { class: 'wrap header-inner' },
        h(
          'a',
          { class: 'brand', href: appHref('/'), 'data-link': true, 'aria-label': `${BRAND.operatorName} ${productTitle()} 처음으로` },
          h('span', { class: 'wordmark' }, BRAND.operatorName),
          h('span', { class: 'brand-rule', 'aria-hidden': 'true' }),
          h(
            'span',
            { class: 'product' },
            BRAND.productName,
            BRAND.productNameNote ? h('span', { class: 'product-note' }, BRAND.productNameNote) : null,
          ),
        ),
        h(
          'nav',
          { class: 'site-nav no-print', 'aria-label': '주요 화면' },
          h('a', { href: appHref('/brief'), 'data-link': true, 'aria-current': path === '/brief' ? 'page' : null }, '회사 브리프'),
          h('a', { href: appHref('/booths'), 'data-link': true, 'aria-current': path === '/booths' ? 'page' : null }, '부스 발견'),
          h('a', { href: appHref('/routes'), 'data-link': true, 'aria-current': path === '/routes' ? 'page' : null }, '루트 비교'),
        ),
      ),
    ),
    h('main', { id: 'main' }, content),
    h(
      'footer',
      { class: 'site-footer' },
      h(
        'div',
        { class: 'wrap footer-inner' },
        h(
          'p',
          null,
          `${BRAND.operatorName}는 투자사입니다. 이 도구는 CES·CTA의 공식 서비스가 아니며, 전시사 소개·미팅·투자를 약속하지 않습니다.`,
        ),
        h(
          'p',
          { class: 'muted' },
          `${SAMPLE_DATASET.label} · 데이터 확인일 ${DATA_VERIFIED_AT} · 입력은 이 탭의 sessionStorage에만 저장되며 서버로 보내지 않습니다.`,
        ),
      ),
    ),
  );
}
