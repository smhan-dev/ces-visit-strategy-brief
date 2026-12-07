import { SAMPLE_EXHIBITORS } from '../../data/sample.js';
import { selectedVisits } from './visits.js';
import { CES_DATASET } from './program.js';
import { PRICING } from '../../data/pricing.js';
import { PLAN_CONFIG } from '../../config.js';
import { planFromBrief } from '../../engine/plan.js';
import { matchCompanies } from '../../engine/companyMatch.js';
import type { Brief } from '../../engine/types.js';
import { CES_COMPANY_CATALOG, cesCompanyRequest } from './companyCatalog.js';

/** CES 화면에서만 사용하는 조합. 시간표 자료와 기업 자료의 확인 범위는 다르다. */
export function planCesVisit(brief: Brief) {
  const companyMatches = matchCompanies(CES_COMPANY_CATALOG, cesCompanyRequest(brief));
  const recommended = new Set(companyMatches.priority.map((m) => m.company.id));
  const suggestedSessions = new Set(CES_DATASET.activities.filter((a) =>
    a.facts.program?.registrations.some((r) => recommended.has(r.id))).map((a) => a.id));
  const visits = selectedVisits(brief, new Set([...recommended, ...companyMatches.conditional.map((m) => m.company.id)]));
  const additionalBooths = new Set(visits.flatMap((v) => v.activityId ? [v.activityId] : []));
  const targets = [...brief.targets, ...[...additionalBooths].map((refId) => ({kind:'booth' as const, refId, priority:'must' as const}))];
  const plan = planFromBrief({...brief, targets}, {
    additionalBooths,
    exhibitors: SAMPLE_EXHIBITORS,
    dataset: CES_DATASET,
    pricing: PRICING,
    config: PLAN_CONFIG, suggestedSessions,
  });
  return { ...plan, companyMatches, visits };
}
