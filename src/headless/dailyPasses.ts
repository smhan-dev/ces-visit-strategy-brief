import type { EventCatalog, EventRequest, EventRules } from './catalog.js';
import { createCatalogPlanner, priceCouldChangeChoice } from './planner.js';
import { compareOrder } from './trip.js';

/** For events selling independent day tickets only. A pass ID here is a product
 * type. Ownership, use and payment are scoped to the selected local date.
 * Edition-wide passes need a joint quote through allocateTrip instead. */
export function planDailyPassTrip(
  catalog: EventCatalog,
  request: Omit<EventRequest, 'date' | 'window' | 'heldPassIds'> & {
    days: Pick<EventRequest, 'date' | 'window' | 'heldPassIds'>[];
  },
  rules: EventRules = {},
) {
  const planner = createCatalogPlanner(catalog, rules);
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
  const daily = [...days].sort((a, b) => a.date.localeCompare(b.date));
  type DayPlan = ReturnType<typeof planner.plan>['plans'][number];
  const requested = new Set(base.targets.map((t) => t.id));
  // A fixed talk/meeting always has its own occurrence. Only automatic, flexible
  // visits with the same registered companies and physical place are interchangeable.
  const boothKeys = new Map<string, string>();
  for (const a of catalog.activities) {
    if (a.timing?.kind === 'flexible' && a.companyIds.length && a.placeId)
      boothKeys.set(a.id, JSON.stringify([a.placeId, [...a.companyIds].sort()]));
  }
  const reserved = new Set(
    base.targets.flatMap((t) =>
      boothKeys.has(t.id) && selectedDates.has(byId.get(t.id)!.date) ? [boothKeys.get(t.id)!] : [],
    ),
  );
  type Option = {
    plans: DayPlan[];
    alternatives: DayPlan[][];
    booths: Set<string>;
    openLower: boolean;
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
    Number(v.unknown),
    -v.requested,
    v.amount,
    -v.visits,
  ];
  let options: Option[] = [
    {
      plans: [],
      alternatives: [],
      booths: new Set(reserved),
      openLower: false,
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
    const variants = new Map<string, DayPlan[]>();
    const autoBooths = catalog.activities.filter(
      (a) => a.date === day.date && !requested.has(a.id) && boothKeys.has(a.id),
    );
    for (const before of options) {
      const repeat = autoBooths.filter((a) => before.booths.has(boothKeys.get(a.id)!)).map((a) => a.id);
      const key = JSON.stringify(repeat);
      let plans = variants.get(key);
      if (!plans) {
        plans = planner.plan({
          ...base,
          ...day,
          excludedActivityIds: [...(base.excludedActivityIds ?? []), ...repeat],
          targets: base.targets.filter((t) => byId.get(t.id)!.date === day.date),
        }).plans;
        variants.set(key, plans);
      }
      for (const plan of plans) {
        if (plan.purchasePassIds.length && !plan.schedule.stops.length) continue;
        const amount = Number((before.amount + plan.price.knownLower).toFixed(8));
        const openLower = before.openLower || plan.price.openLower;
        if (base.budget && (amount > base.budget.amount || (openLower && amount === base.budget.amount)))
          continue;
        const booths = new Set(before.booths);
        for (const stop of plan.schedule.stops) {
          const key = boothKeys.get(stop.id);
          if (key) booths.add(key);
        }
        next.push({
          plans: [...before.plans, plan],
          alternatives: [...before.alternatives, plans],
          booths,
          openLower,
          amount,
          unknown: before.unknown || plan.price.confirmedUpper === null,
          missed: [...before.missed, ...plan.missedMust],
          requested: before.requested + plan.requestedVisits,
          visits: before.visits + plan.schedule.stops.length,
          primary: before.primary || plan.primaryMet,
        });
        searchLimited ||= plan.schedule.searchLimited;
      }
    }
    next.sort((a, b) => compareOrder(rank(a), rank(b)));
    searchLimited ||= next.length > 128;
    options = next.slice(0, 128);
  }
  const complete = options.filter((o) => o.primary && !o.missed.length && o.visits > 0);
  const leading = options[0]!;
  const firm =
    leading.primary && !leading.missed.length && !leading.unknown && leading.visits ? leading : undefined;
  const pending = complete.find(
    (o) => o.unknown && (!firm || priceCouldChangeChoice(o, firm, base.budget?.amount)),
  );
  const best = pending ?? leading;
  const selected = !!firm && !pending;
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
    days: daily.map((d, i) => ({ date: d.date, plan: best.plans[i]!, alternatives: best.alternatives[i]! })),
  };
}
