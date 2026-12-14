import type { EventCatalog, EventRequest } from './catalog.js';
import { createCatalogPlanner } from './planner.js';
import { compareOrder } from './trip.js';

/** For events selling independent day tickets only. A pass ID here is a product
 * type. Ownership, use and payment are scoped to the selected local date.
 * Edition-wide passes need a joint quote through allocateTrip instead. */
export function planDailyPassTrip(
  catalog: EventCatalog,
  request: Omit<EventRequest, 'date' | 'window' | 'heldPassIds'> & {
    days: Pick<EventRequest, 'date' | 'window' | 'heldPassIds'>[];
  },
) {
  const planner = createCatalogPlanner(catalog);
  const { days, ...base } = request;
  if (!days.length || new Set(days.map((d) => d.date)).size !== days.length)
    throw new RangeError('서로 다른 방문일이 필요합니다.');
  const byId = new Map(catalog.activities.map((a) => [a.id, a]));
  const selectedDates = new Set(days.map((d) => d.date));
  if (base.targets.some((t) => !['must', 'nice'].includes(t.priority)))
    throw new RangeError('방문 우선순위를 확인하십시오.');
  if (
    new Set(base.targets.map((t) => t.id)).size !== base.targets.length ||
    base.targets.some((t) => !byId.has(t.id))
  )
    throw new RangeError('방문 목표를 확인하십시오.');
  const outside = base.targets.filter((t) => !selectedDates.has(byId.get(t.id)!.date));
  const daily = [...days]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((day) =>
      planner.plan({
        ...base,
        ...day,
        targets: base.targets.filter((t) => byId.get(t.id)!.date === day.date),
      }),
    );
  type DayPlan = (typeof daily)[number]['plans'][number];
  type Option = {
    plans: DayPlan[];
    amount: number;
    unknown: boolean;
    missed: string[];
    requested: number;
    visits: number;
    primary: boolean;
  };
  const rank = (v: Option) => [
    v.missed.length,
    Number(!v.primary),
    -v.requested,
    v.amount,
    Number(v.unknown),
    -v.visits,
  ];
  let options: Option[] = [
    {
      plans: [],
      amount: 0,
      unknown: false,
      missed: outside.filter((t) => t.priority === 'must').map((t) => t.id),
      requested: 0,
      visits: 0,
      primary: !request.requireCompanyVisit,
    },
  ];
  let searchLimited = false;
  for (const day of daily) {
    const next: Option[] = [];
    for (const before of options)
      for (const plan of day.plans) {
        if (plan.purchasePassIds.length && !plan.schedule.stops.length) continue;
        const amount = Number((before.amount + plan.price.knownLower).toFixed(8));
        if (base.budget && amount > base.budget.amount) continue;
        next.push({
          plans: [...before.plans, plan],
          amount,
          unknown: before.unknown || plan.price.confirmedUpper === null,
          missed: [...before.missed, ...plan.missedMust],
          requested: before.requested + plan.requestedVisits,
          visits: before.visits + plan.schedule.stops.length,
          primary: before.primary || plan.primaryMet,
        });
        searchLimited ||= plan.schedule.searchLimited;
      }
    next.sort((a, b) => compareOrder(rank(a), rank(b)));
    searchLimited ||= next.length > 128;
    options = next.slice(0, 128);
  }
  const best = options[0]!;
  const selected = best.primary && !best.missed.length && !best.unknown && best.visits > 0;
  return {
    editionId: planner.editionId,
    version: base.version,
    currency: catalog.currency,
    timezone: catalog.timezone,
    searchLimited,
    missedMust: best.missed,
    knownLower: best.amount,
    confirmedTotal: best.unknown ? null : best.amount,
    recommendedPlanId: selected ? JSON.stringify(best.plans.map((p, i) => [daily[i]!.date, p.id])) : null,
    days: daily.map((d, i) => ({ date: d.date, plan: best.plans[i]!, alternatives: d.plans })),
  };
}
