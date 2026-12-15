import assert from 'node:assert/strict';
import { it } from 'node:test';
import { cesVersion, planCesRequest, type CesRequest } from '../src/events/ces2027/headless.js';
import { programRows } from '../src/events/ces2027/programFacts.js';
import { productFor } from '../src/events/ces2027/program.js';
import { reviewRequired } from '../src/api/contracts.js';

const date = '2027-01-07';
const six = { date: '2027-01-06' } as const;
const nine = { date: '2027-01-09' } as const;
const audio = { goal: 'integrate' as const, products: ['audio'] };
const direct = { goal: 'activities' } as const;
const base: CesRequest = {
  requestId: 'review',
  registrationDate: '2026-12-14',
  version: cesVersion,
  visitDays: [{ date }],
  heldPass: 'none',
  primary: audio,
};
const run = (q: Partial<CesRequest>) => planCesRequest({ ...base, ...q });
const topic = (...topics: string[]) => ({ goal: 'trends' as const, topics });
const talk = (refId: string, priority: 'must' | 'nice' = 'must') => ({
  kind: 'session' as const,
  refId,
  priority,
});
const booth = (refId: string) => ({ kind: 'booth' as const, refId, priority: 'must' as const });
const am = 'CES27-3f5258f49d1b02b4',
  pm = 'CES27-4bf36f3305955d0a',
  ey = 'CES27-8176850d9f6fa016',
  sdv = 'CES27-74f11a6f24778434';
