import { SAMPLE_EXHIBITORS } from '../../data/sample.js';
import {quoteCesActivities} from './passPricing.js';
import { requestedPasses } from './requestedPasses.js';
import {routeBooths} from './movement.js';
import { inactiveVisits, selectedVisits } from './visits.js';
import { CES_DATASET } from './program.js';
import { PRICING } from '../../data/pricing.js';
import { PLAN_CONFIG } from '../../config.js';
import { applyBoothSelection, planFromSelection } from '../../engine/plan.js';
import { discoverBooths } from '../../engine/discover.js';
import { supportsOccurrence } from './intent.js';
import { productKeys } from '../../engine/companyMatch.js';
import { matchObjectives } from './objectives.js';
import { comparePassPlans } from '../../engine/passPlans.js';
import { createShared, sharedScheduler } from '../../engine/schedule.js';
import { usd } from '../../engine/format.js';
import type { Activity, Brief } from '../../engine/types.js';
import { CES_COMPANY_CATALOG, cesCompanyRequest, scheduledBoothIds } from './companyCatalog.js';
import { cesPurchasePlans } from './purchasePlans.js';

/**
 * 외부 주최 행사에 자격을 확보했다고 입력했을 때 남는 조건.
 * 자격(주최자 승인·RSVP)은 고객 입력으로, 주최자 티켓은 구매 이력으로 따로 판정한다. 자격 확보를 티켓 구매로 보지 않는다.
 */
function externalHold(a: Activity, brief: Brief, fee: number): string {
  const t = a.facts.timing;
  const when = t.kind === 'fixed' ? ` ${t.start}–${t.end}` : '';
  const venue = (a.facts.program?.publishedVenue ?? '장소 미공개').replace(/\s*\([^)]*\)\s*$/, '');
  const where = `장소·시간은 주최자 공개 자료 기준입니다(${venue}${when}).`;
  const paid = brief.ownedTickets?.includes(a.id);
  return paid
    ? `주최자 승인과 주최자 티켓(${usd(fee)}) 구매를 입력했습니다. 주최자가 따로 운영하는 외부 행사라 CES 방문 일정에는 넣지 않습니다. ${where}`
    : `주최자 승인은 확보했다고 입력했습니다. 남은 조건: 주최자 티켓 ${usd(fee)} 구매(구매 전). 주최자가 따로 운영하는 외부 행사라 CES 방문 일정에는 넣지 않고 구매 판단에만 반영합니다. ${where}`;
}

// One registration can play different roles for different objectives. Rank the
// occurrence only for the objective whose evidence actually supports it.
export function objectiveSessions(brief: Brief, group: ReturnType<typeof matchObjectives>['groups'][number]) {
  const matches = group.matches.flatMap(m => m.priority);
  if (!matches.length) return [];
  const products = [...productKeys(CES_COMPANY_CATALOG, cesCompanyRequest({ ...brief, ...group.objective }))];
  return CES_DATASET.activities.flatMap(a => {
    const row = a.facts.program;
    return row?.registrations.length && products.length &&
      matches.some(m => products.every(product => supportsOccurrence(m, row, product))) ? [a.id] : [];
  });
}

export function prepareCesVisit(brief: Brief) {
  const request = cesCompanyRequest(brief);
  const {companyMatches, groups:objectiveGroups, rankByRegistration} = matchObjectives(brief);
  const recommended = new Set(companyMatches.priority.map((m) => m.company.id));
  const suggestedSessions = new Set<string>();
  const eligibleCompanies = new Set([...recommended, ...companyMatches.conditional.map((m) => m.company.id)]);
  const visits = selectedVisits(brief, eligibleCompanies);
  // 현재 조건에서 빠진 기업 활동은 계산에서만 빼고 고객의 선택은 그대로 둔다.
  const prefix = CES_COMPANY_CATALOG.edition + '/';
  const excludedCompanies = new Set(request.excluded.filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length)));
  const inactive = inactiveVisits(brief, eligibleCompanies, excludedCompanies);
  const additionalBooths = new Set(visits.flatMap((v) => v.activityId ? [v.activityId] : []));
  for (const booth of routeBooths) if (brief.targets.some((t) => t.kind === 'booth' && t.refId === booth.id)) additionalBooths.add(booth.id);
  const optional = new Set(brief.optionalCompanyVisits);
  const targets = [...brief.targets, ...visits.flatMap((v) => v.activityId
    ? [{kind:'booth' as const, refId:v.activityId, priority:optional.has(v.id) ? 'nice' as const : 'must' as const}] : [])];
  const excludedBooths = new Set(brief.excludedBooths);
  const ranks = new Map<string, number>();
  function linkObjective(activityId: string, registrationId: string) {
    const rank = rankByRegistration.get(registrationId);
    if (rank && objectiveGroups.length > 1 && rank < (ranks.get(activityId) ?? Infinity)) ranks.set(activityId, rank);
  }
  for (const [id, booth] of Object.entries(scheduledBoothIds)) {
    if (excludedCompanies.has(id)) excludedBooths.add(booth);
    if (eligibleCompanies.has(id)) {
      // A stored booth target and a selection from the company profile refer to the same physical visit.
      if (SAMPLE_EXHIBITORS.some(ex => ex.activityId === booth && ex.location.confirmed)) additionalBooths.add(booth);
      linkObjective(booth, id);
    }
  }
  for (const v of visits) if (v.activityId) linkObjective(v.activityId, v.companyId);
  for (const group of objectiveGroups)
    for (const id of objectiveSessions(brief, group)) {
      suggestedSessions.add(id);
      if (objectiveGroups.length > 1 && !ranks.has(id)) ranks.set(id, group.rank);
    }

  // Explicitly excluded companies have a separate undo control. A booth-only exclusion stays on its card.
  const hidden = new Set(Object.entries(scheduledBoothIds)
    .filter(([id]) => brief.excludedBooths.includes(prefix + id)).map(([,booth]) => booth));
  const discovery = discoverBooths(brief, SAMPLE_EXHIBITORS.filter(ex => !hidden.has(ex.activityId)));
  const selection = applyBoothSelection({...brief, targets, excludedBooths:[...excludedBooths]}, discovery, SAMPLE_EXHIBITORS, additionalBooths);
  const confirmed = new Set(brief.confirmedAccess);
  const dataset = accessDataset(brief, confirmed, ranks);
  return { companyMatches, objectiveGroups, visits, inactive, dataset, targets, suggestedSessions, selection, discovery, rankByRegistration };
}

