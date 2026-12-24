import { h } from '../ui/dom.js';
import { createRouter, type View } from '../router.js';
import { isSubmitted, setActiveSlot } from '../store.js';
import { layout } from '../ui/layout.js';
import { surveyView } from '../ui/survey.js';
import { addSelectedSession, programView } from '../ui/program.js';
import { compareView, finalView, recommendView } from '../ui/passComparison.js';
import { visitEditor } from '../ui/refine.js';
import { withCurrentEdition } from '../ui/selection.js';
import { businessView, widgetProfile } from './profile.js';
import { separateMembers, watchMember } from './member.js';
import { pauseDelivery, resumeDelivery, resetRecord } from './record.js';

const root = document.getElementById('app')!;
if (separateMembers()) {
  start();
} else {
  root.replaceChildren(h('section', {class:'wrap pc-page'},
    h('h1', {id:'member-required'}, '회원 확인이 필요합니다'),
    h('p', null, '로그인과 CES 이용 승인 상태를 확인한 뒤 다시 접속하십시오.')));
}

function start() {
  window.addEventListener('ces-plan-reset', resetRecord);
  watchMember(pauseDelivery, () => resumeDelivery());
  setActiveSlot('own');
  const home = withCurrentEdition(businessView);
  // Older saved plans can be reopened even if they predate the company step.
  const needsCompany = () => !isSubmitted() && !widgetProfile().company.trim();
  function surveyStep(purpose: boolean, review = false): View {
    const form = surveyView(purpose, review);
    return withCurrentEdition(ctx => {
      if (!purpose && !review) addSelectedSession();
      if (needsCompany())
        return { title: '기업 정보 설정', node: document.createElement('div'), afterMount: () => ctx.navigate('/apply', true) };
      return form(ctx);
    });
  }
  const routes: Record<string, View> = {
    '/': home,
    '/apply': home,
    '/purpose': surveyStep(true),
    '/program': programView,
    '/brief': surveyStep(false),
    '/review': surveyStep(false, true),
    '/recommend': withCurrentEdition(recommendView),
    '/routes': withCurrentEdition(recommendView),
    '/booths': withCurrentEdition(visitEditor),
    '/compare': withCurrentEdition(compareView),
    '/plan': withCurrentEdition(finalView),
  };
  const router = createRouter(root, routes, home, layout);
  void router.render();
  resumeDelivery();
}
