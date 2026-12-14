import assert from 'node:assert/strict';
import { it } from 'node:test';
import { EXAMPLE_HANBIT } from '../src/data/examples.js';
import type { Brief, Target } from '../src/engine/types.js';
import { planCesTrip, planCesVisit } from '../src/events/ces2027/plan.js';
import { CES_DATASET } from '../src/events/ces2027/program.js';
import { compareCesDraft } from '../src/events/ces2027/trip.js';
import { briefToDraft } from '../src/engine/validate.js';

const must = (refId: string, kind: Target['kind'] = 'session'): Target => ({ kind, refId, priority: 'must' });
const booth = must('booth-dspace', 'booth');
const sdv = must('session-sdv-scale');
const ey = must('session-ey-disposable-car');
const base: Brief = {
  ...EXAMPLE_HANBIT,
  productCategory: 'vehicle-sensor',
  productName: '차량용 센서',
  targets: [booth, sdv],
  interests: [],
  registrationDate: '2026-12-08',
  budgetPolicy: 'limit',
  budgetUsd: 2000,
  availStart: '10:30',
  availEnd: '12:30',
};
const emptyDay = { date: '2027-01-09' as const, availStart: '00:00', availEnd: '00:01' };

it('상한 2천 달러에서 가격 미확인 대안을 유지하고 상한 1천 달러에서는 추가금 허용액을 계산합니다', () => {
  for (const [budgetUsd, breakEven, maxAdditional] of [
    [2000, 1400, 1650],
    [1000, null, 650],
  ] as const) {
    const request = { ...base, budgetUsd };
    const r = planCesTrip(request);
    assert.equal(r.recommendedPlanId, null);
    assert.equal(r.recommendationState, 'check-price');
    assert.ok(r.decision.compareIds.includes('tracks'));
    assert.ok(r.decision.unknownFees.some((x) => x.includes('Connect2Car')));
    assert.equal(r.decision.priceChecks[0]!.maxAdditional, maxAdditional);
    assert.equal(r.decision.priceChecks[0]!.breakEven, breakEven);
    assert.deepEqual(r.decision.confirmedIds, budgetUsd === 2000 ? ['premium'] : []);
  }
  const soft = planCesTrip({ ...base, targets: [booth], budgetPolicy: 'target', budgetUsd: 300 });
  assert.equal(soft.decision.fullWithinBudget, false);
  assert.equal(soft.plans[0]!.price.state, 'over-target');
});

it('충돌하는 필수 회차는 날짜 수나 보유권과 관계없이 각각 살릴 수 있습니다', () => {
  for (const heldPass of ['none', 'premium'] as const) {
    const input = { ...base, budgetUsd: null, heldPass, targets: [ey, sdv] };
    const one = planCesTrip(input);
    for (const r of [one, planCesTrip({ ...input, visitDays: [input, emptyDay] })]) {
      assert.equal(r.recommendedPlanId, null);
      for (const t of [ey, sdv]) assert.ok(r.plans.some((p) => p.days[0]!.activityIds.includes(t.refId)));
      assert.ok(r.plans.every((p) => p.days[0]!.activityIds.length === 1));
    }
  }
});

it('기존의 12개 제한 밖 오후 활동을 보존하고 검토 범위를 알립니다', () => {
  const targets = [
    '03268195c13f7666',
    '0a4b219a97ba23bb',
    '25206967f8d88d71',
    '367e87f8a8bd7545',
    '3b41b903ab8c73b9',
    '3c28f0ac44d0a55f',
    '56ff667892dfa403',
    '604d76b68a3a8536',
    '6425a7c55377a6a0',
    '6829606e7c08ff57',
    '74327fb23e2a1951',
    '7b98dd600d99cda3',
    'ec1ed2b05a891ec8',
  ].map((id) => must('CES27-' + id));
  const input = { ...base, targets, availStart: '08:00', availEnd: '17:00' };
  const single = planCesTrip(input).plans[0]!;
  const extended = planCesTrip({ ...input, visitDays: [emptyDay, input] }).plans[0]!;
  assert.equal(single.searchLimited, true);
  assert.ok(single.days[0]!.activityIds.includes(targets.at(-1)!.refId));
  assert.deepEqual(extended.days[0]!.activityIds, single.days[0]!.activityIds);
  assert.equal(extended.days[1]!.activityIds.length, 0);
});

it('부스와 면담 준비는 각각 일정 및 별도 확인 목록에 한 번씩 표시합니다', () => {
  const input = { ...base, targets: [booth], companyVisits: ['0013A00001eXqrVQAS/meeting'] };
  const result = compareCesDraft(briefToDraft(input))!;
  assert.equal(result.trip.pendingChecks.length, 1);
  assert.match(result.trip.pendingChecks[0]!.reason, /dSPACE/);
  assert.deepEqual(result.trip.plans[0]!.missedMust, []);
  assert.equal(result.trip.recommendedPlanId, 'standard');
  assert.equal(result.trip.plans[0]!.days[0]!.stops, result.day!.passPlans.plans[0]!.option!.stops);
});

it('입장 불가 및 제외 설정은 하루·여러 날의 일정에 동일하게 적용됩니다', () => {
  for (const fields of [{ deniedAccess: [sdv.refId] }, { excludedSessions: [sdv.refId] }]) {
    const input = { ...base, ...fields };
    for (const r of [
      planCesTrip(input),
      planCesTrip({ ...input, visitDays: [input, { ...input, date: '2027-01-07' }] }),
    ]) {
      assert.ok(r.plans.every((p) => p.days.every((day) => !day.activityIds.includes(sdv.refId))));
      assert.ok(r.plans.every((p) => p.missedMust.some((m) => m.id === sdv.refId)));
    }
  }
});

it('외부 행사 티켓은 시간이 겹칠 때만 별도 합계에 포함하며 이미 구매했으면 차감합니다', () => {
  const event = CES_DATASET.activities.find((a) => a.facts.program?.externalFee === 100)!;
  const request: Brief = {
    ...base,
    date: '2027-01-07',
    availEnd: '22:00',
    budgetUsd: 400,
    targets: [booth, must(event.id)],
    confirmedAccess: [event.id],
  };
  const trip = planCesTrip(request);
  assert.equal(trip.plans[0]!.price.knownLower, 350);
  assert.equal(trip.plans[0]!.withExternal!.knownLower, 450);
  assert.equal(trip.plans[0]!.withExternal!.state, 'over-limit');
  assert.equal(planCesTrip({ ...request, ownedTickets: [event.id] }).plans[0]!.withExternal, null);
  const early = { ...request, availEnd: '11:30' };
  assert.equal(planCesVisit(early).requestedPasses.groups[0]!.lower, 350);
  assert.equal(planCesTrip(early).externalTickets.length, 0);
});