function recommended(t: ReturnType<typeof run>) {
  const p = t.plans.find((p) => p.id === t.recommendedPlanId);
  assert.ok(p?.selectable);
  return p;
}
it('같은 호실에서 오전·오후 발표를 보존하고 다른 주제로 필수 도착을 방해하지 않습니다', () => {
  for (const priority of ['must', 'nice'] as const) {
    const p = recommended(run({ primary: topic('Robotics'), targets: [talk(am, priority), talk(pm)] }));
    assert.deepEqual(p.days[0]!.activityIds, [am, pm]);
    assert.equal(p.days[0]!.stops[1]!.movement?.minutes, 0);
  }
  const t = run({ primary: topic('Robotics', 'Artificial Intelligence'), targets: [talk(pm)] });
  assert.ok(recommended(t).days[0]!.activityIds.includes(pm));
});
it('별도 교육은 선택 또는 기구매한 경우에만 배정합니다', () => {
  const primary = topic('Artificial Intelligence');
  for (const heldPass of ['none', 'standard', 'premium'] as const) {
    for (const budgetPreference of ['basic', 'flexible'] as const) {
      const t = run({ primary, visitDays: [nine], heldPass, budgetPreference });
      assert.equal(t.recommendedPlanId, null);
      assert.match(t.nextAction!, /교육/);
      assert.ok(t.checks.some((c) => c.reasons.some((text) => text.includes('교육'))));
      const m = run({ primary, visitDays: [{ date }, nine], heldPass, budgetPreference });
      assert.ok(m.plans.every((p) => !p.separateTickets.length));
    }
  }
  const owned = run({
    primary,
    visitDays: [nine],
    heldPass: 'standard',
    ownedTickets: ['CES27-4fa390b2900577d4'],
  });
  assert.equal(recommended(owned).price.confirmedUpper, 0);
});
it('대표단 할인액과 정가를 함께 제공하고 조건부 초과액을 단정하지 않습니다', () => {
  for (const budgetPolicy of ['target', 'limit'] as const) {
    const p = recommended(run({ delegation: 'secured', budgetPolicy, budgetUsd: 350 }));
    assert.equal(p.price.knownLower, 0);
    assert.equal(p.price.confirmedUpper, 350);
  }
  assert.equal(recommended(run({ delegation: 'secured' })).price.confirmedUpper, 350);
  const p = run({ delegation: 'secured', budgetPolicy: 'limit', budgetUsd: 349 }).plans[0]!;
  assert.equal(p.overBy, null);
  assert.equal(p.publicOverBy, 1);
  const soft = recommended(run({ delegation: 'secured', budgetPolicy: 'target', budgetUsd: 349 }));
  assert.equal(soft.price.state, 'over-target');
  assert.equal(soft.publicOverBy, 1);
  assert.ok(!p.selectable);
});
it('수동 일정은 직접 담은 발표만 배치하고 자동 모드에서는 주목적을 보존합니다', () => {
  const t = run({ mode: 'manual', visitDays: [six], targets: [talk(ey)] });
  assert.equal(t.primaryStatus, 'unmet');
  assert.equal(t.recommendedPlanId, null);
  const p = t.plans.find(({ id }) => id === t.decision.previewPlanId)!;
  assert.ok(reviewRequired(t, p) && !p.selectable);
  assert.deepEqual(p.days[0]!.activityIds, ['session-ey-disposable-car']);
  assert.ok(p.days[0]!.stops[0]!.mismatch);
  const chosen = run({ mode: 'manual', primary: direct, visitDays: [six], targets: [talk(ey)] });
  const chosenPass = recommended(chosen);
  assert.ok(!reviewRequired(chosen, chosenPass));
  assert.deepEqual(chosenPass.days[0]!.activityIds, p.days[0]!.activityIds);
  assert.equal(chosenPass.price.confirmedUpper, 350);
  const paid = run({
    visitDays: [six],
    primary: { goal: 'validate', products: ['vehicle-sensor'] },
    targets: [talk(sdv, 'nice')],
    budgetPreference: 'basic',
  });
  assert.equal(paid.recommendationState, 'check-price');
});
it('후보가 많을 때도 활동 유형과 다른 시각을 보존합니다', () => {
  const t = run({
    primary: { ...topic('Health'), categories: ['1|198'] },
    preference: 'booth',
    density: 'variety',
  });
  assert.ok(recommended(t).days[0]!.stops.filter((s) => s.place.booth).length >= 3);
  const q = run({
    primary: { goal: 'explore', products: ['quantum'] },
    density: 'highlights',
    preference: 'balanced',
  });
  const stops = recommended(q).days[0]!.stops;
  assert.ok(stops.some((s) => s.place.booth) && stops.some((s) => s.occurrenceId));
  assert.equal(recommended(run({})).preferenceReason, null);
  for (const [name, days] of [
    ['Artificial Intelligence', [5, 6, 7, 8]],
    ['Investment & Venture Capital', [8]],
    ['Marketing & Advertising', [6]],
  ] as const) {
    for (const n of days) {
      const r = run({
        primary: topic(name),
        visitDays: [{ date: `2027-01-0${n}` }],
        heldPass: 'premium',
        density: 'variety',
      });
      assert.equal(recommended(r).days[0]!.stops.length, 5);
    }
  }
});
it('유료 상품명의 별칭 중복·미연결·만료된 판매 구간을 검증합니다', () => {
  assert.throws(() => run({ registrationDate: '2026-11-01' }));
  const r = run({
    primary: direct,
    heldPass: 'standard',
    ownedTracks: [
      'connect2car',
      'Connect2Car: Connected Vehicle Intelligence',
      'Vehicle Tech and Advanced Mobility',
    ],
    visitDays: [six],
    targets: [talk(sdv)],
  });
  assert.equal(recommended(r).price.confirmedUpper, 0);
  const sh = programRows.find((r) => r.track === 'Smart Home')!;
  assert.throws(() => productFor({ ...sh, trackProduct: 'unknown' }));
  assert.throws(() => productFor({ ...sh, trackProduct: 'Health' }));
  const p = run({
    primary: direct,
    visitDays: [six],
    targets: [talk(sh.id)],
    budgetPolicy: 'limit',
    budgetUsd: 350,
  }).plans.find((p) => p.id === 'tracks')!;
  assert.equal(p.price.state, 'over-limit');
  assert.equal(p.overBy, null);
});
it('일반 분야에서 미디어 전용 자동 주제를 제외하고 날짜와 검색 제한을 구별합니다', () => {
  const s = run({
    primary: { goal: 'trends', useSector: true, business: { sector: 'S02', item: 'P028', roles: ['R03'] } },
  });
  assert.ok(!s.goals.some((g) => g.target === 'Audio'));
  const r = run({ primary: topic('Artificial Intelligence', 'Food Tech'), visitDays: [six] });
  assert.equal(r.objectives.find((o) => o.target === 'Food Tech')!.status, 'unplaced');
  const dates = run({
    primary: { goal: 'validate', products: ['vehicle-sensor'] },
    visitDays: undefined,
    desiredDays: 2,
  });
  assert.deepEqual(dates.suggestedDates.flatMap((d) => d.dates).sort(), [
    '2027-01-06',
    '2027-01-07',
    '2027-01-08',
    '2027-01-09',
  ]);
  assert.match(run({ visitDays: undefined, targets: [talk('CES27-884dc9b8ed0ea0fc')] }).nextAction!, /초청/);
});
it('기업별 선택과 물리 부스 복원, 제외 기업의 근거를 구별합니다', () => {
  const id = '001Pp00000cRQrnIAG',
    shared = booth('ces27-exhibit-M-1-62100');
  const first = recommended(run({ primary: direct, targets: [booth('ces27/' + id + '/M/1/62100')] })).days[0]!
    .stops[0]!;
  assert.deepEqual(first.companyIds, [id]);
  assert.equal(first.evidence[0]!.companyId, id);
  const restored = recommended(
    run({ primary: direct, targets: [shared], excludedCompanies: ['ces-2027/' + id] }),
  ).days[0]!.stops[0]!;
  assert.ok(restored.companyIds.length > 0 && !restored.companyIds.includes(id));
  assert.equal(restored.evidence.length, restored.companyIds.length);
  assert.throws(() => run({ excludedCompanies: ['unknown'] }));
  assert.throws(() => run({ version: undefined, targets: [booth('booth-dspace')] }));
  assert.throws(() =>
    run({ excludedCompanies: [id], targets: [{ kind: 'meeting', refId: id, priority: 'must' }] }),
  );
});
it('외부 입장권과 승인, 참석 시간, 이동 여유를 독립 판정합니다', () => {
  const id = 'CES27-2365a195cf12e640';
  const booked = {
    primary: direct,
    targets: [talk(id), talk(pm, 'nice')],
    confirmedAccess: [id],
    ownedTickets: [id],
  };
  const only = recommended(run(booked));
  assert.equal(only.price.confirmedUpper, 0);
  assert.deepEqual(only.days[0]!.activityIds, [id]);
  const short = recommended(
    run({ ...booked, externalWindows: [{ activityId: id, start: '13:00', end: '14:00' }] }),
  );
  assert.deepEqual(short.days[0]!.activityIds, [id, pm]);
  assert.equal(short.price.confirmedUpper, 350);
  const pending = run({ primary: direct, targets: [talk(pm), talk(id, 'nice')] }).plans[0]!;
  assert.equal(pending.withExternal, null);
  assert.deepEqual(pending.externalConflicts[0]!.overlaps, [pm]);
  const conflict = run({
    primary: direct,
    visitDays: [six],
    targets: [talk('session-ai-factory', 'nice'), talk(sdv, 'nice')],
  }).plans.find((p) => p.id === 'premium')!;
  assert.match(conflict.omitted[0]!.reasons.join(' '), /20분.*30분/);
});

