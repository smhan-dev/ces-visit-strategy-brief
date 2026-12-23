import { courseCandidates } from './courseCandidates.js';
import { discoverExhibits } from './discovery.js';
import { toMin } from '../../engine/time.js';
import { EVENT, PLAN_CONFIG } from '../../config.js';
import { createShared, transfer, type Placed } from '../../engine/schedule.js';
import { blockedTimeNotice, evaluateEligibility } from '../../engine/eligibility.js';
import { compareOrder, objectiveOrder } from '../../headless/trip.js';
import { generalTour, supportsOccurrence } from './intent.js';
import { accessDataset } from './dayPlan.js';
import { cesVersion, normalizeRequest, type CesRequest, type Normalized } from './request.js';
import { decide, scheduleTrip, type TripPlan, type VisitDay, type VisitPolicy } from './trip.js';
import { visitChoices, shuttleLeg } from './visits.js';
import { CES_COMPANY_CATALOG } from './companyCatalog.js';
import { programRows } from './programFacts.js';
import { exhibitHours } from './visitFacts.js';
import { passFacts } from './passFacts.js';

function courseReviewNotice(q: CesRequest) {
  const markets = [...new Set(q.primary.markets ?? [])];
  const scope = markets.length ? markets.join('·') + ' 시장에서 ' : '';
  const visit = q.course === 'business'
    ? '거래 조건을 문의할 후보입니다. 미팅은 확정되지 않았습니다.'
    : '관련 분야를 살펴볼 수 있는 관람안입니다.';
  switch (q.primary.goal) {
    case 'distribute':
      return scope + '고객사 제품의 판매 대행 가능 여부는 확인되지 않았습니다. ' + visit;
    case 'buy':
    case 'supply':
      return scope + '고객사 제품이나 기술의 구매 의향은 확인되지 않았습니다. ' + visit;
    case 'contract':
      return scope + '생산을 위탁할 고객사는 확인되지 않았습니다. ' + visit;
    case 'pitch':
    case 'investor':
      return '투자자 면담과 피칭 참여 기회는 별도 확인이 필요합니다. ' + visit;
    case 'validate':
      return '요청한 시험 조건을 충족하는 방문은 이 일정에 포함되지 않았습니다. ' + visit;
    case 'compare':
      return '비교할 제품의 용도와 사양이 일치하는지 확인해야 합니다. ' + visit;
    case 'co-develop':
      return '공동 개발의 범위와 참여 요건을 확인해야 합니다. ' + visit;
    case 'license':
      return '요청하신 기술의 사용권 제공 조건을 확인해야 합니다. ' + visit;
    case 'integrate':
      return '고객사 제품에 기술을 적용할 수 있는지는 별도 확인이 필요합니다. ' + visit;
    default:
      return '주요 방문 목적을 충족할 수 있는지 별도로 확인해야 합니다. ' + visit;
  }
}
const registrations = CES_COMPANY_CATALOG.registrations;
const companiesById = new Map(registrations.map(company => [company.id, company]));
const choices = registrations.flatMap((c) => visitChoices(c.id));
const rows = new Map(programRows.map((row) => [row.id, row]));
const idsOf = (p: TripPlan) => p.days.flatMap((day) => day.activityIds);
const risks = (p: TripPlan) =>
  p.days.flatMap((d) => d.stops.filter((s) => s.isMust && s.movement?.status === 'unknown'));

