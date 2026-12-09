// CES 화면에서 쓰는 입력 검사와 계산을 동일하게 호출하는 TypeScript 진입점.
import type { EventPlanner } from '../../headless/index.js';
import type { Brief } from '../../engine/types.js';
import { briefToDraft, validateAll } from '../../engine/validate.js';
import { CES_COMPANY_CATALOG } from './companyCatalog.js';
import { planCesVisit } from './plan.js';

export const ces2027Planner: EventPlanner<{ editionId: string; brief: Brief }, ReturnType<typeof planCesVisit>> = {
  editionId: CES_COMPANY_CATALOG.edition,
  plan({ brief }) {
    const validated = validateAll(briefToDraft(brief));
    if (!validated.brief) {
      throw new RangeError(validated.errors.map(({ field, message }) => `${field}: ${message}`).join('\n'));
    }
    return planCesVisit(validated.brief);
  },
};