it('수동 공동관의 목적 충족과 근거는 직접 지정한 기업 범위에서만 계산합니다', () => {
  const leyden = '0014V00003NBBl1QAH';
  const legato = '001Pp00002UPafVIAT';
  const company = (id: string) => booth('ces27/' + id + '/M/1/62100');
  const shared = booth('ces27-exhibit-M-1-62100');
  const manual = (targets: ReturnType<typeof booth>[], excludedCompanies: string[] = []) =>
    run({ mode: 'manual', primary: audio, targets, excludedCompanies });

  const only = manual([company(leyden)]);
  assert.equal(only.primaryStatus, 'unmet');
  assert.deepEqual(
    only.companyVisits.filter((v) => v.activityId === shared.refId).map((v) => v.companyId),
    [leyden],
  );
  assert.equal(only.objectives[0]!.status, 'unplaced');
  for (const p of only.plans) {
    assert.deepEqual(p.objectives[0]!.activityIds, []);
    const stop = p.days[0]!.stops[0]!;
    assert.deepEqual(stop.companyIds, [leyden]);
    assert.deepEqual(
      stop.evidence.map((e) => [e.companyId, e.goal]),
      [[leyden, 'activities']],
    );
    assert.ok(stop.mismatch);
    assert.ok(!stop.reasons.includes(only.goals[0]!.note));
  }
  assert.equal(only.recommendedPlanId, null);
  assert.equal(only.plans.find(({ id }) => id === only.decision.previewPlanId)?.selectable, false);
  assert.equal(manual([company(legato)]).primaryStatus, 'covered');
  for (const targets of [[company(legato), company(leyden)], [company(leyden), company(legato)], [shared]]) {
    const t = manual(targets);
    const stops = recommended(t).days[0]!.stops;
    assert.equal(stops.length, 1);
    assert.ok(stops[0]!.companyIds.includes(legato) && stops[0]!.companyIds.includes(leyden));
    assert.equal(t.primaryStatus, 'covered');
    assert.equal(stops[0]!.mismatch, null);
  }
  assert.equal(manual([shared], [legato]).primaryStatus, 'unmet');
  const mixed = run({
    mode: 'manual',
    primary: audio,
    additional: [{ goal: 'explore', products: ['battery'] }],
    targets: [company(leyden)],
    visitDays: [six, { date }],
  });
  assert.equal(mixed.primaryStatus, 'unmet');
  assert.ok(mixed.additionalOnly);
  assert.equal(mixed.recommendedPlanId, null);
  assert.deepEqual(
    mixed.plans.find(({ id }) => id === mixed.decision.previewPlanId)!.days
      .flatMap((d) => d.stops.map((s) => s.companyIds)),
    [[leyden]],
  );
});

