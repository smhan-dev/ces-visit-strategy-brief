import assert from 'node:assert/strict';
import { it } from 'node:test';
import { EXAMPLE_HANBIT } from '../src/data/examples.js';
import { planCesTrip, planCesVisit, type CesTripBrief } from '../src/events/ces2027/plan.js';
import { planEvent } from '../src/headless/index.js';
import { ces2027TripPlanner } from '../src/events/ces2027/headless.js';
import type { Target } from '../src/engine/types.js';

const target = (refId: string, kind: Target['kind'] = 'session'): Target => ({ refId, kind, priority: 'must' });
const ey = 'session-ey-disposable-car',
  booth = 'booth-sonatus';
const input: CesTripBrief = {
  ...EXAMPLE_HANBIT,
  registrationDate: '2026-12-08',
  budgetUsd: 350,
  budgetPolicy: 'limit',
  interests: [],
  targets: [target(ey), target(booth, 'booth')],
  visitDays: [
    { date: '2027-01-06', availStart: '11:00', availEnd: '11:40' },
    { date: '2027-01-07', availStart: '10:30', availEnd: '10:55' },
  ],
};
const run = (b: CesTripBrief) => planEvent(ces2027TripPlanner, { editionId: 'ces-2027', brief: b });

it('첫날 발표와 충돌하는 필수 부스를 둘째 날에 배치하고 출장 전체 Standard는 한 번만 청구합니다', () => {
  const result = run(input);
  assert.equal(result.recommendedPlanId, 'standard');
  const plan = result.plans.find((p) => p.id === result.recommendedPlanId)!;
  assert.deepEqual(
    plan.days.map((d) => d.activityIds),
    [[ey], [booth]],
  );
  assert.deepEqual(
    plan.days.map((d) => d.stops.map((s) => [s.start, s.end])),
    [[[660, 700]], [[630, 655]]],
  );
  assert.deepEqual(plan.missedMust, []);
  assert.equal(plan.price.confirmedUpper, 350);
  assert.deepEqual(
    plan.pass!.options.map((o) => o.id),
    ['standard'],
  );
  assert.deepEqual(planCesVisit({ ...input, visitDays: [...input.visitDays].reverse() }), result);
  assert.equal(run({ ...input, heldPass: 'standard', budgetUsd: 0 }).plans[0]!.price.confirmedUpper, 0);
  assert.equal(run({ ...input, budgetUsd: 348 }).recommendedPlanId, null);
});

it('서로 다른 날의 트랙 3개를 모으면 Premium만 세 필수를 충족하며 2트랙 안의 미확인 금액을 보존합니다', () => {
  const b: CesTripBrief = {
    ...input,
    budgetUsd: null,
    targets: [target('session-sdv-scale'), target('session-vehicle-data-value'), target('CES27-8e2bc83576d41861')],
    visitDays: [input.visitDays[0]!, { date: '2027-01-07', availStart: '11:00', availEnd: '15:40' }],
  };
  const result = run(b);
  const premium = result.plans.find((p) => p.id === 'premium')!;
  const tracks = result.plans.find((p) => p.id === 'tracks')!;
  assert.equal(result.recommendedPlanId, 'premium');
  assert.deepEqual(premium.missedMust, []);
  assert.equal(premium.price.confirmedUpper, 1750);
  assert.equal(tracks.missedMust.length, 1);
  assert.equal(tracks.pass!.trackIds.length, 2);
  assert.equal(tracks.price.unknown.length, 2);
  const capped = run({ ...b, budgetUsd: 350, budgetPolicy: 'limit' });
  assert.equal(capped.plans.find((p) => p.id === 'premium')!.price.state, 'over-limit');
  assert.notEqual(capped.recommendedPlanId, 'premium');
});

it('별도 교육 티켓은 선택된 회차만 계산하고, 다른 회차 소유권으로 대체하지 않습니다', () => {
  const ticket = 'CES27-4fa390b2900577d4';
  const b: CesTripBrief = {
    ...input,
    targets: [target(ey), target(ticket)],
    budgetUsd: null,
    visitDays: [input.visitDays[0]!, { date: '2027-01-09', availStart: '09:00', availEnd: '12:00' }],
  };
  for (const [ownedTickets, expected] of [
    [[], 845],
    [['CES27-6ac5bb8acc6a53b9'], 845],
    [[ticket], 350],
  ] as const) {
    const p = run({ ...b, ownedTickets: [...ownedTickets] }).plans[0]!;
    assert.deepEqual(p.missedMust, []);
    assert.equal(p.price.confirmedUpper, expected);
    assert.equal(p.pass!.options[0]!.tickets?.length ?? 0, Number(expected === 845));
    assert.deepEqual(
      p.separateTickets.map((t) => [t.activityId, t.date, t.additional]),
      [[ticket, '2027-01-09', expected - 350]],
    );
  }
});

