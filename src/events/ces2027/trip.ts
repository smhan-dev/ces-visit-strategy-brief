import { PLAN_CONFIG as cfg } from '../../config.js';
import { SAMPLE_EXHIBITORS } from '../../data/sample.js';
import { PRICING } from '../../data/pricing.js';
import { budgetPolicy } from '../../engine/admission.js';
import { discoverBooths } from '../../engine/discover.js';
import { evaluateEligibility } from '../../engine/eligibility.js';
import { applyBoothSelection } from '../../engine/plan.js';
import { priceOfPurchases, type PassPlanPrice } from '../../engine/passPlans.js';
import { createShared, sharedScheduler } from '../../engine/recommend.js';
import { mergeTargets, questionFor, relevance } from '../../engine/scoring.js';
import { transfer } from '../../engine/schedule.js';
import type { Brief, LunchSlot, PassAnalysis, Stop } from '../../engine/types.js';
import { briefToDraft, validateAll, type BriefDraft, type FieldError } from '../../engine/validate.js';
import { allocateTrip, type TripCandidate } from '../../headless/trip.js';
import { planCesDay, prepareCesVisit } from './dayPlan.js';
import { CES_DATASET } from './program.js';
import { cesPurchasePlans } from './purchasePlans.js';

export type VisitDay = Pick<Brief, 'date' | 'availStart' | 'availEnd'>;
export type CesTripBrief = Omit<Brief, keyof VisitDay> & { visitDays: readonly VisitDay[] };
type TripStop = Stop;
interface TripDay extends VisitDay {
  activityIds: string[];
  stops: TripStop[];
  lunch: LunchSlot | null;
  lunchWarning: string | null;
}
interface Missed {
  id: string;
  reason: string;
}
interface TripPlan {
  id: string;
  purchasePlanId: string;
  label: string;
  requestedCount: number;
  days: TripDay[];
  pass: PassAnalysis | null;
  price: PassPlanPrice;
  missedMust: Missed[];
  searchLimited: boolean;
}
const windowOf = ({ date, availStart, availEnd }: VisitDay): VisitDay => ({ date, availStart, availEnd });

export function validateCesTripDraft(draft: BriefDraft) {
  const windows = draft.visitDays === undefined ? [draft] : draft.visitDays;
  const errors: (FieldError & { dayIndex: number })[] = [];
  const days: Brief[] = [];
  const seen = new Set<string>();
  if (!Array.isArray(windows) || !windows.length) {
    errors.push({ dayIndex: 0, field: 'date', step: 2, message: '방문일을 한 개 이상 입력하십시오.' });
  } else {
    for (const [dayIndex, day] of windows.entries()) {
      if (seen.has(day.date))
        errors.push({ dayIndex, field: 'date', step: 2, message: '같은 방문일이 두 번 입력되었습니다.' });
      seen.add(day.date);
      const result = validateAll({ ...draft, date: day.date, availStart: day.availStart, availEnd: day.availEnd });
      for (const error of result.errors) errors.push({ ...error, dayIndex });
      if (result.brief) days.push(result.brief);
    }
  }
  days.sort((a, b) => a.date.localeCompare(b.date));
  return { days: errors.length ? [] : days, errors };
}

function dailyBriefs(input: CesTripBrief | Brief) {
  const windows = 'visitDays' in input ? input.visitDays : [input];
  if (!Array.isArray(windows) || !windows.length) throw new RangeError('방문일을 한 개 이상 입력하십시오.');
  const draft = briefToDraft({ ...input, ...windowOf(windows[0]!) });
  const result = validateCesTripDraft({ ...draft, visitDays: windows.map(windowOf) });
  if (result.errors.length)
    throw new RangeError(result.errors.map((e) => `${e.dayIndex + 1}번째 방문일 · ${e.message}`).join(' '));
  return result.days;
}

// Unscheduled business requests remain explicit even when every public activity fits.
function pendingGoals(
  brief: Brief,
  context: Pick<ReturnType<typeof prepareCesVisit>, 'visits' | 'inactive'>,
): Missed[] {
  const pending: Missed[] = [];
  for (const t of mergeTargets(brief.targets)) {
    if (t.kind === 'meeting' && t.priority === 'must')
      pending.push({
        id: 'meeting/' + t.refId,
        reason: '상대 기업과 미팅이 확정되어야 일정을 배정할 수 있습니다.',
      });
  }
  for (const [i, u] of brief.unlisted.entries())
    if (u.priority === 'must')
      pending.push({ id: 'unlisted/' + i, reason: u.name + '의 방문 회차와 장소를 확인해야 합니다.' });
  const inactive = new Map(context.inactive.map((v) => [v.id, v.reason]));
  for (const id of new Set(brief.companyVisits)) {
    if (!brief.optionalCompanyVisits?.includes(id) && !context.visits.some((v) => v.id === id && v.activityId))
      pending.push({
        id,
        reason: inactive.get(id) ?? '확정 일정에 넣을 수 있는 기업 활동과 시간을 확인해야 합니다.',
      });
  }
  return pending;
}