export function accessDataset(brief: Brief, confirmed = new Set(brief.confirmedAccess), ranks = new Map<string,number>(),
  externalWindows?:ReadonlyMap<string,{start:string;end:string}>) {
  return confirmed.size || ranks.size ? {...CES_DATASET, activities: CES_DATASET.activities.map((original) => {
    const rank = ranks.get(original.id);
    const a = rank ? {...original, planner:{...original.planner,objectiveRank:rank}} : original;
    if (!confirmed.has(a.id) || brief.deniedAccess?.includes(a.id)) return a;
    if (a.facts.program?.includedAfterApproval) return {...a, facts:{...a.facts, access:{kind:'standard' as const}}};
    const fee = a.facts.program?.externalFee;
    if (fee != null && externalWindows && brief.ownedTickets?.includes(a.id) &&
        brief.targets.some(t=>t.refId===a.id) && a.facts.timing.kind==='fixed'){
      const window=externalWindows.get(a.id);
      return {...a,facts:{...a.facts, timing:{...a.facts.timing,...window},access:{kind:'separate-ticket' as const,amount:fee}}};
    }
    if (fee != null) return {...a, facts:{...a.facts, access:{kind:'conditional' as const, confirmed:true, reason:externalHold(a, brief, fee)}}};
    if (a.facts.access.kind === 'invite-only' || a.facts.access.kind === 'conditional') return {...a, facts:{...a.facts,
      access:{kind:'conditional' as const, confirmed:true, reason:'별도 자격은 확보했다고 입력했습니다. CES 패스의 적용 범위와 회차 입장을 별도로 확인해야 합니다.'}}};
    return a;
  })} : CES_DATASET;
}

export function planCesDay(brief: Brief) {
  const context = prepareCesVisit(brief);
  const { companyMatches, objectiveGroups, visits, inactive, dataset, suggestedSessions, rankByRegistration } = context;
  const shared = createShared();
  const plan = planFromSelection(context, {
    quoteAdmission:quoteCesActivities,
    pricing: PRICING,
    config: PLAN_CONFIG, suggestedSessions, shared,
  });
  // 같은 희망 목록을 구매안별로 다시 계산한다(일정 배치·이동 판정은 위 계산과 공유).
  const passPlans = comparePassPlans(plan.selection.brief, (candidates) => cesPurchasePlans(plan.selection.brief, dataset, candidates),
    { dataset, pricing: PRICING, config: PLAN_CONFIG, suggestedSessions, shared });
  return { ...plan, companyMatches, objectiveGroups, rankByRegistration, visits, inactiveVisits: inactive, passPlans,
    requestedPasses: requestedPasses(plan.selection.brief, CES_DATASET, visits, {
      schedule: sharedScheduler(shared, plan.selection.brief, PLAN_CONFIG, dataset.movement).schedule,
      customerMustBooths: new Set(brief.targets.filter((t) => t.kind === 'booth' && t.priority === 'must').map((t) => t.refId)),
      // 견적이 고객에게 제시한 방문안(시간표·지도)과 같은 활동을 쓰게 한다(예산 상한으로 추천이 비면 기본 구매안 기준).
      preferredActivityIds: plan.rec.options[0]?.stops.map((s) => s.activityId)
        ?? passPlans.plans.find((p) => p.activityIds.length > 0)?.activityIds ?? [],
    }) };
}
