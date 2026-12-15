export { planCesCourses, coursePreview, courseNames } from './courses.js';
export { planCesRequest, compareVisits } from './firstPlan.js';
export { cesVersion, type CesRequest } from './request.js';
export { cesChoices } from './choices.js';
// CES 화면에서 쓰는 입력 검사와 계산을 동일하게 호출하는 TypeScript 진입점.
import type { EventPlanner } from '../../headless/index.js';
import type { Brief } from '../../engine/types.js';
import { briefToDraft, validateAll } from '../../engine/validate.js';
import { CES_COMPANY_CATALOG } from './companyCatalog.js';
import { planCesVisit } from './plan.js';
import { planCesTrip, type CesTripBrief } from './trip.js';

export const ces2027Planner: EventPlanner<{ editionId: string; brief: Brief }, ReturnType<typeof planCesVisit>> = {
  editionId: CES_COMPANY_CATALOG.edition,
  plan({ brief }) {
    if ('visitDays' in brief) throw new RangeError('복수 방문일 의뢰는 ces2027TripPlanner를 사용하십시오.');
    const validated = validateAll(briefToDraft(brief));
    if (!validated.brief) {
      throw new RangeError(validated.errors.map(({ field, message }) => `${field}: ${message}`).join('\n'));
    }
    return planCesVisit(validated.brief);
  },
};

export const ces2027TripPlanner: EventPlanner<
  { editionId: string; brief: Brief | CesTripBrief }, ReturnType<typeof planCesTrip>
> = { editionId: CES_COMPANY_CATALOG.edition, plan: ({ brief }) => planCesTrip(brief) };