function singleDay(brief: Brief): TripPlan[] {
  const legacy = planCesDay(brief);
  const pending = pendingGoals(brief, { visits: legacy.visits, inactive: legacy.inactiveVisits });
  const required = mergeTargets([...brief.targets, ...legacy.selection.brief.targets]).filter(
    (t) => t.kind !== 'meeting' && t.priority === 'must',
  );
  return legacy.passPlans.plans.flatMap((p) => {
    const variants = [{ id: p.id, option: p.option, price: p.price }];
    if (p.budgetAlternative) variants.push({ id: p.id + '/' + p.budgetAlternative.kind, ...p.budgetAlternative });
    return variants.map(({ id, option, price }) => {
      const stops = option?.stops ?? [];
      const activityIds = stops.map((s) => s.activityId);
      const missed = required
        .filter((t) => !activityIds.includes(t.refId))
        .map((t) => ({
          id: t.refId,
          reason:
            (option?.skipped ?? p.skipped).find((s) => s.activityId === t.refId)?.reason ??
            legacy.selection.dropped.find((d) => d.activityId === t.refId)?.reason ??
            '이 구매안의 일정에 포함되지 않았습니다.',
        }));
      return {
        id,
        purchasePlanId: p.id,
        label: option?.title ?? p.label,
        pass: option?.pass ?? null,
        price,
        requestedCount: activityIds.filter((id) =>
          legacy.selection.brief.targets.some((t) => t.kind !== 'meeting' && t.refId === id),
        ).length,
        missedMust: [...missed, ...pending],
        searchLimited: false,
        days: [
          {
            ...windowOf(brief),
            activityIds,
            stops,
            lunch: option?.lunch ?? null,
            lunchWarning: option?.lunchWarning ?? null,
          },
        ],
      };
    });
  });
}

