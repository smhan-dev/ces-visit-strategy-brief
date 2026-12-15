import type { Brief } from '../../engine/types.js';
import { planCesDay } from './dayPlan.js';
import { planCesTrip, type CesTripBrief } from './trip.js';

export { planCesTrip, type CesTripBrief } from './trip.js';

export function planCesVisit(brief: CesTripBrief): ReturnType<typeof planCesTrip>;
export function planCesVisit(brief: Brief): ReturnType<typeof planCesDay>;
export function planCesVisit(brief: Brief | CesTripBrief) {
  return 'visitDays' in brief ? planCesTrip(brief) : planCesDay(brief);
}
