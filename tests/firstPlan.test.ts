import assert from 'node:assert/strict';
import { it } from 'node:test';
import { cesVersion, planCesRequest, cesChoices, type CesRequest } from '../src/events/ces2027/headless.js';
import { profileVocabulary } from '../src/headless/index.js';
import { visitChoices } from '../src/events/ces2027/visits.js';
import type { Target } from '../src/engine/types.js';
import { planPrimaryStatus, reviewRequired } from '../src/api/contracts.js';

const day = { date: '2027-01-07', availStart: '09:00', availEnd: '17:00' } as const;
const audio = { goal: 'integrate', products: ['audio'] } as const;
const base: CesRequest = {
  requestId: 'example',
  registrationDate: '2026-12-14',
  heldPass: 'none',
  visitDays: [day],
  primary: { goal: audio.goal, products: [...audio.products] },
};
const run = (changes: Partial<CesRequest> = {}) => planCesRequest({ ...base, ...changes });
const talk = (refId: string, priority: Target['priority'] = 'must'): Target => ({
  kind: 'session',
  refId,
  priority,
});
const booth = (refId: string): Target => ({ kind: 'booth', refId, priority: 'must' });
const sdv = 'CES27-74f11a6f24778434',
  ey = 'CES27-8176850d9f6fa016';
const six = { date: '2027-01-06', availStart: '10:30', availEnd: '12:30' } as const;
const sensor: Partial<CesRequest> = {
  business: { sector: 'S04', roles: ['R03'], item: 'P028' },
  primary: { goal: 'validate' },
  visitDays: [six],
  targets: [talk(sdv, 'nice'), talk(ey, 'nice')],
  budgetPolicy: 'limit',
  budgetUsd: 350,
};
const direct = { goal: 'activities' } as const;
const topic = (t: string): CesRequest['primary'] => ({ goal: 'trends', topics: [t] });
const charging: CesRequest['primary'] = { goal: 'integrate', products: ['charging'] };
const robotUS: CesRequest['primary'] = { goal: 'distribute', products: ['physical-ai'], markets: ['미국'] };
const health = 'CES27-8e2bc83576d41861',
  free = 'CES27-3f5258f49d1b02b4',
  paid = 'CES27-94c4d97ea55dd0bd';
type Result = ReturnType<typeof run>;
function plan(t: Result, id = t.decision.previewPlanId) {
  const p = t.plans.find((p) => p.id === id);
  assert.ok(p);
  return p;
}

