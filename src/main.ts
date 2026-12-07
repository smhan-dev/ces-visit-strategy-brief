import { createRouter, type View } from './router.js';
import { landingView } from './ui/landing.js';
import { programView } from './ui/program.js';
import { briefView } from './ui/brief.js';
import { boothsView } from './ui/booths.js';
import { routesView } from './ui/routes.js';
import { layout, productTitle } from './ui/layout.js';
import { h } from './ui/dom.js';
import { appHref } from './base.js';

const notFound: View = (ctx) => ({
  title: `페이지 없음 · ${productTitle()}`,
  node: h(
    'section',
    { class: 'band-paper page' },
    h(
      'div',
      { class: 'wrap narrow' },
      h('h1', { class: 'page-title' }, '찾는 화면이 없습니다.'),
      h('p', { class: 'lead-sm' }, '방문 조건을 입력하거나 처음 화면에서 방문 예시를 확인할 수 있습니다.'),
      h(
        'div',
        { class: 'cta-row' },
        h('a', { class: 'btn btn-primary', href: appHref('/'), 'data-link': true, onclick: (e: Event) => (e.preventDefault(), ctx.navigate('/')) }, '처음 화면'),
        h('a', { class: 'btn btn-secondary', href: appHref('/brief'), 'data-link': true }, '방문 조건 입력'),
      ),
    ),
  ),
});

const root = document.getElementById('app');
if (root) {
  const router = createRouter(root, { '/': landingView, '/program': programView, '/brief': briefView, '/booths': boothsView, '/routes': routesView }, notFound, layout);
  router.render();
}
