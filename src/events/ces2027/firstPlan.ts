import { toMin } from '../../engine/time.js';
import { EVENT, PLAN_CONFIG } from '../../config.js';
import { evaluateEligibility } from '../../engine/eligibility.js';
import { compareOrder, objectiveOrder } from '../../headless/trip.js';
import { supportsOccurrence } from './intent.js';
import { accessDataset } from './dayPlan.js';
import { cesVersion, normalizeRequest, type CesRequest, type Normalized } from './request.js';
import { decide, scheduleTrip, type TripPlan, type VisitDay, type VisitPolicy } from './trip.js';
import { visitChoices, shuttleLeg } from './visits.js';
import { CES_COMPANY_CATALOG } from './companyCatalog.js';
import { programRows } from './programFacts.js';
import { exhibitHours } from './visitFacts.js';
import { passFacts } from './passFacts.js';

const registrations = CES_COMPANY_CATALOG.registrations;
const choices = registrations.flatMap((c) => visitChoices(c.id));
const rows = new Map(programRows.map((row) => [row.id, row]));
const idsOf = (p: TripPlan) => p.days.flatMap((day) => day.activityIds);
const risks = (p: TripPlan) =>
  p.days.flatMap((d) => d.stops.filter((s) => s.isMust && s.movement?.status === 'unknown'));

function planningRules(q: CesRequest, n: Normalized, dataset: ReturnType<typeof accessDataset>): VisitPolicy {
  const booths = new Set(dataset.activities.filter((a) => a.type === 'booth').map((a) => a.id));
  const optionalFees = new Set(
    dataset.activities
      .filter(
        (a) =>
          a.facts.access.kind === 'separate-ticket' &&
          !q.ownedTickets?.includes(a.id) &&
          !n.targets.some((t) => t.refId === a.id),
      )
      .map((a) => a.id),
  );
  const coverageOrder = objectiveOrder(
    n.goals,
    n.targets.map((t) => t.refId),
  );
  function coverage(ids: string[]) {
    const counts = coverageOrder(ids);
    const boothCount = ids.filter((id) => booths.has(id)).length;
    const sessionCount = ids.length - boothCount;
    const preferred =
      q.preference === 'booth'
        ? boothCount
        : q.preference === 'session'
          ? sessionCount
          : q.preference === 'balanced'
            ? Number(boothCount > 0 && sessionCount > 0)
            : 0;
    return [...counts, -preferred];
  }
  return {
    groups: n.goals.map((g) => g.activityIds),
    ranks: n.ranks,
    reasons: n.reasons,
    review: n.review,
    pendingMust: n.pending.filter((p) => p.required).map(({ id, reason }) => ({ id, reason })),
    preference(ids, days) {
      const order = coverage(ids);
      // Avoid a paid automatic filler if the same objectives and requests are already met.
      if (q.budgetPreference !== 'flexible')
        order.splice(order.length - 1, 0, ids.filter((id) => optionalFees.has(id)).length);
      if (q.density === 'highlights') order.splice(order.length - 1, 0, ids.length);
      if (q.density === 'variety') order.push(-ids.length);
      order.push(-days.filter((d) => d.length).length);
      return order;
    },
    merit(p) {
      const ids = idsOf(p);
      const order = coverage(ids);
      if (q.budgetPreference === 'basic')
        order.splice(1, 0, Number(!['standard', 'held-premium'].includes(p.purchasePlanId)));
      if (q.budgetPreference === 'flexible') order.push(-ids.length);
      return order;
    },
    blockers(p) {
      const reasons: string[] = [];
      if (!coverage(idsOf(p))[0]) reasons.push('주목적에 해당하는 직접 방문 기회가 없습니다.');
      if (risks(p).length) reasons.push('필수 방문지까지의 전체 이동시간을 확인해야 합니다.');
      return reasons;
    },
  };
}

function combinations<T>(items: T[], size: number): T[][] {
  if (!size) return [[]];
  return items.flatMap((item, i) =>
    combinations(items.slice(i + 1), size - 1).map((tail) => [item, ...tail]),
  );
}