it('하루 의뢰와 같은 날짜 한 개를 지정한 의뢰의 일정과 구매 견적은 기존 엔진과 같습니다', () => {
  const b = { ...EXAMPLE_HANBIT, ...input.visitDays[0]!, targets: input.targets };
  const old = planCesVisit(b);
  const trip = planCesTrip(b);
  assert.deepEqual(trip, planCesTrip({ ...b, visitDays: [input.visitDays[0]!] }));
  for (const original of old.passPlans.plans) {
    const p = trip.plans.find((p) => p.id === original.id)!;
    assert.deepEqual(p.days[0]!.stops, original.option?.stops ?? []);
    assert.deepEqual(p.pass, original.option?.pass ?? null);
    assert.deepEqual(p.price, original.price);
  }
  for (const visitDays of [
    [],
    [input.visitDays[0]!, input.visitDays[0]!],
    [{ ...input.visitDays[0]!, availEnd: '09:00' }],
  ])
    assert.throws(() => run({ ...input, visitDays }));
});

it('기존 탭 저장본과 날짜별 저장본을 복원하고 잘못된 날짜 행을 지목합니다', async () => {
  const { sanitizeDraft } = await import('../src/store.js');
  const { briefToDraft } = await import('../src/engine/validate.js');
  const { planCesTripFromDraft } = await import('../src/events/ces2027/trip.js');
  const draft = briefToDraft({ ...EXAMPLE_HANBIT, ...input.visitDays[0]!, targets: input.targets });
  assert.deepEqual(
    planCesTripFromDraft(sanitizeDraft(draft)).trip,
    planCesTrip({ ...EXAMPLE_HANBIT, ...input.visitDays[0]!, targets: input.targets }),
  );
  const saved = JSON.stringify({ ...draft, visitDays: input.visitDays, date: '' });
  const restored = planCesTripFromDraft(sanitizeDraft(JSON.parse(saved)));
  assert.deepEqual(restored.errors, []);
  assert.deepEqual(
    restored.trip!.plans[0]!.days.map((d) => d.activityIds),
    [[ey], [booth]],
  );
  const invalid = planCesTripFromDraft(sanitizeDraft({ ...draft, visitDays: [input.visitDays[0], null] }));
  assert.equal(invalid.trip, null);
  assert.ok(invalid.errors.some((e) => e.dayIndex === 1 && e.field === 'date'));
});

it('상한 350달러에서 무료 회차를 담는 출장 대안과 유료 트랙 교체안을 별도 ID와 견적으로 반환합니다', () => {
  const r = run({
    ...input,
    targets: [
      target(booth, 'booth'),
      { ...target(ey), priority: 'nice' },
      { ...target('session-sdv-scale'), priority: 'nice' },
    ],
  });
  const paid = r.plans.find((p) => p.id === 'tracks')!;
  const free = r.plans.find((p) => p.id === 'tracks/within-limit')!;
  assert.ok(paid.days[0]!.activityIds.includes('session-sdv-scale'));
  assert.equal(paid.price.state, 'over-limit');
  assert.deepEqual(
    free.days.map((d) => d.activityIds),
    [[ey], [booth]],
  );
  assert.equal(free.price.confirmedUpper, 350);
  assert.equal(free.price.state, 'confirmed');
  assert.deepEqual(free.pass!.trackIds, []);
  assert.ok(r.recommendedPlanId);
});

it('트랙만 추가하는 금액이 미확인일 때 같은 필수 목표를 담은 Premium이 더 저렴하다고 단정하지 않습니다', () => {
  const r = run({ ...input, budgetUsd: null, targets: [target('session-sdv-scale'), target(booth, 'booth')] });
  assert.equal(r.recommendationState, 'check-price');
  assert.equal(r.recommendedPlanId, null);
  assert.equal(r.plans.find((p) => p.id === 'tracks')!.missedMust.length, 0);
});