it('E01·02 공개 공동관 자동 제안과 보유권, 수동 전용 모드', () => {
  const p = plan(run());
  const shared = p.days[0]!.stops.filter(s => s.place.booth === '60822');
  assert.equal(shared.length, 1);
  assert.equal(shared[0]!.origin, 'auto');
  assert.ok(shared[0]!.companyIds.includes('0014V00003NBBl9QAH'));
  assert.equal(p.requestedCount, 0);
  assert.equal(p.price.confirmedUpper, 350);
  assert.equal(
    plan(run({ heldPass: 'standard', budgetPolicy: 'limit', budgetUsd: 0 })).price.confirmedUpper,
    0,
  );
  assert.equal(run({ mode: 'manual' }).recommendedPlanId, null);
});
it('E03·04·14 권고·교체·가격·상한과 구형 상한 보존', () => {
  const r = run(sensor);
  assert.equal(r.recommendedPlanId, 'standard');
  assert.deepEqual(
    plan(r).days[0]!.stops.map((s) => [s.activityId, s.start]),
    [
      ['session-ey-disposable-car', 660],
      ['booth-dspace', 710],
    ],
  );
  assert.equal(plan(r, 'tracks').price.state, 'over-limit');
  assert.deepEqual(plan(r, 'tracks').changes!.added, ['session-sdv-scale']);
  assert.equal(plan(r, 'premium').price.confirmedUpper, 1750);
  assert.equal(r.plans.length, 3);
  for (const amount of [349, 349.99]) {
    const t = run({ ...sensor, budgetUsd: amount });
    assert.equal(t.recommendedPlanId, null);
    assert.equal(plan(t).overBy, Number((350 - amount).toFixed(2)));
  }
});
it('E05·06 필수 유료 발표의 비교 차액과 동시간대 충돌', () => {
  const t = run({ primary: direct, visitDays: [six], targets: [talk(sdv)] });
  assert.equal(t.recommendationState, 'check-price');
  assert.equal(t.decision.priceChecks[0]!.breakEven, 1400);
  assert.ok(plan(t, 'premium').selectable);
  assert.equal(plan(t, 'standard').missedMust.length, 1);
  const both = run({ primary: direct, visitDays: [six], targets: [talk(ey), talk(sdv)] });
  assert.equal(both.recommendedPlanId, null);
  assert.ok(both.plans.every((p) => p.missedMust.length === 1));
  assert.deepEqual(plan(both, 'standard').pass!.trackIds, []);
});
it('E07 공동관 정차 하나에 기업별 질문과 제외를 보존', () => {
  const primary = { ...charging, products: ['charging', 'food-analysis'] };
  const stop = plan(run({ primary })).days[0]!.stops.filter(s => s.place.booth === '62100');
  assert.equal(stop.length, 1);
  assert.equal(stop[0]!.companyIds.length, 2);
  assert.equal(stop[0]!.evidence.length, 2);
  const single = run({ primary, excludedCompanies: ['001Pp00000cRQrnIAG', '0013000001KaOCoAAN'] });
  assert.deepEqual(plan(single).days[0]!.stops[0]!.companyIds, ['0014V00001gaXFvQAM']);
  assert.equal(single.primaryStatus, 'partial');
});
it('E08 하루의 발표와 다음 날 부스, 1회 과금', () => {
  const t = run({
    ...sensor,
    visitDays: [
      { ...six, availStart: '11:00', availEnd: '11:40' },
      { ...day, availStart: '10:30', availEnd: '10:55' },
    ],
  });
  assert.deepEqual(
    plan(t).days.map((d) => d.activityIds),
    [['session-ey-disposable-car'], ['booth-dspace']],
  );
  assert.equal(plan(t).price.confirmedUpper, 350);
});
it('E09·12 유료 회차와 미디어 전용을 구별하고 다른 날짜 제시', () => {
  const primary = topic('Food Tech');
  const r = run({ primary });
  assert.equal(
    r.checks.filter(
      (c) => c.access.kind === 'track' && c.timing.kind === 'fixed' && c.timing.date === day.date,
    ).length,
    7,
  );
  assert.equal(r.recommendationState, 'check-price');
  const earlier = run({ primary, visitDays: [{ date: '2027-01-05' }] });
  assert.equal(earlier.recommendedPlanId, null);
  assert.ok(earlier.checks.some((c) => c.otherDates.includes(day.date)));
});
it('E10 추가 목적만 가능하면 권고 보류, 순위를 바꾼 경우에만 권고', () => {
  for (const visitDays of [[day], [six, day]]) {
    const t = run({ primary: robotUS, additional: [charging], visitDays });
    assert.ok(t.additionalOnly);
    assert.equal(t.recommendedPlanId, null);
    assert.ok(!plan(t).selectable);
    assert.equal(run({ primary: charging, additional: [robotUS], visitDays }).recommendedPlanId, 'standard');
  }
});
it('차량 센서 검증은 자동 dSPACE와 직접 지정한 EY의 비용이 같아도 충족 근거가 다릅니다', () => {
  const request = {
    business: sensor.business,
    primary: { goal: 'validate' as const, products: ['vehicle-sensor'] },
  };
  const auto = run(request);
  assert.equal(auto.primaryStatus, 'covered');
  assert.equal(auto.recommendedPlanId, 'standard');
  assert.deepEqual(plan(auto).objectives[0]!.activityIds, ['booth-dspace']);
  const manual = run({
    ...request,
    mode: 'manual',
    visitDays: [{ date: six.date }],
    targets: [talk(ey)],
  });
  const p = plan(manual, 'standard');
  assert.equal(manual.primaryStatus, 'unmet');
  assert.equal(manual.additionalOnly, false);
  assert.equal(manual.recommendedPlanId, null);
  assert.equal(manual.recommendationState, 'partial');
  assert.equal(manual.decision.previewPlanId, p.id);
  assert.ok(!p.selectable && reviewRequired(manual, p));
  assert.match(manual.nextAction!, /주목적에 맞는 활동을 직접 선택/);
  assert.deepEqual(p.objectives[0]!.activityIds, []);
  assert.deepEqual(p.days[0]!.activityIds, ['session-ey-disposable-car']);
  assert.deepEqual(p.missedMust, []);
  assert.equal(p.price.confirmedUpper, 350);
  assert.equal(plan(auto).price.confirmedUpper, 350);
});
it('E10 수동 기본안의 추가 목적만 충족한 상태와 유료 대안의 주목적 충족을 구분합니다', () => {
  const request: Partial<CesRequest> = {
    mode: 'manual',
    primary: topic('Food Tech'),
    additional: [topic('Lifestyle')],
    targets: [talk(free, 'nice'), talk(paid, 'nice')],
  };
  const t = run(request);
  assert.equal(t.recommendedPlanId, null);
  assert.equal(t.recommendationState, 'check-price');
  assert.equal(t.decision.previewPlanId, 'tracks');
  assert.equal(t.primaryStatus, 'covered');
  assert.equal(t.additionalOnly, false);
  assert.deepEqual(t.decision.priceChecks, [
    { id: 'tracks', maxAdditional: null, breakEven: 1400, against: 'premium' },
  ]);
  assert.match(t.nextAction!, /추가 금액/);
  const standard = plan(t, 'standard');
  const tracks = plan(t, 'tracks');
  const premium = plan(t, 'premium');
  assert.equal(planPrimaryStatus(standard), 'unmet');
  assert.deepEqual(standard.objectives.map((o) => o.activityIds), [[], [free]]);
  assert.equal(standard.price.confirmedUpper, 350);
  assert.ok(!standard.selectable && reviewRequired(t, standard));
  assert.deepEqual(tracks.objectives.map((o) => o.activityIds), [[paid], []]);
  assert.equal(tracks.price.confirmedUpper, null);
  assert.ok(!tracks.selectable && reviewRequired(t, tracks));
  assert.deepEqual(premium.objectives.map((o) => o.activityIds), [[paid], []]);
  assert.equal(premium.price.confirmedUpper, 1750);
  assert.ok(premium.selectable && !reviewRequired(t, premium));
  const capped = run({ ...request, budgetPolicy: 'limit', budgetUsd: 350 });
  assert.equal(capped.recommendedPlanId, null);
  assert.ok(!plan(capped, 'standard').selectable && !plan(capped, 'premium').selectable);
});
it('E11·22 무료 발표와 유료 교체안에서 실제 트랙만 청구', () => {
  const t = run({ primary: topic('Robotics') });
  assert.equal(t.recommendedPlanId, 'standard');
  assert.deepEqual(plan(t).days[0]!.activityIds, [free, 'CES27-4bf36f3305955d0a']);
  assert.ok(plan(t, 'tracks').days[0]!.activityIds.includes(paid));
  const many = run({ primary: direct, targets: [free, paid, health].map((id) => talk(id, 'nice')) });
  assert.deepEqual(plan(many).pass!.trackIds, ['Health']);
  assert.ok(plan(many, 'tracks/switch').days[0]!.activityIds.includes(paid));
});
it('E13 초청·장소·미팅이 확인되기 전에는 필수 제약을 보존', () => {
  const t = run({
    primary: direct,
    targets: [
      talk('CES27-884dc9b8ed0ea0fc'),
      { kind: 'meeting', priority: 'must', refId: '0013A00001eXqrVQAS' },
    ],
  });
  assert.equal(t.recommendedPlanId, null);
  assert.equal(t.pendingChecks.length, 1);
  assert.equal(t.plans[0]!.missedMust.length, 2);
  assert.ok(t.checks[0]!.reasons.length >= 2);
});
it('E15 교육 두 회차는 각각 따로 과금하며 한 번에 하나만 배정', () => {
  const targets = ['CES27-4fa390b2900577d4', 'CES27-6ac5bb8acc6a53b9'].map((id) => talk(id));
  for (const heldPass of ['none', 'premium'] as const) {
    const t = run({
      primary: direct,
      visitDays: [{ date: '2027-01-09' }],
      targets,
      heldPass,
      ownedTickets: [targets[0]!.refId],
    });
    assert.equal(t.plans.length, 2);
    for (const p of t.plans) {
      assert.equal(p.missedMust.length, 1);
      assert.equal(
        p.price.confirmedUpper,
        (heldPass === 'none' ? 350 : 0) + (p.separateTickets[0]!.alreadyOwned ? 0 : 495),
      );
    }
  }
});
it('E16 셔틀 배차와 필수 도착 위험을 분리', () => {
  const t = run({
    primary: direct,
    targets: [booth('ces27-booth-0013000001NBPgYAAX-B-1-20154'), talk(health)],
  });
  const p = plan(t, 'tracks');
  const leg = p.days[0]!.stops[1]!.leg!;
  assert.equal(leg.minutes, null);
  assert.match(leg.shuttle!.text, /배차 10분/);
  assert.ok(!p.selectable);
  assert.equal(t.recommendedPlanId, null);
});
it('E17 목적 전환 시 자동 방문은 해제하고 직접 지정은 불일치를 표시', () => {
  const primary: CesRequest['primary'] = {
    goal: 'distribute',
    products: ['food-analysis'],
    markets: ['미국'],
  };
  assert.ok(run({ primary }).goals[0]!.conditional.some((m) => m.company.name.includes('Exertis')));
  const t = run({ primary, targets: [booth('ces27/0014V00001gaXFvQAM/M/1/62100')] });
  assert.equal(t.recommendedPlanId, null);
  assert.ok(plan(t).days[0]!.stops[0]!.mismatch);
});
it('E18·19 시험·투자 직접 역할과 넓은 주제 탐색을 구분', () => {
  const medical = run({
    primary: { goal: 'validate' },
    business: { sector: 'S06', roles: ['R01'], item: 'P094' },
  });
  assert.ok(medical.goals[0]!.direct.some((c) => c.company.name.includes('Element')));
  assert.equal(run({ primary: { goal: 'validate', products: ['health'] } }).recommendedPlanId, null);
  assert.ok(run({ primary: { goal: 'funding-trends' } }).recommendedPlanId);
  assert.equal(run({ primary: { goal: 'investor' } }).recommendedPlanId, null);
  assert.equal(run({ primary: topic('general'), visitDays: [{ date: '2027-01-06' }] }).checks.length, 2);
});
it('E20·21 미정 날짜·보유권과 세 번째 트랙의 가격 보류', () => {
  for (const key of ['Robotics', 'Food Tech']) {
    const t = run({ primary: topic(key), visitDays: undefined });
    assert.equal(t.recommendedPlanId, null);
    assert.ok(t.suggestedDates[0]!.dates[0]! >= '2027-01-06');
    if (key === 'Food Tech') assert.deepEqual(t.suggestedDates[0]!.dates, [day.date]);
  }
  assert.equal(run({ heldPass: 'unknown' }).recommendedPlanId, null);
  const t = run({
    primary: direct,
    heldPass: 'standard',
    ownedTracks: ['connect2car', 'vehicle-tech'],
    targets: [talk(health)],
  });
  assert.equal(t.recommendedPlanId, null);
  assert.equal(plan(t, 'premium').price.confirmedUpper, null);
});
it('E23 이전 장소와 버전에서 다른 회사로 이동하지 않음', () => {
  assert.ok(visitChoices('001Pp00002UlNmwIAF').some((v) => v.activityId?.endsWith('60832')));
  assert.ok(visitChoices('001Pp00002UldbXIAR').some((v) => v.activityId?.endsWith('60836')));
  assert.throws(() => run({ version: { ...cesVersion, ledger: 'old' } as unknown as typeof cesVersion }));
  const t = run({ targets: [booth('ces27/001Pp00002UldbXIAR/M/1/60832')] });
  assert.equal(t.recommendedPlanId, null);
  assert.ok(t.pendingChecks.length);
});
it('E24 미등록 품목과 국가별 결과, 중립 입력 순서', () => {
  assert.equal(run({ primary: { goal: 'explore', products: ['unknown-audio'] } }).recommendedPlanId, null);
  const markets = ['미국', '일본'];
  const a = run({ primary: { ...robotUS, markets }, additional: [charging, base.primary] });
  const b = run({
    primary: { ...robotUS, markets: markets.reverse() },
    additional: [base.primary, charging],
  });
  assert.equal(a.goals.length, 4);
  assert.deepEqual(a.plans, b.plans);
  assert.throws(() => run({ targets: [talk(health)], deniedAccess: [health] }));
});
it('E25·26 대표단 조건부 비용 및 일정 밀도와 검색 제한', () => {
  assert.equal(plan(run({ delegation: 'reviewing' })).price.knownLower, 350);
  const t = run({ delegation: 'secured', budgetUsd: 349, budgetPolicy: 'limit' });
  assert.equal(t.recommendedPlanId, null);
  assert.equal(plan(t).price.confirmedUpper, 350);
  const primary: CesRequest['primary'] = { goal: 'explore', products: ['accessibility'] };
  const varied = run({ primary, density: 'variety' });
  assert.ok(varied.searchLimited);
  assert.ok(
    plan(varied).days[0]!.stops.length > plan(run({ primary, density: 'highlights' })).days[0]!.stops.length,
  );
});
it('300개 신청 품목과 40개 탐색 대상의 역할별 공개 부스 연결', () => {
  assert.equal(Object.keys(profileVocabulary.items).length, 300);
  assert.equal(Object.keys(cesChoices.targets).length, 40);
  let candidates = 0,
    planned = 0;
  for (const product of Object.keys(cesChoices.targets))
    for (const goal of ['explore', 'validate', 'integrate', 'buy', 'distribute'] as const) {
      for (const date of ['2027-01-06', '2027-01-07', '2027-01-08', '2027-01-09'] as const) {
        const t = run({ primary: { goal, products: [product] }, visitDays: [{ ...day, date }] });
        if (t.goals[0]!.direct.length) candidates++;
        if (t.plans.find(p=>p.id===t.recommendedPlanId)?.days[0]!.stops.some((s) => s.place.booth)) planned++;
      }
    }
  assert.ok(candidates >= 252 && planned >= 236 && planned <= candidates);
});