function objectiveStatus(n: Normalized, ids: string[], limited: boolean) {
  const selected = new Set(ids);
  return n.goals.map((g) => {
    const placed = g.activityIds.filter((id) => selected.has(id));
    const status = placed.length
      ? 'scheduled'
      : g.activityIds.length
        ? limited
          ? 'limited'
          : 'unplaced'
        : g.companyIds.length || g.conditional.length
          ? 'check'
          : 'no-evidence';
    return {
      rank: g.rank,
      goal: g.goal,
      businessId: g.businessId,
      target: g.target,
      market: g.market,
      standard: g.standard,
      requiredUse: g.requiredUse,
      status,
      activityIds: placed,
      note: g.note,
    };
  });
}

function evaluate(
  days: VisitDay[],
  n: Normalized,
  dataset: ReturnType<typeof accessDataset>,
  rules: VisitPolicy,
) {
  const briefs = days.map(n.brief);
  const context = {
    dataset,
    targets: n.targets,
    suggestedSessions: new Set<string>(),
    selection: { brief: briefs[0]!, dropped: [] },
  };
  const variants = scheduleTrip(briefs, context, rules);
  return decide(briefs, variants, n.pending, rules);
}

type Trip = ReturnType<typeof evaluate>;
function preview(t: Trip) {
  return t.plans.find((p) => p.id === t.decision.previewPlanId);
}
function dateOrder(trip: Trip) {
  const p = preview(trip);
  if (!p) return [Infinity];
  const span =
    EVENT.supportedDates.indexOf(p.days.at(-1)!.date) - EVENT.supportedDates.indexOf(p.days[0]!.date);
  return [
    Number(!p.merit[0]),
    p.missedMust.length,
    Number(p.price.state === 'over-limit'),
    ...p.merit,
    risks(p).length,
    Number(p.price.confirmedUpper === null),
    p.price.confirmedUpper ?? p.price.knownLower ?? Infinity,
    -p.days.filter((d) => d.stops.length).length,
    -p.days.filter((d) => d.stops.length && exhibitHours.some((h) => h.date === d.date)).length,
    -idsOf(p).length,
    span,
  ];
}

