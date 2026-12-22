import { serverMode } from './api/client.js';
import { beforePortalView } from './api/routes.js';
import { demoOperatorView } from './operator/demo.js';
import { createRouter, type View } from './router.js';
import { cesIntroduction } from './events/ces2027/introduction.js';
import { eventLanding } from './ui/landing.js';
import { addSelectedSession, programView } from './ui/program.js';
import { briefView } from './ui/brief.js';
import { boothsView } from './ui/booths.js';
import { routesView } from './ui/routes.js';
import { layout, productTitle } from './ui/layout.js';
import { h } from './ui/dom.js';
import { visitEditor } from './ui/refine.js';
import { prepareVisitExample, surveyView } from './ui/survey.js';
import { plannerProfile } from './ui/consultation.js';
import { compareView, finalView, recommendView } from './ui/passComparison.js';
import { applicationView, withApprovedRequest, consultView, demo } from './ui/consultation.js';
import { getActiveSlot, loadExample, type ExampleSlot } from './store.js';
import { withCurrentEdition } from './ui/selection.js';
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
        h(
          'a',
          {
            class: 'btn btn-primary',
            href: appHref('/'),
            'data-link': true,
            onclick: (e: Event) => (e.preventDefault(), ctx.navigate('/')),
          },
          '처음 화면',
        ),
        h('a', { class: 'btn btn-secondary', href: appHref('/brief'), 'data-link': true }, '방문 조건 입력'),
      ),
    ),
  ),
});

const root = document.getElementById('app');
if (root) {
  const exampleView =
    (sample: ExampleSlot, path = '/compare'): View =>
    (ctx) => {
      loadExample(sample);
      window.history.replaceState({}, '', appHref(path));
      return withCurrentEdition(path==='/booths'?boothsView:path==='/recommend'?recommendView:compareView)(ctx);
    };
  // In server mode the router checks approval and scopes the draft before reading its edition.
  const planner = (view: View) => {
    const current = withCurrentEdition(view);
    return serverMode ? current : withApprovedRequest(current);
  };
  const routes: Record<string, View> = {
    '/': eventLanding(cesIntroduction),
    '/program': programView,
    '/apply': applicationView,
    '/brief': planner((ctx) => {
      if (getActiveSlot() === 'own') addSelectedSession();
      return plannerProfile() ? surveyView(false)(ctx) : briefView(ctx);
    }),
    '/purpose': planner((ctx) => (plannerProfile() ? surveyView(true)(ctx) : briefView(ctx))),
    '/review': planner((ctx) => (plannerProfile() ? surveyView(false,true)(ctx) : briefView(ctx))),
    '/recommend': planner(recommendView),
    '/booths': planner((ctx) => (plannerProfile() ? visitEditor(ctx) : boothsView(ctx))),
    '/routes': planner((ctx) => (plannerProfile() ? recommendView(ctx) : routesView(ctx))),
    '/compare': planner(compareView),
    '/plan': planner(finalView),
    '/visit-example': (ctx) => {
      loadExample('visit-example');
      window.history.replaceState({}, '', appHref('/recommend'));
      return withCurrentEdition((context) => {
        prepareVisitExample();
        return recommendView(context);
      })(ctx);
    },
    '/example': exampleView('sensor-example'),
    '/recommend-example': exampleView('sensor-example', '/recommend'),
    '/vehicles': exampleView('sensor-example', '/booths'),
    '/tour': exampleView('tour-example'),
  };
  if (demo()) Object.assign(routes, { '/consult': consultView, '/operator': demoOperatorView });
  const router = createRouter(root, routes, notFound, layout, serverMode ? beforePortalView : undefined);
  router.render();
}
