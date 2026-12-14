import { it } from 'node:test';
import assert from 'node:assert/strict';
import { planCesRequest } from '../src/events/ces2027/firstPlan.js';
import type { CesRequest } from '../src/events/ces2027/request.js';
import { leadVisit, proposalSummary } from '../src/ui/recommendation.js';

function example(input: Partial<CesRequest> = {}) {
  const trip = planCesRequest({
    requestId: 'preview',
    registrationDate: '2026-12-14',
    heldPass: 'none',
    visitDays: [{ date: '2027-01-07' }],
    primary: { goal: 'integrate', products: ['audio'] },
    ...input,
  });
  const plan =
    trip.plans.find((p) => p.id === trip.recommendedPlanId) ??
    trip.plans.find((p) => p.id === trip.decision.previewPlanId) ??
    trip.plans[0]!;
  return { trip, plan, summary: proposalSummary(trip, plan) };
}

it('추천 요약은 첫 발표가 아니라 주목적에 맞는 실제 방문과 방문 시각을 참조합니다', () => {
  const { plan, summary } = example({
    primary: { goal: 'validate', products: ['vehicle-sensor'] },
    visitDays: [{ date: '2027-01-06', availStart: '10:30', availEnd: '12:30' }],
    targets: [{ kind: 'session', priority: 'nice', refId: 'session-ey-disposable-car' }],
  });
  const selected = leadVisit(plan).lead!;
  assert.equal(selected.number, 2);
  assert.equal(summary.title, 'dSPACE');
  assert.equal(summary.description, selected.evidence[0]!.source.text);
  assert.match(summary.location ?? '', /11:50.*4401/);
});
it('공동 배정 장소의 추천 제목과 제공 역할은 해당 기업의 근거로 연결합니다', () => {
  const { summary, plan } = example({
    heldPass: 'standard',
    excludedCompanies: ['0013000001KaLvDAAV', '0013A00001eZORvQAO'],
  });
  assert.match(summary.title, /Whispp/);
  const proof = leadVisit(plan).lead!.evidence.find(e => e.goal === 'integrate' && e.target === 'audio');
  assert.equal(summary.description, proof?.source.text);
  assert.match(summary.description, /WhisppWAVE.*안드로이드 개발 도구/);
  assert.match(summary.location ?? '', /60822/);
});
it('발표 중심 일정은 주제와 그 주제에 실제로 배정한 회차 수를 표시합니다', () => {
  const { summary, plan } = example({ primary: { goal: 'trends', topics: ['Robotics'] } });
  assert.match(summary.title, /로보틱스.*2건/);
  assert.match(summary.description, /11:00/);
  assert.equal(plan.objectives[0]!.activityIds.length, 2);
});
it('추가 목적만 충족한 결과를 주목적 기업 추천처럼 표시하지 않습니다', () => {
  const { trip, summary } = example({
    primary: { goal: 'distribute', products: ['physical-ai'], markets: ['미국'] },
    additional: [{ goal: 'integrate', products: ['charging'] }],
  });
  assert.ok(trip.additionalOnly);
  assert.equal(summary.status, '주목적 미충족');
  assert.match(summary.title, /추가 목적/);
});
it('방문일 미정과 가격 미확인, 예산 상한을 넘은 안을 구별합니다', () => {
  assert.equal(example({ visitDays: undefined }).summary.status, '방문일 제안');
  assert.equal(
    example({ primary: { goal: 'trends', topics: ['Food Tech'] } }).summary.status,
    '가격 확인 필요',
  );
  assert.equal(example({ budgetPolicy: 'limit', budgetUsd: 0 }).summary.status, '예산 상한 초과');
});