export function planCesRequest(q: CesRequest) {
  const n = normalizeRequest(q);
  const dataset = accessDataset(n.brief(n.dates[0]!));
  const byId = new Map(dataset.activities.map((a) => [a.id, a]));
  const rules = planningRules(q, n, dataset);
  const candidates = new Set([...n.ranks.keys(), ...n.targets.map((t) => t.refId)]);
  const active = n.dates.filter((d) =>
    [...candidates].some((id) => evaluateEligibility(byId.get(id)!, n.brief(d), PLAN_CONFIG).eligible),
  );
  const sets = n.fixed ? [n.fixed] : combinations(active, Math.min(n.count, active.length));
  const proposed = sets
    .filter((s) => s.length)
    .map((s) => evaluate(s, n, dataset, rules))
    .sort((a, b) => compareOrder(dateOrder(a), dateOrder(b)));
  const trip = proposed[0] ?? decide([n.brief(n.dates[0]!)], [], n.pending, rules);
  const base = preview(trip);
  const selectedDays = n.fixed ?? base?.days.filter((d) => d.stops.length) ?? [];
  const checks = [...new Set([...n.goals.flatMap((g) => g.activityIds), ...candidates])].map((id) => {
    const a = byId.get(id)!;
    const eligible = (d: VisitDay) => evaluateEligibility(a, n.brief(d), PLAN_CONFIG);
    const otherDates = active
      .filter((d) => !selectedDays.some((s) => s.date === d.date) && eligible(d).eligible)
      .map((d) => d.date);
    const days = selectedDays.length ? selectedDays : n.dates;
    const timing = a.facts.timing;
    const sameDay = days.filter((d) => timing.kind === 'fixed' && d.date === timing.date);
    const evaluations = (sameDay.length ? sameDay : days).map(eligible);
    const reasons = evaluations.some((e) => e.eligible)
      ? []
      : [...new Set(evaluations.flatMap((e) => e.reasons))];
    return {
      id,
      title: a.facts.title,
      timing: a.facts.timing,
      access: a.facts.access,
      venue: a.facts.venue,
      program: a.facts.program,
      sources: a.facts.sources,
      checked: a.facts.verifiedAt,
      otherDates,
      reasons,
    };
  });
  const companies = new Set([
    ...n.goals.flatMap((g) => g.companyIds),
    ...[...n.selectedCompanies.values()].flatMap((set) => [...set]),
  ]);
  const companyVisits = choices.filter((v) => companies.has(v.companyId));
  const plans = trip.plans
    .filter((p) => p.pass || p.missedMust.length)
    .map((p) => {
      const ids = idsOf(p);
      const objectives = objectiveStatus(n, ids, p.searchLimited);
      const days = p.days.map((d) => {
        const stops = d.stops.map((s, i) => {
          const a = byId.get(s.activityId)!;
          const f = a.facts;
          const prev = d.stops[i - 1];
          const from = prev && byId.get(prev.activityId)!;
          const assigned = companyVisits.filter((v) => v.activityId === s.activityId);
          const linked =
            f.program?.registrations.map((r) => r.id).filter((id) => !n.excluded.includes(id)) ?? [];
          const companyIds = [...new Set([...assigned.map((v) => v.companyId), ...linked])];
          const evidence = n.goals.flatMap((g) =>
            g.direct
              .filter(
                (m) => companyIds.includes(m.company.id) && (!f.program || supportsOccurrence(m, f.program)),
              )
              .map((m) => ({
                companyId: m.company.id,
                goal: g.goal,
                businessId: g.businessId,
                target: g.target,
                market: g.market,
                standard: g.standard,
                requiredUse: g.requiredUse,
                question: m.capability.question,
                source: m.capability.evidence,
              })),
          );
          for (const g of n.goals) {
            if (!g.categoryLabel) continue;
            for (const companyId of companyIds.filter((id) => g.companyIds.includes(id))) {
              const company = registrations.find((c) => c.id === companyId)!;
              evidence.push({
                companyId,
                goal: g.goal,
                businessId: g.businessId,
                target: g.target,
                market: g.market,
                standard: g.standard,
                requiredUse: g.requiredUse,
                question: '해당 분야에서 이번 행사에 소개하는 제품은 무엇입니까?',
                source: company.product,
              });
            }
          }
          const row = f.program && rows.get(f.program.id);
          const map = assigned
            .flatMap((v) => v.sources)
            .concat(f.sources)
            .find((source) => source.label.includes('도면'));
          const placeId = JSON.stringify([
            cesVersion.editionId,
            f.program?.publishedVenue ?? [f.venue.building, f.venue.floor, f.venue.booth],
          ]);
          const matched = n.goals.some(
            (g) => g.activityIds.includes(s.activityId) && g.goal !== 'activities',
          );
          const mismatch = (s.isNice || s.isMust) && !matched && q.primary.goal !== 'activities';
          return {
            ...s,
            mismatch: mismatch
              ? '직접 지정한 방문입니다. 현재 목적에 대한 직접 근거를 확인해야 합니다.'
              : null,
            origin: s.isMust ? 'must' : s.isNice ? 'nice' : 'auto',
            title: f.title,
            companyIds,
            evidence,
            occurrenceId: f.program?.id,
            topicReview: row?.generalTrends,
            sources: f.sources,
            checked: f.verifiedAt,
            place: {
              id: placeId,
              ...f.venue,
              official: f.program?.publishedVenue,
              map: map?.url ?? EVENT.officialMapUrl,
              level: map ? 'floor-link' : 'directory',
              coordinates: null,
              version: cesVersion.ledger,
              snapshot: cesVersion.snapshot,
            },
            leg:
              prev && from
                ? {
                    from: prev.activityId,
                    to: s.activityId,
                    date: d.date,
                    ...s.movement,
                    shuttle: shuttleLeg(from, a, d.date, prev.end, s.start),
                  }
                : null,
          };
        });
        return { ...d, stops };
      });
      const review = [...n.review, ...p.blockers, ...p.missedMust.map((m) => m.reason)];
      if (!ids.length) review.push('방문 가능한 활동이 없습니다.');
      if (p.price.state === 'over-limit') review.push('추가 입장비가 절대 상한을 초과합니다.');
      if (p.price.confirmedUpper === null || p.price.state === 'unconfirmed')
        review.push('구매 조건과 추가 금액을 확인해야 합니다.');
      const measure = p.price.confirmedUpper;
      const minimumOverBy =
        q.budgetUsd != null && p.price.knownLower != null && p.price.knownLower > q.budgetUsd
          ? Number((p.price.knownLower - q.budgetUsd).toFixed(2))
          : null;
      const overBy =
        q.budgetUsd != null && measure != null
          ? Math.max(0, Number((measure - q.budgetUsd).toFixed(2)))
          : null;
      const hasBooth = ids.some((id) => byId.get(id)?.type === 'booth');
      const hasTalk = ids.some((id) => byId.get(id)?.type !== 'booth');
      const preferenceReason =
        (q.preference === 'session' || q.preference === 'balanced') && !hasTalk
          ? '목적과 입장·시간 조건에 맞춰 배정할 수 있는 발표가 없습니다.'
          : (q.preference === 'booth' || q.preference === 'balanced') && !hasBooth
            ? '목적과 입장·시간 조건에 맞춰 배정할 수 있는 부스가 없습니다.'
            : ids.length < 2
              ? '배정할 수 있는 활동의 수가 제한되어 있습니다.'
              : q.density === 'highlights'
                ? '같은 목적을 충족하는 범위에서 정차 수를 줄였습니다.'
                : q.density === 'variety'
                  ? '시간과 입장 조건이 맞는 추가 방문을 우선했습니다.'
                  : null;
      return {
        ...p,
        days,
        objectives,
        review,
        selectable: !review.length,
        overBy,
        minimumOverBy,
        preferenceReason,
        purchaseLabel: p.pass?.phrase ?? null,
        budgetAlternative: p.id.endsWith('/within-limit'),
        noExtraBenefit: trip.plans.some(
          (other) =>
            other !== p &&
            other.price.confirmedUpper !== null &&
            other.price.confirmedUpper < (p.price.confirmedUpper ?? p.price.knownLower ?? 0) &&
            ids.every((id) => idsOf(other).includes(id)),
        ),
        omitted: checks
          .filter((c) => !ids.includes(c.id))
          .map((c) => {
            const timing = c.timing;
            const conflict =
              timing.kind === 'fixed'
                ? days
                    .find((d) => d.date === timing.date)
                    ?.stops.find((stop) => stop.start < toMin(timing.end) && stop.end > toMin(timing.start))
                : undefined;
            const reasons = [...c.reasons];
            if (
              c.access.kind === 'track' &&
              p.purchasePlanId === 'standard' &&
              !q.ownedTracks?.includes(c.access.trackId)
            )
              reasons.push('이 구매안에 해당 유료 트랙이 포함되지 않습니다.');
            if (conflict && timing.kind === 'fixed')
              reasons.push(
                timing.start + '~' + timing.end + '에 ‘' + conflict.title + '’ 일정과 시간이 겹칩니다.',
              );
            if (!reasons.length)
              reasons.push(
                p.missedMust.find((m) => m.id === c.id)?.reason ??
                  (p.searchLimited
                    ? '검토한 조합에서 빠졌습니다.'
                    : '다른 방문의 우선순위와 이동·휴식 여유를 고려해 제외했습니다.'),
              );
            return { id: c.id, reasons, conflictId: conflict?.activityId };
          }),
        changes: base ? compareVisits(base, p) : null,
      };
    });
  const rankedDates = proposed.flatMap((t) => {
    const best = preview(t);
    if (!best?.merit[0]) return [];
    return [
      {
        dates: best.days.filter((d) => d.stops.length).map((d) => d.date),
        activityIds: idsOf(best),
        price: best.price,
        missedMust: best.missedMust,
        searchLimited: best.searchLimited,
      },
    ];
  });
  const objectives = objectiveStatus(n, base ? idsOf(base) : [], !!base?.searchLimited);
  const primary = objectives.filter((o) => o.rank === 1);
  const primaryMet = primary.some((o) => o.activityIds.length);
  const primaryStatus = primaryMet
    ? primary.every((o) => o.activityIds.length)
      ? 'covered'
      : 'partial'
    : 'unmet';
  const primaryIds = new Set(n.goals.filter((g) => g.rank === 1).flatMap((g) => g.activityIds));
  const missing = proposed.length
    ? []
    : n.targets
        .filter((t) => t.priority === 'must')
        .map((t) => ({
          id: t.refId,
          reason:
            checks.find((c) => c.id === t.refId)?.reasons.join(' ') || '입장 조건과 장소를 확인하십시오.',
        }));
  const unresolved = proposed.length ? [] : [...missing, ...rules.pendingMust];
  function nextAction() {
    if (trip.recommendedPlanId) return null;
    if (unresolved.length) return unresolved[0]!.reason;
    if (!primaryMet) {
      if (checks.some((c) => primaryIds.has(c.id) && c.otherDates.length))
        return '다른 방문일을 확인하십시오.';
      return (
        n.goals.find((g) => g.rank === 1 && !g.activityIds.length)?.note ??
        checks.find((c) => primaryIds.has(c.id) && c.reasons.length)?.reasons.join(' ') ??
        '입장 조건과 방문 가능 시간을 확인하십시오.'
      );
    }
    if (n.review.length) return n.review[0]!;
    if (trip.recommendationState === 'check-price') return '추가 금액과 구매 조건을 확인하십시오.';
    if (base?.price.state === 'over-limit') return '입장 예산 상한을 확인하십시오.';
    return '필수 방문과 이동 조건을 확인하십시오.';
  }
  return structuredClone({
    ...trip,
    budgetPreference: q.budgetPreference ?? 'undecided',
    pendingChecks: [...trip.pendingChecks, ...missing],
    decision: { ...trip.decision, baseMissedGoals: [...trip.decision.baseMissedGoals, ...unresolved] },
    plans,
    version: cesVersion,
    requestId: q.requestId,
    registrationDate: n.brief(n.dates[0]!).registrationDate,
    primaryStatus,
    priceEvidence: passFacts,
    goals: n.goals,
    objectives,
    checks,
    companyVisits,
    suggestedDates: n.fixed ? [] : [...new Map(rankedDates.map((r) => [r.dates.join(','), r])).values()],
    dateShortfall: n.fixed ? 0 : Math.max(0, n.count - selectedDays.length),
    additionalOnly: !primaryMet && objectives.some((o) => o.rank > 1 && o.activityIds.length),
    searchLimited: plans.some((p) => p.searchLimited),
    limits: plans.some((p) => p.searchLimited) ? ['날짜별 자동 후보와 일정 조합을 제한해 비교했습니다.'] : [],
    excludedActivities: q.excludedActivities ?? [],
    excludedCompanies: n.excluded,
    nextAction: nextAction(),
  });
}

export function compareVisits(a: TripPlan, b: TripPlan) {
  function index(p: TripPlan) {
    return new Map(
      p.days.flatMap((d) =>
        d.stops.map(
          (s) =>
            [
              s.activityId,
              {
                date: d.date,
                start: s.start,
                end: s.end,
                placeId: 'place' in s ? (s.place as { id: string }).id : undefined,
              },
            ] as const,
        ),
      ),
    );
  }
  const before = index(a),
    after = index(b);
  return {
    from: a.id,
    to: b.id,
    added: [...after.keys()].filter((id) => !before.has(id)),
    removed: [...before.keys()].filter((id) => !after.has(id)),
    moved: [...after]
      .filter(([id, t]) => {
        const old = before.get(id);
        return (
          old &&
          (old.date !== t.date || old.start !== t.start || old.end !== t.end || old.placeId !== t.placeId)
        );
      })
      .map(([id, t]) => ({ id, before: before.get(id), after: t })),
    missedMust: b.missedMust,
    priceBefore: a.price,
    priceAfter: b.price,
  };
}
