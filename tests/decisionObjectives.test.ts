import assert from 'node:assert/strict';
import { it } from 'node:test';
import { EXAMPLE_HANBIT } from '../src/data/examples.js';
import { matchObjectives } from '../src/events/ces2027/objectives.js';
import { planCesTrip } from '../src/events/ces2027/trip.js';
it('필수 발표를 놓치는 Standard를 가격 확인 대상에서 제외합니다', () => {
  const trip = planCesTrip({
    ...EXAMPLE_HANBIT,
    budgetUsd: null,
    registrationDate: '2026-12-08',
    targets: [
      { kind: 'session', refId: 'session-sdv-scale', priority: 'must' },
      { kind: 'booth', refId: 'booth-sonatus', priority: 'must' },
    ],
  });
  assert.equal(trip.recommendationState, 'check-price');
  assert.deepEqual(trip.decision.compareIds, ['premium', 'tracks']);
  assert.ok(trip.decision.unknownFees.some((t) => t.includes('Connect2Car')));
});
it('여러 시장을 유통 목적에서만 검토하고 주문한 우선순위와 개별 근거를 보존합니다', () => {
  const r = matchObjectives({
    ...EXAMPLE_HANBIT,
    productCategory: 'vehicle-sensor',
    counterpart: 'validation-partner',
    additionalObjectives: [
      {
        productCategory: 'food-analysis',
        productName: '식품 검사기',
        counterpart: 'distributor',
        salesMarket: '미국, 일본',
        nextStep: 'sample-supply',
        note: '',
      },
    ],
  });
  assert.deepEqual(
    r.groups.map((g) => g.matches.map((m) => m.market)),
    [[undefined], ['미국', '일본']],
  );
  assert.ok(r.groups[0]!.matches[0]!.priority.some((c) => c.company.name === 'dSPACE'));
  assert.ok(
    r.groups[1]!.matches.every((m) =>
      m.conditional.some((c) => c.missing.some((reason) => reason.includes(m.market!))),
    ),
  );
});

it('예산 상한 때문에 필수 발표를 빠뜨린 안을 전체 충족으로 표시하지 않습니다', () => {
  const trip = planCesTrip({
    ...EXAMPLE_HANBIT,
    registrationDate: '2026-12-08',
    budgetUsd: 349,
    budgetPolicy: 'limit',
    targets: [
      { kind: 'session', refId: 'session-sdv-scale', priority: 'must' },
      { kind: 'booth', refId: 'booth-sonatus', priority: 'must' },
    ],
  });
  assert.equal(trip.decision.fullWithinBudget, false);
  assert.ok(trip.decision.baseMissedGoals.some((g) => g.id === 'session-sdv-scale'));
  assert.ok(trip.decision.fullPlanIds.includes('premium'));
  assert.equal(trip.recommendationState, 'partial');
  assert.equal(trip.recommendedPlanId, null);
  assert.ok(trip.plans.find((p) => p.id === trip.decision.previewPlanId)?.missedMust.length);
});

it('주력 목적을 교체하면 근거가 확인된 두 기업의 추천 순서가 바뀝니다', () => {
  const sensor = {
    productCategory: 'vehicle-sensor',
    productName: '차량용 센서',
    counterpart: 'validation-partner',
    salesMarket: '',
    nextStep: 'demo',
    note: '',
  } as const;
  const optics = {
    ...sensor,
    productCategory: 'food-analysis',
    productName: '식품 검사기',
    counterpart: 'integration-partner',
  } as const;
  const ordering = (a: typeof sensor | typeof optics, b: typeof sensor | typeof optics) =>
    matchObjectives({ ...EXAMPLE_HANBIT, ...a, additionalObjectives: [b] }).companyMatches.priority.map(
      (c) => c.company.name,
    );
  assert.deepEqual(ordering(sensor, optics).slice(0, 2), ['dSPACE', 'MantiSpectra BV']);
  assert.deepEqual(ordering(optics, sensor).slice(0, 2), ['MantiSpectra BV', 'dSPACE']);
});