function multipleDays(briefs: Brief[]): TripPlan[] {
  const first = briefs[0]!;
  const context = prepareCesVisit(first);
  const { dataset, targets, additionalBooths, suggestedSessions } = context;
  const selection = applyBoothSelection(
    { ...first, targets },
    discoverBooths(first, SAMPLE_EXHIBITORS),
    SAMPLE_EXHIBITORS,
    additionalBooths,
  );
  const brief = selection.brief;
  const wishes = mergeTargets(brief.targets);
  const priorities = new Map(wishes.filter((t) => t.kind !== 'meeting').map((t) => [t.refId, t.priority]));
  const required = mergeTargets(targets).filter((t) => t.kind !== 'meeting' && t.priority === 'must');
  const pending = pendingGoals(brief, context);
  const byId = new Map(dataset.activities.map((a) => [a.id, a]));
  const shared = createShared();
  const schedulers = briefs.map((b) => sharedScheduler(shared, b, cfg, dataset.movement));
  const eligible = new Map<string, number[]>();
  const candidates: TripCandidate[] = [];
  for (const a of dataset.activities) {
    if (
      brief.excludedSessions?.includes(a.id) ||
      brief.excludedBooths.includes(a.id) ||
      brief.deniedAccess?.includes(a.id)
    )
      continue;
    const priority = priorities.get(a.id);
    const rel = relevance(a, brief, dataset);
    if (!priority && (a.type === 'booth' || !(rel.autoCandidate || suggestedSessions.has(a.id)))) continue;
    const dayIndexes = briefs.flatMap((b, i) => (evaluateEligibility(a, b, cfg).eligible ? [i] : []));
    eligible.set(a.id, dayIndexes);
    if (dayIndexes.length)
      candidates.push({
        id: a.id,
        dayIndexes,
        priority: priority ?? 'suggested',
        score: rel.score + (suggestedSessions.has(a.id) ? 3 : 0),
      });
  }
  const activities = (ids: readonly string[]) => ids.map((id) => byId.get(id)!);
  const sched = (day: number, ids: string[]) => schedulers[day]!.schedule(activities(ids));
  const fits = (day: number, ids: string[]) => {
    if (ids.length > cfg.maxStops) return false;
    const s = sched(day, ids);
    return !!s && (!s.lunchRequired || !!s.lunch || ids.every((id) => priorities.get(id) === 'must'));
  };
  const policy = budgetPolicy(brief.budgetPolicy);
  const specs = cesPurchasePlans(brief, dataset, activities(candidates.map((c) => c.id)));
  const plans: TripPlan[] = [];
  for (const spec of specs) {
    const allowed = candidates.filter((c) => spec.admits(byId.get(c.id)!));
    // Apply the existing automatic shortlist per day, preserving every explicit visit.
    const autoIds = new Set(
      briefs.flatMap((_, i) =>
        allowed
          .filter((c) => c.priority === 'suggested' && c.dayIndexes.includes(i))
          .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
          .slice(0, cfg.maxPool)
          .map((c) => c.id),
      ),
    );
    const shortlist = allowed.filter((c) => c.priority !== 'suggested' || autoIds.has(c.id));
    const pool = shortlist.map((c) => ({ ...c, preferred: spec.prefersActivity?.(byId.get(c.id)!) ?? false }));
    const memo = new Map<string, { pass: PassAnalysis; price: PassPlanPrice }>();
    function quote(ids: string[]) {
      const key = JSON.stringify([...ids].sort());
      let cached = memo.get(key);
      if (!cached) {
        // CES registration and track entitlements cover the edition. Tickets are keyed by occurrence.
        const pass = spec.quote(activities(ids), brief, dataset, PRICING);
        cached = { pass, price: priceOfPurchases(pass.options, brief.budgetUsd, policy) };
        memo.set(key, cached);
      }
      return cached;
    }
    function run(enforceCap: boolean): TripPlan {
      const alloc = allocateTrip(briefs.length, pool, fits, (ids) => {
        const { price } = quote(ids);
        if (price.state === 'unavailable' || (enforceCap && price.state !== 'confirmed')) return null;
        return [price.knownLower ?? Infinity, price.unknown.length, price.confirmedUpper ?? Infinity];
      });
      const price = alloc.ids.length ? quote(alloc.ids).price : priceOfPurchases(null, brief.budgetUsd, policy);
      const pass = alloc.ids.length ? quote(alloc.ids).pass : null;
      const days = alloc.days.map((ids, i): TripDay => {
        const b = briefs[i]!;
        const schedule = ids.length ? sched(i, ids) : null;
        const placed = schedule?.placed ?? [];
        return {
          ...windowOf(b),
          activityIds: placed.map((p) => p.activity.id),
          lunch: schedule?.lunch ?? null,
          lunchWarning:
            schedule?.lunchRequired && !schedule.lunch ? '점심·휴식 시간을 별도로 확보해야 합니다.' : null,
          stops: placed.map((p,j): Stop => {
            const previous = placed[j-1];
            const movement = previous ? transfer(previous,p.activity,p.start,cfg,b.date,schedulers[i]!.movement) : undefined;
            return { number:j+1, activityId:p.activity.id, start:p.start, end:p.end, timeKind:p.fixed ? 'official':'proposed',
              transition: !previous ? 'start' : previous.zone === p.zone ? 'same-zone' : 'cross-zone',
              movement, bufferBeforeMin:movement?.required ?? 0, isMust:priorities.get(p.activity.id)==='must',
              isNice:priorities.get(p.activity.id)==='nice', reasons:relevance(p.activity,brief,dataset).reasons,
              question:questionFor(p.activity,brief), meetingNote:p.activity.type==='booth' ? '담당자 면담은 별도 확인이 필요합니다.' : null };
          }),
        };
      });
      const missedMust = required
        .filter((t) => !alloc.ids.includes(t.refId))
        .map((t) => {
          const a = byId.get(t.refId);
          let reason = selection.dropped.find((d) => d.activityId === t.refId)?.reason;
          if (!reason && (brief.excludedSessions?.includes(t.refId) || brief.excludedBooths.includes(t.refId)))
            reason = '고객이 제외한 활동입니다.';
          if (!reason && brief.deniedAccess?.includes(t.refId)) reason = '입장 자격을 확보하지 못했습니다.';
          if (!reason && !a) reason = '현재 행사 자료에서 해당 활동을 확인할 수 없습니다.';
          if (!reason && a && !eligible.get(a.id)?.length) {
            const relevant = briefs.filter(
              (b) => a.facts.timing.kind !== 'fixed' || a.facts.timing.date === b.date,
            );
            reason =
              [...new Set(relevant.flatMap((b) => evaluateEligibility(a, b, cfg).reasons))].join(' ') ||
              '선택한 날짜에 열리는 회차가 없습니다.';
          }
          if (!reason && a && !spec.admits(a)) reason = '이 구매안에는 해당 활동의 입장 권한이 없습니다.';
          if (!reason) {
            const plus = quote([...alloc.ids, t.refId]).price;
            reason =
              plus.state === 'unavailable'
                ? '전체 방문에 필요한 상품 조합을 이 구매안으로 구입할 수 없습니다.'
                : enforceCap && plus.state !== 'confirmed'
                  ? '출장 전체의 추가 입장비가 예산 안이라는 점을 확인할 수 없습니다.'
                  : alloc.searchLimited
                    ? '검토한 날짜별 일정 조합에서 함께 배치되지 않았습니다.'
                    : '선택한 일정과 함께 배치할 시간·이동 여유 또는 하루 방문 자리가 부족합니다.';
          }
          return { id: t.refId, reason };
        });
      return {
        id: spec.id,
        purchasePlanId: spec.id,
        label: pass?.phrase ?? spec.label,
        days,
        price,
        pass,
        requestedCount: alloc.ids.filter((id) => priorities.has(id)).length,
        missedMust: [...missedMust, ...pending],
        searchLimited:
          alloc.searchLimited || allowed.some((c) => c.priority === 'suggested' && !autoIds.has(c.id)),
      };
    }
    const primary = run(false);
    plans.push(primary);
    if (policy === 'limit' && brief.budgetUsd !== null && primary.pass && primary.price.state !== 'confirmed') {
      const within = run(true);
      if (within.pass) plans.push({ ...within, id: spec.id + '/within-limit' });
    }
  }
  return plans;
}