it('E10 구형 날짜별·출장 의뢰에도 충전 부스만으로 미국 로봇 유통을 충족하지 않습니다', async () => {
  const { EXAMPLE_HANBIT } = await import('../src/data/examples.js');
  const { planCesTrip } = await import('../src/events/ces2027/trip.js');
  const companyVisits = [visitChoices('001Pp00000cRQrnIAG').find((c) => c.activityId)!.id];
  const brief = {
    ...EXAMPLE_HANBIT,
    ...day,
    targets: [],
    interests: [],
    registrationDate: '2026-12-14',
    budgetUsd: null,
    productCategory: 'physical-ai' as const,
    productName: '로봇',
    counterpart: 'distributor' as const,
    salesMarket: '미국',
    additionalObjectives: [
      {
        productCategory: 'other' as const,
        productName: '충전',
        counterpart: 'integration-partner' as const,
        salesMarket: '',
        note: '',
        nextStep: 'demo' as const,
      },
    ],
    companyVisits,
    optionalCompanyVisits: companyVisits,
  };
  for (const t of [planCesTrip(brief), planCesTrip({ ...brief, visitDays: [six, day] })]) {
    assert.equal(t.recommendedPlanId, null);
    assert.ok(t.decision.previewPlanId);
  }
});

it('날짜와 보유권 미정, 입력 충돌, 명시적 제외, 의뢰 복사', () => {
  const t = run({ visitDays: undefined, desiredDays: 2, primary: topic('Food Tech') });
  assert.equal(t.dateShortfall, 1);
  assert.equal(t.recommendedPlanId, null);
  assert.throws(() => run({ visitDays: [day, day] }));
  assert.throws(() => run({ visitDays: [{ ...day, availStart: '18:00' }] }));
  assert.throws(() => run({ visitDays: undefined, desiredDays: 7 }));
  assert.throws(() => run({ budgetUsd: -1 }));
  assert.throws(() => run({ confirmedAccess: [free], deniedAccess: [free] }));
  const excludedCompanies = ['0014V00003NBBl9QAH'];
  const remaining = run({excludedCompanies});
  assert.ok(plan(remaining).days[0]!.stops.every(stop=>!stop.companyIds.includes(excludedCompanies[0]!)));
  assert.equal(remaining.recommendedPlanId,'standard');
  const allAudio = run().goals[0]!.direct.map(m => m.company.id);
  assert.ok(allAudio.includes(excludedCompanies[0]!));
  const allExcluded = run({ excludedCompanies: allAudio });
  assert.equal(allExcluded.recommendedPlanId, null);
  assert.equal(allExcluded.goals[0]!.direct.length, 0);
  const first = run();
  first.goals[0]!.direct[0]!.company.name = 'modified';
  assert.notEqual(run().goals[0]!.direct[0]!.company.name, 'modified');
});

