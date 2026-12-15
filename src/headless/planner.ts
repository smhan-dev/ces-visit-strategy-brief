import { comparePurchases } from '../engine/admission.js';
import { matchCompanies } from '../engine/companyMatch.js';
import type { EventCatalog, EventRequest, EventRules, VisitActivity, EventPrice } from './catalog.js';
import { missingMovementForVisit, scheduleVisits, type ScheduleCandidate } from './schedule.js';
import { validPrice, validateCatalog, validateRequest } from './validate.js';

// Node 20 and modern browsers expose this global. Keep the standalone build independent of DOM types.
declare function structuredClone<T>(value: T): T;

type Omission =
  | 'denied'
  | 'other-day'
  | 'excluded'
  | 'approval-required'
  | 'access-unverified'
  | 'pass-required'
  | 'time-or-place-unverified'
  | 'movement-unverified'
  | 'not-scheduled';

interface Purchase extends EventPrice {
  id: string;
  purchasePassIds: readonly string[];
  name: string;
  sourceId: string | null;
}

function purchaseChoices(c: EventCatalog, r: EventRequest, rules: EventRules) {
  const choices: Purchase[] = [
    { id: 'held', purchasePassIds: [], name: '추가 구매 없음', amount: 0, sourceId: null },
  ];
  for (const pass of c.passes) {
    if (r.heldPassIds.includes(pass.id)) continue;
    const sale = pass.sales.find((s) => s.from <= r.registrationDate && r.registrationDate <= s.through);
    if (sale)
      choices.push({
        id: 'buy/' + pass.id,
        purchasePassIds: [pass.id],
        name: pass.name,
        amount: sale.amount,
        knownLower: sale.knownLower,
        positiveFee: sale.positiveFee,
        sourceId: sale.sourceId,
      });
  }
  const ids = new Set<string>();
  for (const offer of rules.additionalOffers?.(structuredClone(c), structuredClone(r)) ?? []) {
    if (
      !offer.id.trim() ||
      ids.has(offer.id) ||
      !offer.name.trim() ||
      !offer.passIds.length ||
      new Set(offer.passIds).size !== offer.passIds.length ||
      offer.passIds.some((id) => r.heldPassIds.includes(id) || !c.passes.some((p) => p.id === id)) ||
      !c.sources.some((s) => s.id === offer.sourceId) ||
      !validPrice(offer)
    ) {
      throw new Error('행사별 구매안의 고유 ID·신규 패스·가격·근거를 확인하십시오.');
    }
    ids.add(offer.id);
    choices.push({
      id: 'offer/' + offer.id,
      purchasePassIds: offer.passIds,
      name: offer.name,
      amount: offer.amount,
      knownLower: offer.knownLower,
      positiveFee: offer.positiveFee,
      sourceId: offer.sourceId,
    });
  }
  return choices;
}

function quote(choice: Purchase, request: EventRequest) {
  const unknown = choice.amount === null ? [{ positiveFee: choice.positiveFee }] : [];
  const verdict = comparePurchases(
    [
      {
        spend: { known: choice.amount ?? choice.knownLower ?? 0, unknown },
        unavailable: null,
        conditional: null,
      },
    ],
    request.budget?.amount ?? null,
    'limit',
  );
  return {
    state: verdict.state,
    openLower: verdict.openLower,
    knownLower: verdict.lower,
    confirmedUpper: Number.isFinite(verdict.upper) ? verdict.upper : null,
    sourceId: choice.sourceId,
  };
}

interface VisitValue {
  requested: number;
  visits: number;
  amount: number;
  openLower: boolean;
}

// Compare the same evidence on both the single-day and daily-pass paths.
// A closed lower bound can tie a budget or price. A tie alone never displaces a known offer.
export function priceCouldChangeChoice(pending: VisitValue, firm: VisitValue, cap?: number) {
  if (cap !== undefined && (pending.amount > cap || (pending.openLower && pending.amount === cap)))
    return false;
  if (pending.requested > firm.requested) return true;
  return (
    pending.requested === firm.requested &&
    pending.visits >= firm.visits &&
    (pending.amount < firm.amount ||
      (!pending.openLower && pending.amount === firm.amount && pending.visits > firm.visits))
  );
}

