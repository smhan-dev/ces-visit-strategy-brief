import { parentPort } from 'node:worker_threads';
import { courseLabels, planPrimaryStatus, reviewRequired } from '../src/api/contracts.ts';
import { planCesRequest } from '../dist/assets/js/events/ces2027/firstPlan.js';
import { toHHMM } from '../dist/assets/js/engine/time.js';
import { CES_COMPANY_CATALOG } from '../dist/assets/js/events/ces2027/companyCatalog.js';

import { safeHttpsUrl } from '../dist/assets/js/engine/exhibitors.js';
import { CES_DATASET } from '../dist/assets/js/events/ces2027/program.js';
import { goals } from './plans.mjs';

function publicSources(sources) {
  return sources.flatMap(({ label, url }) => {
    const publicUrl = safeHttpsUrl(url);
    return publicUrl ? [{ label, url: publicUrl }] : [];
  });
}
function selectedPlan(q, optionId) {
  const trip = planCesRequest(q);
  const p = trip.plans.find((p) => p.id === optionId);
  if (!p?.pass) return null;
  const names = new Map(CES_COMPANY_CATALOG.registrations.map((c) => [c.id, c.name]));
  return {
    optionId: p.id,
    review: reviewRequired(trip, p),
    label: p.label,
    purpose: [q.primary, ...(q.additional ?? [])].map((g) => goals[g.goal]).join(' · '),
    ...(q.course ? { course: q.course, courseLabel: courseLabels[q.course] } : {}),
    requestId: q.requestId,
    release: trip.version,
    recommendedPlanId: trip.recommendedPlanId,
    recommendationState: trip.recommendationState,
    primaryStatus: planPrimaryStatus(p),
    pendingTrackIds: p.pass.pendingTrackIds ?? [],
    externalTickets: trip.externalTickets.map((ticket) => {
      const facts = CES_DATASET.activities.find((activity) => activity.id === ticket.activityId)?.facts;
      return {
        ...ticket,
        sources: publicSources(facts?.sources ?? []),
        checked: facts?.verifiedAt,
      };
    }),
    externalConflicts: p.externalConflicts,
    withExternal: p.withExternal,
    ledger: trip.version.ledger,
    rules: trip.version.rules,
    registrationDate: trip.registrationDate,
    price: p.price,
    budget: trip.decision.budgetUsd,
    limit: trip.decision.limit,
    stops: p.days.flatMap((day) =>
      day.stops.map((s) => {
        const companies = s.companyIds
          .map((c) => names.get(c))
          .filter((name) => name && !s.title.includes(name));
        return {
          activityId: s.activityId,
          ...(q.course && s.courseReason ? { courseReason: s.courseReason } : {}),
          occurrenceId: s.occurrenceId,
          companyIds: s.companyIds,
          evidence: s.evidence.map((entry) => ({
            ...entry,
            source: { ...entry.source, source: safeHttpsUrl(entry.source.source) ?? undefined },
          })),
          mismatch: s.mismatch,
          date: day.date,
          start: toHHMM(s.start),
          end: toHHMM(s.end),
          timeKind: s.timeKind,
          title: [...companies, s.title].join(' · '),
          admission: trip.checks.find((c) => c.id === s.activityId)?.program?.admission ??
            (s.occurrenceId
              ? CES_DATASET.activities.find((activity) => activity.id === s.activityId)?.facts.program?.admission ??
                '입장 조건 확인 필요'
              : '공개 전시 구역'),
          place:
            s.place.official || [s.place.building, s.place.floor, s.place.booth].filter(Boolean).join(' · '),
          questions: s.evidence.length ? s.evidence.map((e) => e.question) : [s.question],
          travelUnknown: s.movement?.status === 'unknown',
          sources: publicSources(s.sources),
          checked: s.checked,
        };
      }),
    ),
    warnings: [
      ...new Set([
        ...p.review,
        ...(p.pass.pendingTrackIds?.length ? ['유료 회차와 판매 상품의 연결을 확인해야 합니다.'] : []),
        ...p.days.flatMap((d) => d.stops.flatMap((s) => (s.mismatch ? [s.mismatch] : []))),
        ...trip.pendingChecks.map((c) => c.reason),
        ...p.missedMust.map((m) => m.reason),
        ...p.days.flatMap((d) => d.stops.flatMap((s) => (s.meetingNote ? [s.meetingNote] : []))),
      ]),
    ],
  };
}
parentPort.on('message', ({ request, optionId }) => {
  try {
    const snapshot = selectedPlan(request, optionId);
    parentPort.postMessage(snapshot ? { snapshot } : { stale: true });
  } catch (error) {
    if (!(error instanceof RangeError || error instanceof TypeError)) throw error;
    parentPort.postMessage({ invalid: true });
  }
});
