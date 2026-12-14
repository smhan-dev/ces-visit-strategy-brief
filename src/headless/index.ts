// Import event adapters explicitly. Loading this module never selects an event or loads its catalog.
export interface EventPlanner<Input extends { editionId: string }, Result> {
  editionId: string;
  plan(input: Input): Result;
}

export function planEvent<Input extends { editionId: string }, Result>(event: EventPlanner<Input, Result>, input: Input): Result {
  if (!event.editionId || input.editionId !== event.editionId) {
    throw new Error('의뢰와 행사 자료의 개최 회차가 다릅니다.');
  }
  return event.plan(input);
}

export { profileVocabulary } from './profile.js';
export { planDailyPassTrip } from './dailyPasses.js';
export { createCatalogPlanner } from './planner.js';
export type { EventCatalog, EventRequest, VisitActivity, EventPass, EventPrice, EventOffer, EventRules } from './catalog.js';
export type { CompanyCatalog, CompanyRequest, CompanyRegistration, Capability, Evidence } from '../engine/companyMatch.js';
export type { VisitTiming, MovementLeg } from './schedule.js';
export { allocateTrip, objectiveOrder, type TripCandidate } from './trip.js';
