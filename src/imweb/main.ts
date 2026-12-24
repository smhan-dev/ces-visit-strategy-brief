import { createRouter, type View } from '../router.js';
import { setActiveSlot } from '../store.js';
import { layout } from '../ui/layout.js';
import { surveyView } from '../ui/survey.js';
import { addSelectedSession, programView } from '../ui/program.js';
import { compareView, finalView, recommendView } from '../ui/passComparison.js';
import { visitEditor } from '../ui/refine.js';
import { withCurrentEdition } from '../ui/selection.js';
import { businessView } from './profile.js';
import { separateMembers, watchMember } from './member.js';
import { pauseDelivery, resumeDelivery, resetRecord } from './record.js';

separateMembers();
window.addEventListener('ces-plan-reset', resetRecord);
watchMember(pauseDelivery, () => resumeDelivery());
setActiveSlot('own');
const purpose = withCurrentEdition(surveyView(true));
const conditions = surveyView(false);
const routes: Record<string, View> = {
  '/': purpose,
  '/apply': businessView,
  '/purpose': purpose,
  '/program': programView,
  '/brief': withCurrentEdition(ctx => {
    addSelectedSession();
    return conditions(ctx);
  }),
  '/review': withCurrentEdition(surveyView(false, true)),
  '/recommend': withCurrentEdition(recommendView),
  '/routes': withCurrentEdition(recommendView),
  '/booths': withCurrentEdition(visitEditor),
  '/compare': withCurrentEdition(compareView),
  '/plan': withCurrentEdition(finalView),
};
const router = createRouter(document.getElementById('app')!, routes, purpose, layout);
void router.render();
resumeDelivery();
