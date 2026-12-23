import { PLAN_CONFIG as cfg } from '../../config.js';
import { PRICING } from '../../data/pricing.js';
import { checkBudget } from '../../engine/costs.js';
import { overlappingTime, toMin } from '../../engine/time.js';
import { budgetPolicy } from '../../engine/admission.js';
import { evaluateEligibility } from '../../engine/eligibility.js';
import { priceOfPurchases, type PassPlanPrice } from '../../engine/passPlans.js';
import { createShared, scheduleSet, sharedScheduler, transfer } from '../../engine/schedule.js';
import { mergeTargets, questionFor, relevance } from '../../engine/scoring.js';
import type { Brief, LunchSlot, PassAnalysis, Stop } from '../../engine/types.js';
import { briefToDraft, validateAll, type BriefDraft, type FieldError } from '../../engine/validate.js';
import { allocateTrip, compareOrder, type TripCandidate } from '../../headless/trip.js';
import { objectiveSessions, planCesDay, prepareCesVisit } from './dayPlan.js';
import { visitChoices } from './visits.js';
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
export interface TripPlan {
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
      const result = validateAll({
        ...draft,
        date: day.date,
        availStart: day.availStart,
        availEnd: day.availEnd,
      });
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
    if (t.kind === 'meeting')
      pending.push({
        id: 'meeting/' + t.refId,
        reason:
          (CES_DATASET.companies.find((c) => c.id === t.refId)?.name ?? t.refId) +
          ' · 상대 기업과 미팅이 확정되어야 일정을 배정할 수 있습니다.',
      });
  }
  for (const [i, u] of brief.unlisted.entries())
    pending.push({ id: 'unlisted/' + i, reason: u.name + '의 방문 회차와 장소를 확인해야 합니다.' });
  const inactive = new Map(context.inactive.map((v) => [v.id, v.reason]));
  for (const id of new Set(brief.companyVisits)) {
    const choice = context.visits.find((v) => v.id === id);
    if (!choice?.activityId)
      pending.push({
        id,
        reason: choice
          ? choice.companyName + ' · ' + choice.label + ' · ' + choice.note
          : (inactive.get(id) ?? '현재 명부에서 선택한 활동을 확인할 수 없습니다.'),
      });
  }
  return pending;
}