it('일반 회차 401개를 원장 ID로 직접 선택해 입장·가격·이동을 대조합니다', async () => {
  const { programRows } = await import('../src/events/ces2027/programFacts.js');
  let placed = 0;
  for (const row of programRows) {
    const r = run({
      primary: direct,
      heldPass: 'premium',
      visitDays: [{ date: row.date }],
      targets: [talk(row.id)],
    });
    const usable = !row.locationHold && ['패스 포함', '유료 트랙', '별도 교육'].includes(row.access);
    assert.equal(!!r.recommendedPlanId, usable, row.id);
    if (!usable) continue;
    const p = plan(r);
    assert.equal(p.days[0]!.stops[0]!.occurrenceId, row.id);
    assert.equal(p.price.confirmedUpper, row.premiumExtra);
    placed++;
  }
  assert.equal(placed, 341);
});

it('인수 검토 · 미확인 추가금과 정확한 초과액을 구별합니다', () => {
  for (const heldPass of ['standard', 'none'] as const) {
    const p = plan(run({ ...sensor, heldPass, budgetUsd: heldPass === 'none' ? 350 : 0 }), 'tracks');
    assert.equal(p.price.state, 'over-limit');
    assert.equal(p.overBy, null);
  }
  assert.throws(() => run({ budgetPolicy: 'limit' }));
});
it('인수 검토 · 추가 목적 날짜와 입장 불가능한 필수 회차', () => {
  assert.doesNotMatch(run({ primary: robotUS, additional: [charging] }).nextAction!, /방문일/);
  const t = run({ primary: direct, visitDays: undefined, targets: [talk('CES27-884dc9b8ed0ea0fc')] });
  assert.equal(t.decision.baseMissedGoals.length, 1);
  assert.match(t.nextAction!, /초청/);
  assert.match(t.nextAction!, /장소/);
  assert.equal(t.suggestedDates.length, 0);
});
it('인수 검토 · 공식 분야 근거와 한국어 후보 이름', () => {
  let covered = 0;
  for (const category of Object.keys(cesChoices.exhibitorCategories)) {
    const t = run({ primary: { goal: 'trends', categories: [category] } });
    if (!t.recommendedPlanId) continue;
    covered++;
    for (const stop of plan(t).days[0]!.stops) {
      assert.ok(stop.evidence.length);
      assert.doesNotMatch(stop.reasons.join(' '), /투자 유치/);
    }
  }
  assert.ok(covered >= 46);
  const t = run({ primary: { goal: 'compare' }, business: { sector: 'S03', roles: ['R01'], item: 'P039' } });
  assert.match(t.nextAction!, /로봇/);
  assert.doesNotMatch(t.nextAction!, /physical-ai/);
});
it('인수 검토 · 동시간의 상대 회차와 선호 미반영 사유', () => {
  const p = plan(run({ primary: topic('Robotics'), heldPass: 'premium' }));
  assert.match(p.omitted.find((o) => o.id === paid)!.reasons.join(' '), /11:00.*겹/);
  assert.match(
    plan(run({ primary: { goal: 'explore', products: ['physical-ai'] }, preference: 'session' }))
      .preferenceReason!,
    /발표/,
  );
});

it('설문 지출 선호와 목적별 사업·사용 환경을 독립적으로 반영합니다', () => {
  const primary = topic('Investment & Venture Capital');
  assert.equal(run({ primary, budgetPreference: 'basic' }).recommendedPlanId, 'standard');
  assert.equal(run({ primary, budgetPreference: 'flexible' }).recommendationState, 'check-price');
  const business = { sector: 'S03', roles: ['R01'], item: 'P039' };
  const t = run({
    primary: { goal: 'compare', business, businessId: 'robot' },
    additional: [{ goal: 'validate', businessId: 'car', business: { ...business, item: 'P028' } }],
  });
  assert.deepEqual(t.goals[0]!.suggestions, [{ code: 'physical-ai', label: '로봇' }]);
  assert.equal(t.goals[1]!.target, 'vehicle-sensor');
  assert.equal(t.goals[1]!.businessId, 'car');
  assert.equal(
    run({ primary: { goal: 'explore', products: ['physical-ai'], requiredUse: '병원' } }).recommendedPlanId,
    null,
  );
  assert.equal(plan(run({ ...sensor, budgetUsd: 349.99 }), 'tracks').minimumOverBy, 0.01);
});
