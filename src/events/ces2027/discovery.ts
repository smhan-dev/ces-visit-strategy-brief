import { EVENT, PLAN_CONFIG } from '../../config.js';
import { PRICING } from '../../data/pricing.js';
import { availableBoothWindows, evaluateEligibility } from '../../engine/eligibility.js';
import { priceOfPurchases } from '../../engine/passPlans.js';
import { toHHMM } from '../../engine/time.js';
import { cesChoices } from './choices.js';
import { CES_COMPANY_CATALOG } from './companyCatalog.js';
import { quoteCesActivities } from './passPricing.js';
import { CES_DATASET } from './program.js';
import type { CesRequest, Normalized } from './request.js';
import { visitChoices } from './visits.js';

const locations = new Map(CES_DATASET.activities
  .filter(a => a.type === 'booth' && a.facts.access.kind === 'standard' && a.facts.venue.booth)
  .map(a => [a.id, a]));
const categories = new Map(Object.entries(cesChoices.exhibitorCategories));
const products = new Map(Object.entries(cesChoices.targets));
const sectors = new Map(Object.entries(cesChoices.sectorBrowse));

// Discovery is deliberately downstream of scheduling. It never contributes to
// objective coverage, a pass recommendation, automatic stops or a saved quote.
export function discoverExhibits(q: CesRequest, n: Normalized, scheduled: string[]) {
  const business = q.primary.business ?? q.business;
  const sector = sectors.get(business?.sector ?? '');
  const interests = new Set([...q.primary.products ?? [], ...n.goals.filter(g => g.rank === 1).map(g => g.target)]);
  const toCheck = new Set(n.goals.filter(g => g.rank === 1)
    .flatMap(g => g.conditional.map(m => m.company.id)));
  const item = business?.item;
  const related = new Set([...products].filter(([, p]) =>
    item && (p.relatedProfileItems as readonly string[]).includes(item)).map(([key]) => key));
  const requested = new Set([
    ...q.primary.categories ?? [],
    ...[...categories].filter(([, c]) => q.primary.topics?.includes(c.official)).map(([id]) => id),
  ]);
  const sectorIds = new Set<string>(sector?.categoryIds);
  const unavailable = new Set([...scheduled, ...n.targets.map(t => t.refId)]);
  const days = (n.fixed ?? n.dates).map(n.brief);
  const alternateDays = n.fixed ? n.dates.map(n.brief) : [];
  const candidates = CES_COMPANY_CATALOG.registrations.flatMap(company => {
    if (n.excluded.includes(company.id)) return [];
    const productKeys = company.capabilities.filter(c => c.goal === 'explore').flatMap(c => c.products);
    const exact = productKeys.find(k => interests.has(k) && products.has(k));
    const topic = company.categories?.find(id => requested.has(id) && categories.has(id));
    const nearby = productKeys.find(k => related.has(k));
    const industry = company.categories?.find(id => sectorIds.has(id) && categories.has(id));
    const tier = exact ? 0 : topic ? 1 : nearby ? 2 : industry ? 3 : 4;
    const field = exact ? products.get(exact)?.label : topic ? categories.get(topic)?.label
      : nearby ? products.get(nearby)?.label : industry ? categories.get(industry)?.label
      : products.get(productKeys[0] ?? '')?.label;
    if (!company.product.text || !company.product.section || !company.product.source.startsWith('https://') || !field) return [];
    return visitChoices(company.id).flatMap(v => {
      const activityId = v.activityId;
      if (!activityId || unavailable.has(activityId)) return [];
      const booth = locations.get(activityId);
      if (!booth || !booth.facts.venue.disclosed || !booth.facts.venue.zone ||
          booth.facts.timing.kind !== 'flexible') return [];
      const windows = (dates: typeof days) => dates.flatMap(day => {
        if (!evaluateEligibility(booth, day, PLAN_CONFIG).eligible) return [];
        return availableBoothWindows(day, PLAN_CONFIG, booth)
          .map(window => ({ date: day.date, start: toHHMM(window.start), end: toHHMM(window.end) }));
      });
      const available = windows(days);
      const slots = available.length ? available : windows(alternateDays);
      if (!slots.length) return [];
      const floorMap = v.sources.find(s => s.label.includes('도면'));
      return [{
        tier, field, zone: booth.facts.venue.zone, companyId: company.id, name: company.name, visitId: v.id, activityId,
        location: booth.facts.venue.building + ' · ' + v.label,
        shared: !!v.shared, outside: !available.length,
        product: company.product, directory: company.directory, checked: company.checked,
        map: floorMap?.url ?? EVENT.officialMapUrl, floorMap: !!floorMap, slots,
      }];
    });
  });
  // Prefer evidence first, then distinct fields for a general tour. A shared
  // pavilion is a single destination, even if several registrants match.
  const picks: typeof candidates = [];
  const seen = new Set<string>();
  const fields = new Set<string>();
  const outside = !candidates.some(c => !c.outside);
  const viable = candidates.filter(c => c.outside === outside);
  const relevant = viable.some(c => c.tier < 4);
  const pool = viable.filter(c => !relevant || c.tier < 4);
  // Prefer a cluster of related booths over an alphabetical tour across halls.
  // This tie-breaker says nothing about walking time or a feasible sequence.
  const neighbors = new Map<string, Set<string>>();
  for (const c of pool) {
    const key = JSON.stringify([c.tier, c.zone]);
    const stops = neighbors.get(key) ?? new Set<string>();
    stops.add(c.activityId);
    neighbors.set(key, stops);
  }
  const nearbyCount = (c: typeof pool[number]) => neighbors.get(JSON.stringify([c.tier, c.zone]))!.size;
  pool.sort((a, b) =>
    a.tier - b.tier || Number(toCheck.has(b.companyId)) - Number(toCheck.has(a.companyId)) ||
    nearbyCount(b) - nearbyCount(a) || Number(a.shared) - Number(b.shared) ||
    Number(b.floorMap) - Number(a.floorMap) || a.name.localeCompare(b.name, 'en') ||
    a.visitId.localeCompare(b.visitId, 'en'));
  for (const c of pool) {
    if (picks.length === 3) break;
    if (seen.has(c.companyId) || seen.has(c.activityId)) continue;
    if (!relevant && fields.has(c.field)) continue;
    picks.push(c);
    seen.add(c.companyId);
    seen.add(c.activityId);
    fields.add(c.field);
  }
  if (!picks.length) return null;
  const first = days[0]!;
  const quote = quoteCesActivities([locations.get(picks[0]!.activityId)!], first, CES_DATASET, PRICING);
  return {
    picks, outside, general: !relevant, datesFixed: !!n.fixed, heldPass: q.heldPass,
    price: priceOfPurchases(quote.options, q.budgetUsd ?? null, q.budgetPolicy ?? 'target'),
    question: q.primary.goal === 'buy' || q.primary.goal === 'supply'
      ? '외부 기업의 제품을 검토하는 부서와 제안 절차가 있습니까?'
      : q.primary.goal === 'distribute'
        ? '다른 기업의 제품도 유통합니까? 담당 시장과 파트너 선정 기준은 무엇입니까?'
        : '현장에서 확인할 수 있는 제품과 후속 기술 상담 절차는 무엇입니까?',
  };
}