function priorityVisitEvidence(n: Normalized, dataset: ReturnType<typeof accessDataset>) {
  const score = new Map<string, number>();
  const primaryProducts = new Set(n.goals.filter(g => g.rank === 1 && !g.categoryLabel).map(g => g.target));
  const byId = new Map(dataset.activities.map(a => [a.id, a]));
  for (const goal of n.goals) {
    const eligible = new Set(goal.activityIds);
    if (goal.categoryLabel) {
      for (const companyId of goal.companyIds) {
        const company = companiesById.get(companyId)!;
        for (const visit of visitChoices(companyId)) {
          if (!visit.activityId || !eligible.has(visit.activityId)) continue;
          // A secondary field can have hundreds of registrations. When the
          // visitor also named a product, prefer exhibits with that product.
          // This is not evidence of the requested commercial or testing role.
          const sameProduct = company.capabilities.some(c => c.goal === 'explore' &&
            c.products.some(key => primaryProducts.has(key)));
          const value = 3 * Number(sameProduct) + 3 * Number(!company.directoryOnly) +
            Number(!visit.shared) + Number(company.categories?.length === 1);
          score.set(visit.activityId, Math.max(value, score.get(visit.activityId) ?? 0));
        }
      }
    }
    for (const match of goal.direct) {
      for (const visit of visitChoices(match.company.id)) {
        if (!visit.activityId || !eligible.has(visit.activityId)) continue;
        // Prefer publicly documented participation and a dedicated destination.
        // A company profile can describe products without confirming a demo.
        const value = 1 + Number(!!match.company.participation) + Number(!visit.shared);
        score.set(visit.activityId, Math.max(value, score.get(visit.activityId) ?? 0));
      }
      for (const id of goal.activityIds) {
        const row = byId.get(id)?.facts.program;
        if (row && match.capability.occurrenceIds?.includes(row.id) &&
            row.registrations.some(r => r.id === match.company.id))
          score.set(id, 3);
      }
    }
  }
  return score;
}