function singleDay(brief: Brief, legacy: ReturnType<typeof planCesDay>): TripPlan[] {
  const required = mergeTargets([...brief.targets, ...legacy.selection.brief.targets]).filter(
    (t) => t.kind !== 'meeting' && t.priority === 'must',
  );
  return legacy.passPlans.plans.flatMap((p) => {
    const variants = [{ id: p.id, option: p.option, price: p.price }];
    if (p.budgetAlternative)
      variants.push({ id: p.id + '/' + p.budgetAlternative.kind, ...p.budgetAlternative });
    for (const option of p.conflictOptions) {
      variants.push({
        id: p.id + '/conflict/' + option.id,
        option,
        price: priceOfPurchases(option.pass.options, brief.budgetUsd, budgetPolicy(brief.budgetPolicy)),
      });
    }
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
        missedMust: missed,
        searchLimited: p.searchLimited,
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

export interface VisitPolicy {
  shared: ReturnType<typeof createShared>;
  balanceDay?: boolean;
  activityPreference?: 'booth' | 'session' | 'balanced';
  evidenceScore?: ReadonlyMap<string, number>;
  ranks: Map<string, number>;
  groups: string[][];
  reasons: Map<string, string[]>;
  preference: (ids: string[], days: string[][]) => number[];
  blockers: (plan: TripPlan) => string[];
  merit: (plan: TripPlan) => number[];
  review: string[];
  pendingMust: Missed[];
}

type PlanningContext = Pick<
  ReturnType<typeof prepareCesVisit>,
  'dataset' | 'targets' | 'suggestedSessions'
> & {
  selection: Pick<ReturnType<typeof prepareCesVisit>['selection'], 'brief' | 'dropped'>;
};

function externalOnly(brief: Brief): PassAnalysis {
  const label = '보유 외부 행사 티켓';
  const spend = { known: 0, unknown: [] };
  return {
    mode: 'held-covers',
    trackIds: [],
    trackNames: [],
    breakEvenAddonUsd: null,
    tier: null,
    phrase: label,
    shortLabel: label,
    options: [
      {
        id: 'held-external',
        label,
        shortLabel: label,
        listPrice: null,
        spend,
        conditional: null,
        unavailable: null,
        budget: checkBudget(spend, brief.budgetUsd, null),
        notes: ['외부 행사만 방문하므로 CES 입장권을 추가하지 않습니다.'],
      },
    ],
  };
}

export function scheduleTrip(
  briefs: Brief[],
  context: PlanningContext,
  policyRules?: VisitPolicy,
): TripPlan[] {
  const { dataset, targets, selection, suggestedSessions } = context;
  const brief = selection.brief;
  const wishes = mergeTargets(brief.targets);
  const priorities = new Map(wishes.filter((t) => t.kind !== 'meeting').map((t) => [t.refId, t.priority]));
  const required = mergeTargets(targets).filter((t) => t.kind !== 'meeting' && t.priority === 'must');
  const byId = new Map(dataset.activities.map((a) => [a.id, a]));
  const shared = policyRules?.shared ?? createShared();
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
    const rel = policyRules ? undefined : relevance(a, brief, dataset);
    const suggested = policyRules
      ? policyRules.ranks.has(a.id)
      : a.type !== 'booth' && (rel?.autoCandidate || suggestedSessions.has(a.id));
    if (!priority && !suggested) continue;
    const dayIndexes = briefs.flatMap((b, i) => (evaluateEligibility(a, b, cfg).eligible ? [i] : []));
    eligible.set(a.id, dayIndexes);
    if (dayIndexes.length)
      candidates.push({
        id: a.id,
        dayIndexes,
        priority: priority ?? 'suggested',
        objectiveRank: policyRules?.ranks.get(a.id) ?? a.planner.objectiveRank,
        // Job tags exist only on the original ten examples. Use them for question wording only.
        score: policyRules
          ? 1 + (policyRules.evidenceScore?.get(a.id) ?? 0)
          : rel!.score + (suggestedSessions.has(a.id) ? 3 : 0),
      });
  }
  // With no candidates on any other day the same daily request must yield the same alternatives.
  const activeDays = new Set(candidates.flatMap((c) => c.dayIndexes));
  if (!policyRules && activeDays.size === 1) {
    const index = [...activeDays][0]!;
    const active = briefs[index]!;
    return singleDay(active, planCesDay(active)).map((p) => ({
      ...p,
      days: briefs.map((b, i) =>
        i === index
          ? p.days[0]!
          : { ...windowOf(b), activityIds: [], stops: [], lunch: null, lunchWarning: null },
      ),
    }));
  }
  const activities = (ids: readonly string[]) => ids.map((id) => byId.get(id)!);
  const sched = (day: number, ids: string[]) => schedulers[day]!.schedule(activities(ids));
  const fits = (day: number, ids: string[]) => {
    if (ids.length > cfg.maxStops) return false;
    const s = sched(day, ids);
    return (
      !!s &&
      (!s.lunchRequired || !!s.lunch || (!policyRules && ids.every((id) => priorities.get(id) === 'must')))
    );
  };
  const policy = budgetPolicy(brief.budgetPolicy);
  const specs = cesPurchasePlans(brief, dataset, activities(candidates.map((c) => c.id)));
  const plans: TripPlan[] = [];
  for (const spec of specs) {
    if (
      spec !== specs[0] &&
      !candidates.some((c) => spec.admits(byId.get(c.id)!) && !specs[0]!.admits(byId.get(c.id)!))
    )
      continue;
    const allowed = candidates.filter((c) => spec.admits(byId.get(c.id)!));
    const autoIds = new Set<string>();
    for (const [i] of briefs.entries()) {
      const day = allowed.filter((c) => c.priority === 'suggested' && c.dayIndexes.includes(i));
      const fixed = (c: TripCandidate) => byId.get(c.id)!.facts.timing;
      const end = (c: TripCandidate) => {
        const timing = fixed(c);
        return timing.kind === 'fixed' ? timing.end : '';
      };
      const order = (a: TripCandidate, b: TripCandidate) =>
        (a.objectiveRank ?? Infinity) - (b.objectiveRank ?? Infinity) ||
        b.score - a.score ||
        a.id.localeCompare(b.id);
      day.sort(order);
      if (!policyRules || day.length <= cfg.maxPool) {
        for (const c of day.slice(0, cfg.maxPool)) autoIds.add(c.id);
        continue;
      }
      // Keep a feasible set of different times before filling spare positions.
      // Pool size is small; the final choice still uses the joint trip allocator.
      const talks = day
        .filter((c) => fixed(c).kind === 'fixed')
        .sort(
          (a, b) =>
            (a.objectiveRank ?? Infinity) - (b.objectiveRank ?? Infinity) ||
            end(a).localeCompare(end(b)) ||
            order(a, b),
        );
      // A flexible stop already in the trip pool is available on every eligible day.
      // Spend this day's shortlist on additional stops while preserving that flexibility.
      const booths = day.filter((c) => fixed(c).kind === 'flexible' && !autoIds.has(c.id));
      const packed: string[] = [];
      const others: string[] = [];
      for (const talk of talks) {
        if (packed.length < cfg.maxStops && fits(i, [...packed, talk.id])) packed.push(talk.id);
        else others.push(talk.id);
      }
      const pref = policyRules.activityPreference;
      const boothQuota =
        pref === 'booth' ? cfg.maxStops : pref === 'session' ? 1 : pref === 'balanced' ? 3 : 2;
      const quota = Math.min(boothQuota, booths.length);
      const selected = new Set([
        ...booths.slice(0, quota).map((c) => c.id),
        ...packed.slice(0, cfg.maxPool - quota),
      ]);
      for (const id of [...packed, ...others, ...booths.map((c) => c.id)]) {
        if (selected.size >= cfg.maxPool) break;
        selected.add(id);
      }
      for (const id of selected) autoIds.add(id);
    }
    // A dense first topic must not crowd out every representative of another goal.
    if (policyRules)
      for (const group of policyRules.groups) {
        const representative = allowed.find((c) => group.includes(c.id));
        if (representative && !allowed.some((c) => group.includes(c.id) && autoIds.has(c.id)))
          autoIds.add(representative.id);
      }
    const shortlist = allowed.filter((c) => c.priority !== 'suggested' || autoIds.has(c.id));
    const pool = shortlist.map((c) => {
      const a = byId.get(c.id)!;
      const alternative =
        policyRules &&
        spec.id !== 'standard' &&
        spec.id !== 'held-premium' &&
        a.facts.access.kind === 'track' &&
        !specs[0]!.admits(a);
      return { ...c, preferred: alternative || !!spec.prefersActivity?.(a) };
    });
    const memo = new Map<string, { pass: PassAnalysis; price: PassPlanPrice }>();
    // An edition-wide CES quote changes only with actual paid entitlements.
    const chargeKey = new Map(
      allowed.map(({ id }) => {
        const a = byId.get(id)!.facts.access;
        return [
          id,
          a.kind === 'track' ? 'track/' + a.trackId : a.kind === 'separate-ticket' ? 'ticket/' + id : null,
        ];
      }),
    );
    function quote(ids: string[]) {
      const billable = ids.filter((id) => byId.get(id)!.facts.program?.externalFee == null);
      const key = billable.length
        ? JSON.stringify([...new Set(billable.map((id) => chargeKey.get(id)).filter(Boolean))].sort())
        : 'external';
      let cached = memo.get(key);
      if (!cached) {
        // CES registration and track entitlements cover the edition. Tickets are keyed by occurrence.
        const internal = activities(billable);
        const pass =
          ids.length && !internal.length
            ? externalOnly(brief)
            : spec.quote(internal, brief, dataset, PRICING);
        cached = { pass, price: priceOfPurchases(pass.options, brief.budgetUsd, policy) };
        memo.set(key, cached);
      }
      return cached;
    }
    function run(enforceCap: boolean, minimizeTracks = false) {
      return allocateTrip(
        briefs.length,
        pool,
        fits,
        (ids) => {
          const { price } = quote(ids);
          if (price.state === 'unavailable' || (enforceCap && price.state !== 'confirmed')) return null;
          return [price.knownLower ?? Infinity, price.unknown.length, price.confirmedUpper ?? Infinity];
        },
        policyRules
          ? (ids, days) => {
              const merit = policyRules.preference(ids, days);
              // A requested arrival should not become uncertain merely to fill a gap.
              const atRisk = days.some((list, i) => {
                if (list.length < 2 || !list.some((id) => priorities.get(id) === 'must')) return false;
                const { placed } = sched(i, list)!;
                return placed.some(
                  (p, j) =>
                    j > 0 &&
                    priorities.get(p.activity.id) === 'must' &&
                    transfer(
                      placed[j - 1]!,
                      p.activity,
                      p.start,
                      cfg,
                      briefs[i]!.date,
                      schedulers[i]!.movement,
                    ).status === 'unknown',
                );
              });
              // Retain a primary opportunity even if it can only be offered for review.
              // Among schedules serving that purpose, protect mandatory arrivals first.
              merit.unshift(Number(!merit[0]), Number(atRisk));
              if (minimizeTracks) merit.push(ids.length ? quote(ids).pass.trackIds.length : 0);
              return merit;
            }
          : undefined,
      );
    }
    function describe(
      alloc: { days: string[][]; ids: string[] },
      enforceCap: boolean,
      limited: boolean,
    ): TripPlan {
      const price = alloc.ids.length
        ? quote(alloc.ids).price
        : priceOfPurchases(null, brief.budgetUsd, policy);
      const pass = alloc.ids.length ? quote(alloc.ids).pass : null;
      const days = alloc.days.map((ids, i): TripDay => {
        const b = briefs[i]!;
        let schedule = ids.length ? sched(i, ids) : null;
        // Recheck only the selected set, not every subset during pass comparison.
        // Prices, attendance and allocation across days are already fixed.
        if (policyRules?.balanceDay && schedule && ids.length >= 3 &&
            b.availStart <= '10:00' && b.availEnd >= '16:00' &&
            schedule.placed.some(p => !p.fixed && !priorities.has(p.activity.id)) &&
            (!schedule.placed.some(p => p.start < 720) || !schedule.placed.some(p => p.start >= 780))) {
          schedule = scheduleSet(activities(ids), b, cfg, schedulers[i]!.movement, true) ?? schedule;
        }
        const placed = schedule?.placed ?? [];
        return {
          ...windowOf(b),
          activityIds: placed.map((p) => p.activity.id),
          lunch: schedule?.lunch ?? null,
          lunchWarning:
            schedule?.lunchRequired && !schedule.lunch ? '점심·휴식 시간을 별도로 확보해야 합니다.' : null,
          stops: placed.map((p, j): Stop => {
            const previous = placed[j - 1];
            const movement = previous
              ? transfer(previous, p.activity, p.start, cfg, b.date, schedulers[i]!.movement)
              : undefined;
            return {
              number: j + 1,
              activityId: p.activity.id,
              start: p.start,
              end: p.end,
              timeKind: p.fixed ? 'official' : 'proposed',
              transition: !previous ? 'start' : previous.zone === p.zone ? 'same-zone' : 'cross-zone',
              movement,
              bufferBeforeMin: movement?.required ?? 0,
              isMust: priorities.get(p.activity.id) === 'must',
              isNice: priorities.get(p.activity.id) === 'nice',
              reasons:
                policyRules?.reasons.get(p.activity.id) ?? relevance(p.activity, brief, dataset).reasons,
              question: questionFor(p.activity, brief),
              meetingNote: p.activity.type === 'booth' ? '담당자 면담은 별도 확인이 필요합니다.' : null,
            };
          }),
        };
      });
      const missedMust = required
        .filter((t) => !alloc.ids.includes(t.refId))
        .map((t) => {
          const a = byId.get(t.refId);
          let reason = selection.dropped.find((d) => d.activityId === t.refId)?.reason;
          if (
            !reason &&
            (brief.excludedSessions?.includes(t.refId) || brief.excludedBooths.includes(t.refId))
          )
            reason = '고객이 제외한 활동입니다.';
          if (!reason && brief.deniedAccess?.includes(t.refId)) reason = '입장 자격을 확보하지 못했습니다.';
          if (!reason && !a) reason = '현재 행사 자료에서 해당 활동을 확인할 수 없습니다.';
          const timing = a?.facts.timing;
          if (!reason && timing?.kind === 'fixed') {
            const conflict = days.find(d => d.date === timing.date)?.stops.find(stop =>
              stop.isMust && stop.timeKind === 'official' &&
              stop.start < toMin(timing.end) && stop.end > toMin(timing.start));
            const other = conflict && byId.get(conflict.activityId)?.facts;
            if (other && other.timing.kind === 'fixed')
              reason = timing.start + '–' + timing.end + ' 회차가 필수 일정 ‘' + other.title +
                '’(' + other.timing.start + '–' + other.timing.end + ')과 겹칩니다.';
          }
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
                  : limited
                    ? '검토한 날짜별 일정 조합에서 함께 배치되지 않았습니다.'
                    : '선택한 일정과 함께 배치할 시간·이동 여유 또는 하루 방문 자리가 부족합니다.';
          }
          return { id: t.refId, reason };
        });
      return {
        id: pass?.options[0]?.id === 'held-external' ? 'held-external' : spec.id,
        purchasePlanId: pass?.options[0]?.id === 'held-external' ? 'held-external' : spec.id,
        label: pass?.phrase ?? spec.label,
        days,
        price,
        pass,
        requestedCount: alloc.ids.filter((id) => priorities.has(id)).length,
        missedMust,
        searchLimited: limited || allowed.some((c) => c.priority === 'suggested' && !autoIds.has(c.id)),
      };
    }
    const unrestricted = run(false);
    const primary = describe(unrestricted, false, unrestricted.searchLimited);
    // A second track can add a paid alternative without advancing the request.
    // Retain the same coverage using fewer unowned tracks as the first quote.
    if (policyRules && spec.id === 'tracks' && (primary.pass?.trackIds.length ?? 0) > 1) {
      const cheaper = run(false, true);
      const variant = describe(cheaper, false, cheaper.searchLimited);
      if (variant.pass?.trackIds.length && variant.pass.trackIds.length < primary.pass!.trackIds.length) {
        primary.id = spec.id + '/switch';
        plans.push(variant);
      }
    }
    plans.push(primary);
    for (const alternative of unrestricted.alternatives) {
      const variant = describe(alternative, false, unrestricted.searchLimited);
      plans.push({ ...variant, id: spec.id + '/conflict/' + alternative.ids.slice().sort().join('|') });
    }
    if (
      policy === 'limit' &&
      brief.budgetUsd !== null &&
      primary.pass &&
      primary.price.state !== 'confirmed'
    ) {
      const constrained = run(true);
      const within = describe(constrained, true, constrained.searchLimited);
      if (within.pass) plans.push({ ...within, id: spec.id + '/within-limit' });
    }
  }
  return plans;
}

/** User-facing selection key identifies one complete trip, including budget variants. */
export function planCesTrip(input: CesTripBrief | Brief) {
  return evaluateTrip(dailyBriefs(input)).trip;
}

// Older forms carried ranked company objectives without the new intent envelope.
// Keep their explicit activities, but do not promote a secondary-only trip.
function legacyPrimary(brief: Brief, context: Pick<ReturnType<typeof prepareCesVisit>, 'objectiveGroups'>) {
  if (!brief.additionalObjectives?.length || brief.counterpart === 'other') return;
  const matches = context.objectiveGroups[0]!.matches.flatMap((m) => m.priority);
  const direct = new Set(matches.map((m) => m.company.id));
  const ids = new Set(
    [...direct].flatMap((id) => visitChoices(id).flatMap((v) => (v.activityId ? [v.activityId] : []))),
  );
  for (const id of objectiveSessions(brief, context.objectiveGroups[0]!)) ids.add(id);
  return ids;
}

function evaluateTrip(briefs: Brief[]) {
  const first = briefs[0]!;
  if (briefs.length === 1) {
    const day = planCesDay(first);
    return {
      day,
      context: day,
      trip: decide(
        briefs,
        singleDay(first, day),
        pendingGoals(first, { visits: day.visits, inactive: day.inactiveVisits }),
        undefined,
        legacyPrimary(first, day),
      ),
    };
  }
  const context = prepareCesVisit(first);
  const plans = scheduleTrip(briefs, context);
  return {
    day: null,
    context,
    trip: decide(briefs, plans, pendingGoals(first, context), undefined, legacyPrimary(first, context)),
  };
}

export function decide(
  briefs: Brief[],
  variants: TripPlan[],
  pendingChecks: Missed[],
  rules?: VisitPolicy,
  primaryIds?: Set<string>,
) {
  if (rules) {
    const seen = new Set<string>();
    variants = variants.filter((p) => {
      p.missedMust.push(...rules.pendingMust);
      const key = JSON.stringify([
        p.days.map((d) => d.stops.map((s) => [s.activityId, s.start, s.end])),
        p.pass?.options.map((o) => o.id),
        p.price,
        p.missedMust,
      ]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  const first = briefs[0]!;
  const main = variants.filter((p) => !p.id.includes('/conflict/'));
  const covered = new Set(main.flatMap((p) => p.days.flatMap((d) => d.activityIds)));
  const alternatives = [...main];
  for (const p of variants) {
    if (!p.id.includes('/conflict/')) continue;
    const ids = p.days.flatMap((d) => d.activityIds);
    if (
      !ids.some((id) => !covered.has(id) && main.some((other) => other.missedMust.some((m) => m.id === id)))
    )
      continue;
    alternatives.push(p);
    for (const id of ids) covered.add(id);
  }
  const activityById = new Map(CES_DATASET.activities.map((a) => [a.id, a]));
  const scheduled = alternatives.map((p) => {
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
    const blockers = rules?.blockers(p) ?? [];
    if (primaryIds && !p.days.some((day) => day.activityIds.some((id) => primaryIds.has(id))))
      blockers.push('주목적에 해당하는 직접 방문 기회가 없습니다.');
    const merit = rules?.merit(p) ?? [];
    return { ...p, separateTickets, blockers, merit };
  });
  const externalTickets = mergeTargets(first.targets).flatMap((t) => {
    if (
      t.kind !== 'session' ||
      first.deniedAccess?.includes(t.refId) ||
      first.excludedSessions?.includes(t.refId)
    )
      return [];
    const facts = activityById.get(t.refId)?.facts;
    const amount = facts?.program?.externalFee;
    const timing = facts?.timing;
    // An approved, owned ticket may have a shorter attendance window.
    const scheduledVisit = scheduled.some(plan => plan.days.some(day => day.activityIds.includes(t.refId)));
    if (
      amount == null ||
      timing?.kind !== 'fixed' ||
      !briefs.some((b) => b.date === timing.date && timing.start < b.availEnd && b.availStart < timing.end &&
        (scheduledVisit || !overlappingTime(b.blockedTimes, toMin(timing.start), toMin(timing.end))))
    )
      return [];
    const owned = !!first.ownedTickets?.includes(t.refId);
    return [
      {
        activityId: t.refId,
        date: timing.date,
        title: facts!.title,
        start: timing.start,
        end: timing.end,
        priority: t.priority,
        additional: owned ? 0 : amount,
        owned,
        approved: !!first.confirmedAccess?.includes(t.refId),
      },
    ];
  });
  const plans = scheduled.map((p) => {
    const externalConflicts = externalTickets.flatMap((ticket) => {
      const stops = p.days.find((d) => d.date === ticket.date)?.stops ?? [];
      if (stops.some((s) => s.activityId === ticket.activityId)) return [];
      const conflicts = stops.filter((s) => s.start < toMin(ticket.end) && s.end > toMin(ticket.start));
      return conflicts.length
        ? [{ id: ticket.activityId, overlaps: conflicts.map((s) => s.activityId) }]
        : [];
    });
    const externalSubtotal = Number(
      externalTickets
        .filter((t) => !externalConflicts.some((c) => c.id === t.activityId))
        .reduce((sum, t) => sum + t.additional, 0)
        .toFixed(2),
    );
    const withExternal =
      !externalSubtotal || !p.pass
        ? null
        : priceOfPurchases(
            p.pass.options.map((o) => ({
              ...o,
              spend: { ...o.spend, known: Number((o.spend.known + externalSubtotal).toFixed(2)) },
            })),
            first.budgetUsd,
            budgetPolicy(first.budgetPolicy),
          );
    return { ...p, withExternal, externalConflicts };
  });
  const limit = first.budgetPolicy === 'limit' && first.budgetUsd !== null;
  const available = plans.filter((p) => p.pass && p.price.state !== 'unavailable');
  const compareBenefits = (a: (typeof plans)[number], b: (typeof plans)[number]) =>
    compareOrder(a.merit, b.merit) || b.requestedCount - a.requestedCount;
  const order = (a: (typeof plans)[number], b: (typeof plans)[number]) =>
    a.missedMust.length - b.missedMust.length ||
    compareBenefits(a, b) ||
    (a.price.confirmedUpper ?? Infinity) - (b.price.confirmedUpper ?? Infinity) ||
    (a.price.knownLower ?? Infinity) - (b.price.knownLower ?? Infinity) ||
    (rules ? (a.pass?.trackIds.length ?? 0) - (b.pass?.trackIds.length ?? 0) : 0);
  const complete = available.filter((p) => !p.missedMust.length && !p.blockers.length).sort(order);
  const confirmed = complete.filter((p) => p.price.state === 'confirmed');
  const firm = limit ? confirmed : complete.filter((p) => p.price.confirmedUpper !== null);
  const best = firm[0];
  const possible = complete.filter(
    (p) =>
      p.price.state !== 'over-limit' &&
      (p.price.confirmedUpper === null || (limit && p.price.state === 'unconfirmed')) &&
      (!best ||
        compareBenefits(p, best) < 0 ||
        (compareBenefits(p, best) === 0 && (p.price.knownLower ?? Infinity) < best.price.confirmedUpper!)),
  );
  const partial = available
    .filter(
      (p) =>
        (p.missedMust.length || p.blockers.length) &&
        (!limit || p.price.state === 'confirmed' || (rules && p.price.state === 'unconfirmed')),
    )
    .sort(order);
  const state =
    best && rules?.review.length
      ? 'review'
      : possible.length
        ? 'check-price'
        : best
          ? 'selected'
          : partial.length
            ? 'partial'
            : 'no-eligible-plan';
  const recommendedPlanId = state === 'selected' ? best!.id : null;
  const previewPlanId =
    recommendedPlanId ??
    possible[0]?.id ??
    best?.id ??
    partial[0]?.id ??
    complete[0]?.id ??
    available[0]?.id ??
    null;
  const compare = possible.length
    ? [...(best ? [best] : []), ...possible]
    : best
      ? [best]
      : partial.length
        ? partial
        : complete;
  const priceChecks = possible.flatMap((p) => {
    const lower = p.price.knownLower;
    if (lower === null || !p.price.unknown.length || p.price.conditional || p.pass?.pendingTrackIds?.length)
      return [];
    const sameVisits = (other: TripPlan) =>
      other.days
        .flatMap((d) => d.activityIds)
        .sort()
        .join('|') ===
      p.days
        .flatMap((d) => d.activityIds)
        .sort()
        .join('|');
    const reference = firm.find((f) => !f.price.conditional && sameVisits(f));
    const known = reference?.price.confirmedUpper;
    return [
      {
        id: p.id,
        maxAdditional:
          limit && first.budgetUsd !== null ? Number((first.budgetUsd - lower).toFixed(2)) : null,
        breakEven: known != null && known > lower ? Number((known - lower).toFixed(2)) : null,
        against: reference?.id ?? null,
      },
    ];
  });
  const decision = {
    review: rules?.review ?? [],
    priceChecks,
    baseMissedGoals: plans[0]?.missedMust ?? [],
    fullWithinBudget: confirmed.length > 0,
    fullPlanIds: complete.map((p) => p.id),
    confirmedIds: confirmed.map((p) => p.id),
    conditionalIds: complete.filter((p) => p.price.state === 'unconfirmed').map((p) => p.id),
    partialIds: partial.map((p) => p.id),
    compareIds: compare.map((p) => p.id),
    unknownFees: [...new Set(possible.flatMap((p) => p.price.unknown))],
    previewPlanId,
    budgetUsd: first.budgetUsd,
    limit,
  };
  return {
    editionId: 'ces-2027',
    currency: 'USD',
    timezone: 'America/Los_Angeles',
    recommendationState: state,
    decision,
    recommendedPlanId,
    plans,
    pendingChecks,
    externalTickets,
  };
}

/** Reuse the comparison result for maps, the decision and the final itinerary. */
export function compareCesDraft(draft: BriefDraft) {
  const result = validateCesTripDraft(draft);
  if (result.errors.length) return null;
  const normalized = result.days[0]!;
  return { ...evaluateTrip(result.days), normalized };
}

export function planCesTripFromDraft(draft: BriefDraft) {
  const { days, errors } = validateCesTripDraft(draft);
  return { errors, trip: errors.length ? null : evaluateTrip(days).trip };
}