// The catalog is one immutable edition snapshot. A price or program update requires a new version.
export function createCatalogPlanner(source: EventCatalog, rules: EventRules = {}) {
  const catalog = structuredClone(source);
  const keys = validateCatalog(catalog);
  return {
    editionId: catalog.companies.edition,
    plan(request: EventRequest) {
      validateRequest(catalog, keys, request);
      const companyMatches = matchCompanies(catalog.companies, {
        ...request.company,
        edition: request.editionId,
      });
      const matched = new Set(companyMatches.priority.map((m) => m.company.id));
      const priority = new Map(request.targets.map((t) => [t.id, t.priority]));
      const excluded = new Set(request.excludedActivityIds);
      const denied = new Set(request.deniedActivityIds);
      const primary = (a: VisitActivity) => a.companyIds.some((id) => matched.has(id));
      const approved = new Set(request.approvedActivityIds);
      const required = request.targets.filter((t) => t.priority === 'must').map((t) => t.id);
      const wanted = catalog.activities
        .filter((a) => priority.has(a.id) || (a.date === request.date && primary(a)))
        .sort((a, b) => a.id.localeCompare(b.id));
      // One explicit nice visit outranks any number of unsolicited company suggestions.
      const explicitWeight = wanted.length + 1;
      const legs = catalog.legs.filter((l) => l.date === request.date);

      function evaluate(choice: Purchase) {
        const admits = new Set([...request.heldPassIds, ...choice.purchasePassIds]);
        const candidates: (ScheduleCandidate & { sourceId: string })[] = [];
        const omitted: {
          id: string;
          reason: Omission;
          sourceId: string;
          missingLegs?: { from: string; to: string }[];
        }[] = [];
        function omission(a: VisitActivity): Omission | null {
          if (denied.has(a.id)) return 'denied';
          if (excluded.has(a.id)) return 'excluded';
          if (a.date !== request.date) return 'other-day';
          if (a.approvalRequired && !approved.has(a.id)) return 'approval-required';
          if (a.admission !== 'open') {
            if (!a.admission.length) return 'access-unverified';
            if (!a.admission.some((id) => admits.has(id))) return 'pass-required';
          }
          if (!a.timing || a.placeId === null) return 'time-or-place-unverified';
          return null;
        }
        for (const a of wanted) {
          const reason = omission(a);
          if (reason) omitted.push({ id: a.id, reason, sourceId: a.sourceId });
          else
            candidates.push({
              id: a.id,
              sourceId: a.sourceId,
              placeId: a.placeId!,
              timing: a.timing!,
              must: priority.get(a.id) === 'must',
              score: priority.has(a.id) ? explicitWeight : 1,
            });
        }
        const primaryIds = new Set(wanted.filter(primary).map((a) => a.id));
        let schedule = scheduleVisits(request.window, candidates, legs);
        // Preserve a feasible primary contact even when many unrelated nice visits compete.
        if (request.requireCompanyVisit && !schedule.stops.some((s) => primaryIds.has(s.id))) {
          for (const candidate of candidates.filter((c) => primaryIds.has(c.id))) {
            const alternative = scheduleVisits(
              request.window,
              candidates.map((c) => (c === candidate ? { ...c, score: explicitWeight ** 2 } : c)),
              legs,
            );
            if (
              alternative.missedMust.length <= schedule.missedMust.length &&
              alternative.stops.some((s) => s.id === candidate.id)
            ) {
              schedule = alternative;
              break;
            }
          }
        }
        const selected = new Set(schedule.stops.map((s) => s.id));
        for (const candidate of candidates) {
          if (selected.has(candidate.id)) continue;
          const missingLegs = missingMovementForVisit(request.window, candidate, schedule.stops, legs);
          omitted.push({
            id: candidate.id,
            sourceId: candidate.sourceId,
            reason: missingLegs.length ? 'movement-unverified' : 'not-scheduled',
            missingLegs,
          });
        }
        return {
          id: choice.id,
          purchasePassIds: choice.purchasePassIds,
          name: choice.name,
          price: quote(choice, request),
          schedule: { stops: schedule.stops, searchLimited: schedule.searchLimited },
          primaryMet: !request.requireCompanyVisit || schedule.stops.some((s) => primaryIds.has(s.id)),
          missedMust: required.filter((id) => !selected.has(id)),
          omitted,
          requestedVisits: request.targets.filter((t) => selected.has(t.id)).length,
        };
      }

      const plans = purchaseChoices(catalog, request, rules).map(evaluate);
      // Recommend only an actionable plan with a known price. Keep uncertain or over-cap options for comparison.
      const ranked = plans
        .filter((p) => p.schedule.stops.length)
        .sort(
          (a, b) =>
            a.missedMust.length - b.missedMust.length ||
            Number(b.primaryMet) - Number(a.primaryMet) ||
            b.requestedVisits - a.requestedVisits ||
            a.price.knownLower - b.price.knownLower ||
            b.schedule.stops.length - a.schedule.stops.length ||
            a.purchasePassIds.length - b.purchasePassIds.length ||
            a.id.localeCompare(b.id),
        );
      const best = ranked.find((p) => p.price.state === 'confirmed');
      const eligible = best?.primaryMet && !best.missedMust.length ? best : null;
      const value = (p: (typeof plans)[number]) => ({
        requested: p.requestedVisits,
        visits: p.schedule.stops.length,
        amount: p.price.knownLower,
        openLower: p.price.openLower,
      });
      const uncertain = ranked.find(
        (p) =>
          p.primaryMet &&
          !p.missedMust.length &&
          p.price.state === 'unconfirmed' &&
          (!eligible || priceCouldChangeChoice(value(p), value(eligible), request.budget?.amount)),
      );
      return structuredClone({
        editionId: request.editionId,
        version: request.version,
        date: request.date,
        timezone: catalog.timezone,
        currency: catalog.currency,
        companyMatches,
        plans,
        recommendedPlanId: uncertain ? null : (eligible?.id ?? null),
        previewPlanId: uncertain?.id ?? best?.id ?? ranked[0]?.id ?? null,
        activities: wanted,
        places: catalog.places,
        sources: catalog.sources,
      });
    },
  };
}