function planningRules(q: CesRequest, n: Normalized, dataset: ReturnType<typeof accessDataset>, leads: Set<string>): VisitPolicy {
  const booths = new Set(dataset.activities.filter((a) => a.type === 'booth').map((a) => a.id));
  const zones = new Map(dataset.activities.map(a => [a.id, a.facts.venue.zone]));
  const requested = n.targets.map((t) => t.refId);
  // Keep alternate locations available for timing and access. Prefer one stop
  // per registration across days unless the customer chose both locations.
  const multipleSites: Set<string>[] = [];
  if (!q.course && q.mode !== 'manual') {
    for (const companyId of new Set(n.goals.flatMap(g => g.companyIds))) {
      const sites = new Set(visitChoices(companyId).flatMap(v => v.activityId ?? []));
      if (sites.size > 1) multipleSites.push(sites);
    }
  }
  // Request normalization already limits manual scheduling to selected visits.
  // Score those visits against the declared purpose when comparing passes.
  const coverageOrder = objectiveOrder(
    q.mode === 'manual' && q.primary.goal === 'activities'
      ? [{ rank: 1, activityIds: requested }]
      : n.goals,
    requested,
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
    if (!q.course) {
      let repeats = 0;
      for (const sites of multipleSites) {
        const visits = ids.filter(id => sites.has(id));
        if (visits.length > 1 && visits.some(id => !requested.includes(id))) repeats++;
      }
      return [...counts, repeats, -preferred];
    }
    // A course is ranked by the visitor's choices first, then its own shortlist.
    // The first merit entry always measures the original primary purpose.
    const roleVisit = q.course === 'business' && ids.some(id => leads.has(id));
    return [...counts, -Number(roleVisit), -preferred, -ids.length, ids.reduce((sum, id) => sum + (n.ranks.get(id) ?? 0), 0)];
  }
  return {
    shared: createShared(),
    balanceDay: q.mode !== 'manual' && q.density !== 'highlights',
    evidenceScore: !q.course && q.mode !== 'manual' ? priorityVisitEvidence(n, dataset) : undefined,
    activityPreference: q.preference,
    groups: n.goals.map((g) => g.activityIds),
    ranks: n.ranks,
    reasons: n.reasons,
    review: n.review,
    pendingMust: n.pending.filter((p) => p.required).map(({ id, reason }) => ({ id, reason })),
    preference(ids, days) {
      const order = coverage(ids);
      if (q.course) {
        const changes = days.reduce((sum, day) => sum + Math.max(0, new Set(day.map(id => zones.get(id))).size - 1), 0);
        order.push(-days.filter(day => day.length).length, changes, Math.max(...days.map(day => day.length)));
        return order;
      }
      if (q.density === 'highlights') order.push(ids.length);
      if (q.density === 'variety') order.push(-ids.length);
      order.push(-days.filter((d) => d.length).length);
      return order;
    },
    merit(p) {
      const ids = idsOf(p);
      const order = coverage(ids);
      // Sector defaults are alternatives for a broad interest. They are not a
      // request to buy extra tracks for every subtopic in the profile.
      if (q.primary.goal === 'trends' && q.primary.useSector && !q.primary.topics?.length &&
          !q.primary.categories?.length && q.budgetPreference !== 'flexible' && order[0])
        order[0] = -1;
      if (q.budgetPreference === 'basic')
        order.splice(2, 0, Number(!['standard', 'held-premium'].includes(p.purchasePlanId)));
      if (q.budgetPreference === 'flexible') order.push(-ids.length);
      return order;
    },
    blockers(p) {
      const reasons: string[] = [];
      if (!coverage(idsOf(p))[0]) reasons.push(q.course
        ? courseReviewNotice(q)
        : '주목적에 해당하는 직접 방문 기회가 없습니다.');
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

function objectiveStatus(n: Normalized, ids: string[], limited: boolean, eligible: Set<string>) {
  const selected = new Set(ids);
  return n.goals.map((g) => {
    const placed = g.activityIds.filter((id) => selected.has(id));
    const status = placed.length
      ? 'scheduled'
      : g.activityIds.length
        ? limited && g.activityIds.some((id) => eligible.has(id))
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
  const dataset = accessDataset(n.brief(n.dates[0]!), undefined, undefined, n.externalWindows);
  const byId = new Map(dataset.activities.map((a) => [a.id, a]));
  const suggestions = new Map((q.course ? courseCandidates(q, n, q.course) : []).map(c => [c.activityId, c]));
  if (q.course) {
    // Automatic stops never enter the customer's explicit targets. Recompute on the
    // server from the course key and constrain shared booths to the chosen exhibitor.
    n.ranks.clear();
    for (const [id, c] of suggestions) {
      const a = byId.get(id);
      if (!a || a.facts.access.kind !== 'standard' || n.targets.some(t => t.refId === id))
        throw new RangeError('course · 자동 관람 활동의 입장 조건과 중복을 확인하십시오.');
      if (a.type === 'booth') {
        if (!c.companyId || n.excluded.includes(c.companyId) ||
            !visitChoices(c.companyId).some(v => v.id === c.visitId && v.activityId === id))
          throw new RangeError('course · 관람 기업과 배정 장소를 확인하십시오.');
        n.selectedCompanies.set(id, new Set([c.companyId]));
      }
      n.ranks.set(id, n.ranks.size + 1);
      n.reasons.set(id, [c.reason]);
    }
  }
  // A named exhibitor remains the intended occupant even with automatic additions.
  // General attendance can also be fulfilled by a public stop chosen by the visitor.
  for (const goal of n.goals) {
    if (goal.goal === 'activities') continue;
    if (goal.rank === 1 && goal.target === 'general' && generalTour(q.primary)) {
      const selected = n.targets.map(t => t.refId).filter(id => byId.get(id)?.facts.access.kind === 'standard');
      if (selected.length || suggestions.size) {
        goal.activityIds = [...new Set([...goal.activityIds, ...selected, ...suggestions.keys()])];
        goal.note = '공개 전시와 일반 패스 프로그램을 둘러보는 일정입니다.';
      }
      continue;
    }
    if (!n.selectedCompanies.size) continue;
    goal.activityIds = goal.activityIds.filter(id => {
      const occupants = n.selectedCompanies.get(id);
      return !occupants || goal.companyIds.some(company => occupants.has(company));
    });
  }
  for (const {refId} of n.targets) {
    if (!n.selectedCompanies.has(refId)) continue;
    const matched = n.goals.filter(g => g.activityIds.includes(refId));
    n.reasons.set(refId, matched.map(g => g.note));
    if (!q.course && q.mode !== 'manual') {
      if (matched.length) n.ranks.set(refId, matched[0]!.rank);
      else n.ranks.delete(refId);
    }
  }
  const leads = new Set([...suggestions].filter(([, c]) => c.basis === 'role').map(([id]) => id));
  const rules = planningRules(q, n, dataset, leads);
  const candidates = new Set([...n.ranks.keys(), ...n.targets.map((t) => t.refId)]);
  const active = n.dates.filter((d) =>
    [...candidates].some((id) => evaluateEligibility(byId.get(id)!, n.brief(d), PLAN_CONFIG).eligible),
  );
  // A single physical visit cannot fill multiple dates. Compare every eligible day.
  const size = Math.min(n.count, active.length, candidates.size);
  const sets = n.fixed ? [n.fixed] : combinations(active, size);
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
    if (n.optionalTickets.has(id))
      reasons.push('별도 유료 교육입니다. 직접 선택하면 일정과 비용에 포함합니다.');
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
  const eligible = new Set(checks.filter((c) => !c.reasons.length && candidates.has(c.id)).map((c) => c.id));
  const companies = new Set([
    ...n.goals.flatMap((g) => g.companyIds),
    ...[...n.selectedCompanies.values()].flatMap((set) => [...set]),
  ]);
  const companyVisits = choices.filter((v) => {
    const occupants = v.activityId ? n.selectedCompanies.get(v.activityId) : undefined;
    return occupants ? occupants.has(v.companyId) : companies.has(v.companyId);
  });
  const plans = trip.plans
    .filter((p) => p.pass || p.missedMust.length)
    .map((p) => {
      const ids = idsOf(p);
      const objectives = objectiveStatus(n, ids, p.searchLimited, eligible);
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
                (m) => companyIds.includes(m.company.id) && (!f.program || supportsOccurrence(m, f.program, g.target)),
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
            if (!g.categoryLabel || !g.activityIds.includes(s.activityId)) continue;
            for (const companyId of companyIds.filter((id) => g.companyIds.includes(id))) {
              const company = companiesById.get(companyId)!;
              evidence.push({
                companyId,
                goal: g.goal,
                businessId: g.businessId,
                target: g.target,
                market: g.market,
                standard: g.standard,
                requiredUse: g.requiredUse,
                question: '이번 행사에서 ‘' + g.categoryLabel + '’ 분야의 어떤 제품이나 기술을 확인할 수 있습니까?',
                source: {
                  text: g.note,
                  source: company.directory,
                  section: 'CES 전시 등록 · Product Categories',
                  checked: company.checked,
                },
              });
            }
          }
          const suggestion = suggestions.get(s.activityId);
          if (s.isMust || s.isNice || suggestion?.companyId)
            for (const companyId of companyIds) {
              if (evidence.some((entry) => entry.companyId === companyId)) continue;
              const company = companiesById.get(companyId);
              if (company)
                evidence.push({
                  companyId,
                  goal: 'activities',
                  businessId: undefined,
                  target: company.name,
                  market: undefined,
                  standard: undefined,
                  requiredUse: undefined,
                  question: suggestion?.question ?? '현장에서 확인할 수 있는 제품과 후속 문의 방법은 무엇입니까?',
                  source: suggestion?.evidence ?? company.product,
                });
            }
          // The official category confirms registration. Show separate product
          // context only for a single identified exhibitor, with its own source.
          const category = evidence.find(e => e.source.section === 'CES 전시 등록 · Product Categories');
          const exhibitor = category && companyIds.length === 1 && (!suggestion || suggestion.basis === 'category')
            ? companiesById.get(category.companyId) : undefined;
          const product = exhibitor && !exhibitor.directoryOnly && exhibitor.capabilities.some(c => c.goal === 'explore')
            ? exhibitor.product : undefined;
          const categoryReason = category && product
            ? (suggestion?.reason ?? category.source.text) + ' 공개 자료 · ' + product.text : undefined;
          const sources = [...f.sources];
          if (suggestion) for (const source of assigned.flatMap(v => v.sources)) {
            if (!sources.some(s => s.url === source.url)) sources.push(source);
          }
          if (product && !sources.some(s => s.url === product.source))
            sources.push({label: product.section, url: product.source});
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
            courseReason: categoryReason ?? suggestion?.reason,
            reasons: categoryReason ? s.reasons.filter(reason => reason !== suggestion?.reason && reason !== category?.source.text) : s.reasons,
            courseBasis: suggestion?.basis,
            question: evidence[0]?.question ?? suggestion?.question ?? s.question,
            mismatch: mismatch
              ? '직접 지정한 방문입니다. 현재 목적에 대한 직접 근거를 확인해야 합니다.'
              : null,
            timeKind: n.externalWindows.has(s.activityId) ? ('proposed' as const) : s.timeKind,
            origin: s.isMust ? 'must' : s.isNice ? 'nice' : 'auto',
            title: f.title,
            companyIds,
            evidence,
            occurrenceId: f.program?.id,
            topicReview: row?.generalTrends,
            sources,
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
      const measure = p.price.conditional ? null : p.price.confirmedUpper;
      const publicOverBy =
        p.price.conditional && q.budgetUsd != null && p.price.confirmedUpper != null
          ? Math.max(0, Number((p.price.confirmedUpper - q.budgetUsd).toFixed(2)))
          : null;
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
      const absent = (kind: 'booth' | 'session', name: string) => {
        const available = checks.some(
          (c) =>
            eligible.has(c.id) &&
            (kind === 'booth' ? c.timing.kind === 'flexible' : c.timing.kind === 'fixed'),
        );
        if (!available) return '방문 조건에 맞는 ' + name + ' 후보가 없습니다.';
        return name + ' 후보가 있으나 이번 일정에 포함되지 않았습니다. 제외 사유를 확인하십시오.';
      };
      const preferenceReason =
        (q.preference === 'session' || q.preference === 'balanced') && !hasTalk
          ? absent('session', '발표')
          : (q.preference === 'booth' || q.preference === 'balanced') && !hasBooth
            ? absent('booth', '부스')
            : q.density === 'highlights'
              ? '방문 선호를 반영한 뒤 주요 일정 중심으로 구성했습니다.'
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
        publicOverBy,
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
              !n.ownedTracks.includes(c.access.trackId)
            )
              reasons.push('이 구매안에 해당 유료 트랙이 포함되지 않습니다.');
            if (conflict && timing.kind === 'fixed')
              reasons.push(
                timing.start + '~' + timing.end + '에 ‘' + conflict.title + '’ 일정과 시간이 겹칩니다.',
              );
            if (!reasons.length && timing.kind === 'fixed') {
              const day = days.find((d) => d.date === timing.date);
              const placed = (id: string, start: number, end: number): Placed => {
                const activity = byId.get(id)!;
                return {
                  activity,
                  start,
                  end,
                  zone: activity.facts.venue.zone!,
                  fixed: activity.facts.timing.kind === 'fixed',
                };
              };
              const added = placed(c.id, toMin(timing.start), toMin(timing.end));
              const sequence = [
                ...(day?.stops ?? []).map((stop) => placed(stop.activityId, stop.start, stop.end)),
                added,
              ].sort((a, b) => a.start - b.start);
              const pos = sequence.indexOf(added);
              for (const k of [pos, pos + 1]) {
                const before = sequence[k - 1],
                  after = sequence[k];
                if (!before || !after) continue;
                const move = transfer(
                  before,
                  after.activity,
                  after.start,
                  PLAN_CONFIG,
                  timing.date,
                  dataset.movement,
                );
                if (move.gap >= 0 && move.gap < move.required)
                  reasons.push(
                    '일정 간격 ' +
                      move.gap +
                      '분으로 ' +
                      (move.minutes === null ? '계획상 이동 여유 ' : '확인된 이동시간 ') +
                      move.required +
                      '분을 확보할 수 없습니다.',
                  );
              }
            }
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
    if (!best || (!best.merit[0] && !(q.course && idsOf(best).length))) return [];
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
  const objectives = objectiveStatus(n, base ? idsOf(base) : [], !!base?.searchLimited, eligible);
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
  const discovery = !q.course && (!primaryMet || !plans.length)
    ? discoverExhibits(q, n, base ? idsOf(base) : [])
    : null;
  const pendingExternal = n.targets.find(
    (t) =>
      t.priority === 'must' &&
      checks.some(
        (c) =>
          c.id === t.refId &&
          c.program?.externalFee != null &&
          c.access.kind === 'conditional' &&
          c.access.confirmed &&
          !c.reasons.includes(blockedTimeNotice),
      ),
  );
  function nextAction() {
    if (trip.recommendedPlanId) return null;
    if (pendingExternal)
      return '주최자 승인과 별도로 외부 행사 티켓이 필요합니다. 구매한 경우 보유권을 입력하십시오.';
    if (unresolved.length) return unresolved[0]!.reason;
    if (!base?.pass && trip.decision.baseMissedGoals.length)
      return trip.decision.baseMissedGoals[0]!.reason;
    if (!n.fixed) {
      const unavailable = n.targets.find(
        (t) =>
          t.priority === 'must' &&
          !n.dates.some((d) => evaluateEligibility(byId.get(t.refId)!, n.brief(d), PLAN_CONFIG).eligible),
      );
      if (unavailable) {
        const a = byId.get(unavailable.refId)!;
        const timing = a.facts.timing;
        const date = timing.kind === 'fixed' ? n.dates.find((d) => d.date === timing.date) : undefined;
        if (date) return evaluateEligibility(a, n.brief(date), PLAN_CONFIG).reasons.join(' ');
      }
      if (rules.pendingMust.length) return rules.pendingMust[0]!.reason;
    }
    if (!primaryMet) {
      if (q.course && base && idsOf(base).length) {
        if (base.missedMust.length) return base.missedMust[0]!.reason;
        if (base.price.state === 'over-limit') return '입장 예산 상한을 확인하십시오.';
        if (!n.fixed) return '제안한 관람일을 확인하고 방문 날짜를 선택하십시오.';
        if (q.heldPass === 'unknown') return '보유 패스를 확인하면 입장비를 다시 계산합니다.';
        return courseReviewNotice(q);
      }
      if (
        q.mode === 'manual' &&
        q.primary.goal !== 'activities' &&
        !n.targets.some((t) => primaryIds.has(t.refId))
      )
        return '주목적에 맞는 활동을 직접 선택하거나 방문 목적을 수정하십시오.';
      if (!base?.pass && discovery && !discovery.outside && discovery.price.state === 'over-limit')
        return q.heldPass === 'unknown' ? '보유 패스를 확인하면 입장비를 다시 계산합니다.'
          : '관련 전시를 관람하는 데 필요한 입장비가 예산 상한을 초과합니다.';
      if (
        checks.some(
          (c) =>
            primaryIds.has(c.id) &&
            n.optionalTickets.has(c.id) &&
            c.timing.kind === 'fixed' &&
            selectedDays.map((d) => d.date).includes(c.timing.date),
        )
      )
        return '별도 유료 교육을 직접 선택하거나 다른 방문일을 확인하십시오.';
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
    course: q.course,
    discovery,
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
