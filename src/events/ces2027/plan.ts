import { SAMPLE_EXHIBITORS } from '../../data/sample.js';
import {quoteCesActivities} from './passPricing.js';
import { requestedPasses } from './requestedPasses.js';
import {routeBooths} from './movement.js';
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
  for (const booth of routeBooths) if (brief.targets.some((t) => t.kind === 'booth' && t.refId === booth.id)) additionalBooths.add(booth.id);
  const optional = new Set(brief.optionalCompanyVisits);
  const targets = [...brief.targets, ...visits.flatMap((v) => v.activityId
    ? [{kind:'booth' as const, refId:v.activityId, priority:optional.has(v.id) ? 'nice' as const : 'must' as const}] : [])];
  const confirmed = new Set(brief.confirmedAccess);
  const dataset = confirmed.size ? {...CES_DATASET, activities: CES_DATASET.activities.map((a) => {
    if (!confirmed.has(a.id) || brief.deniedAccess?.includes(a.id)) return a;
    if (a.facts.program?.includedAfterApproval) return {...a, facts:{...a.facts, access:{kind:'standard' as const}}};
    if (a.facts.access.kind === 'invite-only' || a.facts.access.kind === 'conditional') return {...a, facts:{...a.facts,
      access:{kind:'conditional' as const, reason:'별도 자격은 확보했다고 입력했습니다. CES 패스의 적용 범위와 회차 입장을 별도로 확인해야 합니다.'}}};
    return a;
  })} : CES_DATASET;
  const plan = planFromBrief({...brief, targets}, {
    additionalBooths, quoteAdmission:quoteCesActivities,
    exhibitors: SAMPLE_EXHIBITORS,
    dataset,
    pricing: PRICING,
    config: PLAN_CONFIG, suggestedSessions,
  });
  return { ...plan, companyMatches, visits, requestedPasses: requestedPasses(plan.selection.brief, CES_DATASET, visits) };
}
