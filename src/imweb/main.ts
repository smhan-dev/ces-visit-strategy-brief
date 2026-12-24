import { createRouter, type View } from '../router.js';
import { cesIntroduction } from '../events/ces2027/introduction.js';
import { eventLanding } from '../ui/landing.js';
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

separateMembers();
window.addEventListener('ces-plan-reset', resetRecord);
watchMember(pauseDelivery, () => resumeDelivery());
setActiveSlot('own');
declare const __IMWEB_PHOTO__: string;
const intro = withCurrentEdition(eventLanding(cesIntroduction, __IMWEB_PHOTO__));
// Older saved plans can be reopened even if they predate the company step.
const needsCompany = () => !isSubmitted() && !widgetProfile().company.trim();
function surveyStep(purpose: boolean): View {
  const form = surveyView(purpose);
  return withCurrentEdition(ctx => {
    if (!purpose) addSelectedSession();
    if (needsCompany())
      return { title: '기업 정보 설정', node: document.createElement('div'), afterMount: () => ctx.navigate('/apply', true) };
    return form(ctx);
  });
}
const routes: Record<string, View> = {
  '/': intro,
  '/apply': businessView,
  '/purpose': surveyStep(true),
  '/program': programView,
  '/brief': surveyStep(false),
  '/review': withCurrentEdition(surveyView(false, true)),
  '/recommend': withCurrentEdition(recommendView),
  '/routes': withCurrentEdition(recommendView),
  '/booths': withCurrentEdition(visitEditor),
  '/compare': withCurrentEdition(compareView),
  '/plan': withCurrentEdition(finalView),
};
const router = createRouter(document.getElementById('app')!, routes, intro, layout);
void router.render();
resumeDelivery();
