import { reviewRequired } from '../api/contracts.js';
import type { Trip } from '../ui/refine.js';

// The browser and the offline reviewer compare the same decision fields.
export function outcome(trip: Trip, plan: Trip['plans'][number] | undefined) {
  if (!plan) return null;
  return {
    plan: plan.id,
    price: plan.price,
    review: reviewRequired(trip, plan),
    missedMust: plan.missedMust,
    days: plan.days.map((d) => ({
      date: d.date,
      visits: d.stops.map((s) => [s.activityId, s.start, s.end, s.companyIds]),
    })),
  };
}