/** User-facing selection key identifies one complete trip, including budget variants. */
export function planCesTrip(input: CesTripBrief | Brief) {
  return planDays(dailyBriefs(input));
}

function planDays(briefs: Brief[]) {
  const first = briefs[0]!;
  const activityById = new Map(CES_DATASET.activities.map((a) => [a.id, a]));
  const alternatives = briefs.length === 1 ? singleDay(first) : multipleDays(briefs);
  const plans = alternatives.map((p) => {
    const separateTickets = p.days.flatMap((day) =>
      day.activityIds.flatMap((activityId) => {
        const f = activityById.get(activityId)?.facts;
        if (f?.access.kind !== 'separate-ticket') return [];
        const alreadyOwned = first.ownedTickets?.includes(activityId) ?? false;
        return [
          {
            date: day.date,
            activityId,
            label: f.title,
            alreadyOwned,
            additional: alreadyOwned ? 0 : f.access.amount,
          },
        ];
      }),
    );
    return { ...p, separateTickets };
  });
  const ranked = plans
    .filter((p) => p.pass && (first.budgetPolicy !== 'limit' || p.price.state === 'confirmed'))
    .sort(
      (a, b) =>
        a.missedMust.length - b.missedMust.length ||
        b.requestedCount - a.requestedCount ||
        (a.price.confirmedUpper ?? Infinity) - (b.price.confirmedUpper ?? Infinity) ||
        (a.price.knownLower ?? Infinity) - (b.price.knownLower ?? Infinity),
    );
  const best = ranked[0];
  // A published Premium price cannot establish that it beats an unpriced track with the same coverage.
  const needsPrice =
    best &&
    (best.price.confirmedUpper === null ||
      ranked.some(
        (p) =>
          p.missedMust.length === best.missedMust.length &&
          p.requestedCount === best.requestedCount &&
          p.price.knownLower !== null &&
          p.price.knownLower < best.price.confirmedUpper! &&
          p.price.confirmedUpper !== best.price.confirmedUpper,
      ));
  const recommendationState = !best ? 'no-eligible-plan' : needsPrice ? 'check-price' : 'selected';
  const complete = plans.filter(p => p.pass && !p.missedMust.length);
  const fullWithin = complete.filter(p => first.budgetPolicy !== 'limit' || p.price.state === 'confirmed');
  const review = needsPrice && best ? ranked.filter(p => p.missedMust.length === best.missedMust.length &&
    p.requestedCount === best.requestedCount && (p.price.knownLower ?? Infinity) <= (best.price.confirmedUpper ?? Infinity)) : [];
  const decision = {
    baseMissedGoals: plans[0]?.missedMust ?? [],
    fullWithinBudget: fullWithin.length > 0,
    fullPlanIds: complete.map(p => p.id),
    compareIds: review.length ? review.map(p=>p.id) : best ? [best.id] : complete.map(p=>p.id),
    unknownFees: [...new Set(review.flatMap(p=>p.price.unknown))],
  };
  return {
    editionId: 'ces-2027',
    currency: 'USD',
    timezone: 'America/Los_Angeles',
    recommendationState,
    decision,
    recommendedPlanId: recommendationState === 'selected' ? best!.id : null,
    plans,
  };
}

/** The form and sessionStorage use the same validator. Errors carry the original date row index. */
export function planCesTripFromDraft(draft: BriefDraft) {
  const { days, errors } = validateCesTripDraft(draft);
  return { errors, trip: errors.length ? null : planDays(days) };
}