it('오후 필수 도착이 불확실해도 오전 주목적 부스의 방문 기회를 검토안에 보존합니다', () => {
  const last = 'CES27-6feffd08e114d939';
  const r = run({ visitDays: [{ date, availStart: '09:00', availEnd: '17:00' }], targets: [talk(last)] });
  assert.equal(r.primaryStatus, 'covered');
  assert.equal(r.recommendedPlanId, null);
  const p = r.plans.find((p) => p.id === r.decision.previewPlanId)!;
  assert.ok(!p.selectable);
  assert.ok(p.days[0]!.stops.some((s) => s.place.booth && s.end <= 960));
  assert.equal(p.days[0]!.stops.at(-1)!.activityId, last);
  assert.match(p.blockers.join(' '), /이동시간/);
});

it('동일한 구체적 무대는 이동이 없고 넓은 전시 구역은 장소 동일성을 보장하지 않습니다', async () => {
  const { specificVenue } = await import('../src/events/ces2027/movement.js');
  for (const label of [
    'LVCC, Central Hall, Level 1, CES Creator Stage',
    'Mandalay Bay, Level 2, Oceanside F',
    'Venetian, Level 5, Palazzo Ballroom',
    'Venetian Expo, Level 1, Hall G, Startup Stage',
  ])
    assert.ok(specificVenue(label));
  for (const label of [
    'LVCC Central Hall',
    'LVCC, Central Hall',
    'Venetian Expo, Level 1, Hall G',
    'LVCC, Level 1',
  ])
    assert.ok(!specificVenue(label));
  const t = run({
    primary: direct,
    targets: [talk('CES27-1903f31948831090'), talk('CES27-be013a98d0fea1bf')],
  });
  assert.equal(recommended(t).days[0]!.stops[1]!.movement?.minutes, 0);
});

it('2~4일 헬스케어 부스 요청에서 하루 후보 수에 갇히지 않고 각 방문을 한 번만 배치합니다', () => {
  const dates = [six, { date } as const, { date: '2027-01-08' } as const, nine];
  for (const count of [2, 3, 4]) {
    const q = { visitDays: dates.slice(0, count), preference: 'booth' as const, density: 'variety' as const };
    const t = run({ ...q, primary: { goal: 'trends', categories: ['1|198'] } });
    const p = recommended(t);
    assert.equal(new Set(p.days.flatMap((d) => d.activityIds)).size, count * 5);
    assert.ok(p.days.every((d) => d.stops.length === 5));
    assert.equal(p.price.confirmedUpper, 350);
    assert.ok(p.searchLimited);
  }
  const mixed = run({
    visitDays: dates,
    primary: { ...topic('Health'), categories: ['1|198'] },
    preference: 'booth',
    density: 'variety',
  });
  assert.ok(recommended(mixed).days.every((d) => d.stops.some((s) => s.place.booth)));
});

it('승인된 외부 행사는 티켓 입력 전까지 구매 보류와 필요한 조치를 안내합니다', () => {
  const id = 'CES27-2365a195cf12e640';
  const t = run({ primary: direct, targets: [talk(id)], confirmedAccess: [id] });
  assert.equal(t.recommendedPlanId, null);
  assert.equal(t.externalTickets[0]!.additional, 100);
  assert.match(t.nextAction!, /티켓/);
});
