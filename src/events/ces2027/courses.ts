import { planCesRequest } from './firstPlan.js';
import type { CesRequest } from './request.js';
import type { CourseKind } from './courseCandidates.js';
import { generalTour } from './intent.js';

type Trip = ReturnType<typeof planCesRequest>;
export type CourseId = CourseKind | 'direct';
export const courseNames = {
  direct: '방문 목적 중심',
  business: '사업 기회 탐색',
  industry: '산업·기술 탐색',
  overview: 'CES 종합 관람',
} as const;

export function coursePreview(trip: Trip) {
  return trip.plans.find(p => p.id === trip.recommendedPlanId)
    ?? trip.plans.find(p => p.id === trip.decision.previewPlanId)
    ?? trip.plans[0];
}

function destinations(trip: Trip) {
  // Two courses visiting the same booths in a different order are one option.
  return coursePreview(trip)?.days.flatMap(d => d.activityIds).sort() ?? [];
}

function courseAvailable(trip: Trip, alreadyMissed: readonly { id: string }[] = []) {
  const p = coursePreview(trip);
  if (!p?.pass || p.price.state === 'unavailable' ||
      (trip.decision.limit && p.price.state !== 'confirmed')) return false;
  if (p.missedMust.some(m => !alreadyMissed.some(item => item.id === m.id))) return false;
  const stops = p.days.flatMap(d => d.stops);
  if (trip.course === 'business') return stops.some(s => s.courseBasis === 'role');
  if (trip.course === 'industry') return stops.some(s => s.courseBasis && s.courseBasis !== 'general');
  return stops.some(s => s.courseBasis);
}

function mixesTalksAndExhibits(trip: Trip) {
  const stops = coursePreview(trip)?.days.flatMap(day => day.stops) ?? [];
  return stops.some(stop => stop.place.booth) && stops.some(stop => stop.occurrenceId);
}

function retainsInterests(original: Trip, alternative: Trip) {
  return alternative.primaryStatus !== 'unmet' &&
    original.objectives.every((o, i) => !o.activityIds.length || alternative.objectives[i]?.activityIds.length);
}

// Keep the original request and the event rules on every path. Only the automatic
// shortlist changes. The server can reproduce one option from { ...request, course }.
export function planCesCourses(request: CesRequest) {
  const original = planCesRequest(request);
  const direct = { id: 'direct' as CourseId, trip: original };
  if (request.course || request.mode === 'manual' || request.primary.goal === 'activities')
    return [{ id: request.course ?? direct.id, trip: original }];
  const options: {id: CourseId; trip: Trip}[] = [];
  const seen = new Set<string>();
  const add = (id: CourseId, trip: Trip) => {
    const ids = destinations(trip);
    const key = JSON.stringify(ids);
    if (!ids.length || seen.has(key)) return;
    options.push({id, trip});
    seen.add(key);
  };
  const overview = generalTour(request.primary) ? planCesRequest({ ...request, course: 'overview' }) : null;
  const preferOverview = !!overview && courseAvailable(overview) &&
    !!coursePreview(overview)?.days.some(day => day.stops.some(stop => stop.place.booth));
  if (preferOverview) add('overview', overview);
  const industryStudy = request.primary.goal === 'trends' &&
    (!!request.primary.categories?.length || !!request.primary.useSector);
  const industry = planCesRequest({ ...request, course: 'industry' });
  const originalIds = destinations(original);
  const stops = coursePreview(industry)?.days.flatMap(d => d.stops) ?? [];
  const fillsDay = !request.targets?.length && !!original.recommendedPlanId && !!industry.recommendedPlanId &&
    originalIds.length === 1 && stops.length > 1 && stops.some(s =>
      s.place.booth && originalIds.includes(s.activityId) && s.evidence.some(e => e.goal === request.primary.goal));
  const addsProgram = industryStudy && !mixesTalksAndExhibits(original) && mixesTalksAndExhibits(industry);
  const preferIndustry = (addsProgram || fillsDay) && courseAvailable(industry) && retainsInterests(original, industry);
  if (preferIndustry) add('industry', industry);
  const plan = coursePreview(original);
  if (plan?.pass) add('direct', original);
  // If the original itinerary is empty, an unavoidable conflict should not
  // hide the rest of the day. The missed visit still blocks confirmation.
  const alreadyMissed = original.plans.some(p => p.pass) ? [] : original.decision.baseMissedGoals;
  const kinds: CourseKind[] = original.goals.some(g => g.rank === 1 && g.conditional.length)
      ? ['business', 'industry', 'overview'] : ['industry', 'overview'];
  for (const course of kinds) {
    if (course === 'overview' && preferOverview) continue;
    if (course === 'industry' && preferIndustry) continue;
    const known = course === 'overview' ? overview : course === 'industry' ? industry : null;
    const trip = known ?? planCesRequest({...request, course});
    if (courseAvailable(trip, alreadyMissed)) add(course, trip);
  }
  // A general tour may be feasible on a day with no dedicated trends talk.
  // Keep the price comparison when the cap alone prevents a recommendation.
  if (!options.length && overview && coursePreview(overview)?.price.state === 'over-limit')
    add('overview', overview);
  // Never replace an explicit selection with an automatic tour. Otherwise start
  // with an affordable purpose match or an itinerary with enough visits to compare.
  if (!request.targets?.length) {
    const score = ({trip, id}: typeof direct) => {
      const p = coursePreview(trip)!;
      if (p.price.state === 'over-limit' || p.price.state === 'unavailable') return 5;
      if (id === 'overview' && preferOverview) return -1;
      if (id === 'industry' && preferIndustry) return -1;
      if (id === 'direct' && trip.primaryStatus !== 'unmet') return 0;
      if (id === 'business' && destinations(trip).length >= 2) return 1;
      if (id === 'industry') return 2;
      return id === 'overview' ? 4 : 3;
    };
    options.sort((a,b) => score(a) - score(b));
  }
  return options.length ? options : [direct];
}
