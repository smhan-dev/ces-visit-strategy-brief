import assert from 'node:assert/strict';
import { it } from 'node:test';
import { acceptedJobs, jobOptions, profileChoices, reviewRequired } from '../src/api/contracts.js';
import { cesVersion, coursePreview, planCesCourses, planCesRequest, type CesRequest } from '../src/events/ces2027/headless.js';
import { programRows } from '../src/events/ces2027/programFacts.js';
import { visitChoices } from '../src/events/ces2027/visits.js';
import { CES_COMPANY_CATALOG } from '../src/events/ces2027/companyCatalog.js';

const business = { sector: 'S04', item: 'P028', roles: ['R03'] };
const general = { goal: 'trends' as const, topics: ['general'] };
const base: CesRequest = {
  requestId: 'delivery', registrationDate: '2026-12-22', version: cesVersion,
  primary: { goal: 'trends', business, topics: ['Vehicle Tech & Advanced Mobility'] },
  heldPass: 'none', visitDays: [{ date: '2027-01-07' }],
};
const first = (changes: Partial<CesRequest>) => planCesCourses({ ...base, ...changes })[0]!.trip;
const stops = (trip: ReturnType<typeof first>) => coursePreview(trip)!.days.flatMap(day => day.stops);

it('신규 직무와 기존 통합 답변을 구분하고 개인 직무가 과거 예시 발표에 가산점을 주지 않습니다', () => {
  const legacy = '사업개발·영업';
  for (const job of ['사업개발', '영업', '마케팅', '전략·기획', '구매·조달'])
    assert.ok(profileChoices.jobs.includes(job));
  assert.ok(!jobOptions().includes(legacy));
  assert.ok(jobOptions([legacy]).includes(legacy));
  const original = planCesRequest(base);
  for (const role of ['tech', 'bizdev', 'exec', 'unspecified'] as const) {
    const result = planCesRequest({
      ...base, role, visitContext: { partySize: 10, attendeeRoles: acceptedJobs, firstVisit: 'yes' },
    });
    assert.deepEqual(result.plans.map(p => [p.days[0]!.activityIds, p.price]),
      original.plans.map(p => [p.days[0]!.activityIds, p.price]));
  }
});

it('신청 업종과 다른 관심 분야를 선택하면 해당 전시와 공식 주제의 프로그램만 우선 안내합니다', () => {
  for (const preference of [undefined, 'session'] as const) {
    const trip = first({ primary: { goal: 'trends', business, categories: ['1|215'] }, preference });
    const visits = stops(trip);
    assert.ok(visits.some(s => s.place.booth));
    const talks = visits.filter(s => s.occurrenceId);
    assert.ok(talks.length);
    for (const talk of talks)
      assert.ok(programRows.find(row => row.id === talk.occurrenceId)?.topics.includes('Robotics'));
    for (const booth of visits.filter(s => s.place.booth)) {
      assert.ok(booth.evidence.some(e => e.source.section.includes('Product Categories')));
      assert.ok(booth.evidence.some(e => e.source.text.includes('로보틱스')));
    }
  }
  const pets = first({ primary: { goal: 'trends', business, categories: ['1|258'] } });
  assert.ok(stops(pets).length && stops(pets).every(s => s.place.booth));
});

it('업종에서 자동으로 확장한 부주제만으로 유료 트랙 구매를 유도하지 않습니다', () => {
  const trip = planCesRequest({ ...base, primary: { goal: 'trends', business, useSector: true } });
  assert.equal(trip.recommendedPlanId, 'standard');
  assert.ok(trip.plans.some(p => p.id === 'tracks' && p.price.confirmedUpper === null));
  const food = first({ primary: { goal: 'trends', business, topics: ['Food Tech'] } });
  assert.equal(food.recommendationState, 'check-price');
  assert.equal(food.recommendedPlanId, null);
});

it('다른 산업의 제품을 지정하면 기존 업종의 발표로 일정을 채우지 않습니다', () => {
  for (const product of ['content', 'risk', 'phone-accessory']) {
    const trip = planCesRequest({ ...base, course: 'industry', primary: {
      goal: 'integrate', business, products: [product],
    } });
    assert.ok(stops(trip).length);
    for (const s of stops(trip).filter(s => s.occurrenceId)) {
      const row = programRows.find(r => r.id === s.occurrenceId)!;
      assert.ok(product === 'content' && row.topics.includes('Content & Entertainment'));
    }
  }
});

it('직무나 잘못된 입력값을 기업의 공급 역할과 업종 선택으로 해석하지 않습니다', () => {
  for (const roles of [['영업'], ['R03', 'R03']])
    assert.throws(() => planCesRequest({ ...base, primary: { ...general, business: { ...business, roles } } }));
  for (const primary of [
    { goal: 'trends', business, useSector: 'false' },
    { goal: 'buy', business: { ...business, rolePending: 'false' } },
  ]) assert.throws(() => planCesRequest({ ...base, primary: primary as unknown as CesRequest['primary'] }));
});

it('종합 관람의 직접 고른 공개 부스를 인정하고 예산 미달과 날짜 미정을 구분합니다', () => {
  const manual = first({
    mode: 'manual', primary: general,
    targets: [{ kind: 'booth', priority: 'must', refId: 'booth-dspace' }],
  });
  assert.equal(manual.primaryStatus, 'covered');
  assert.deepEqual(stops(manual).map(s => s.activityId), ['booth-dspace']);
  assert.equal(stops(manual)[0]!.mismatch, null);
  const capped = first({ primary: general, budgetUsd: 300, budgetPolicy: 'limit' });
  assert.equal(capped.recommendedPlanId, null);
  const p = coursePreview(capped)!;
  assert.equal(p.overBy, 50);
  assert.ok(reviewRequired(capped, p));
  assert.match(capped.nextAction!, /예산/);
});

it('거래 근거가 부족해도 필수 발표와 개인 일정이 겹치면 나머지 관람안을 검토용으로 제공합니다', () => {
  const primary = { goal: 'distribute' as const, business, markets: ['미국'] };
  const date = '2027-01-06';
  const refId = 'session-ey-disposable-car';
  const trip = first({
    primary, visitDays: [{ date }, { date: '2027-01-07' }],
    blockedTimes: [{ date, start: '10:30', end: '12:05' }],
    targets: [{ kind: 'session', refId, priority: 'must' }],
  });
  const plan = coursePreview(trip)!;
  assert.ok(stops(trip).length && stops(trip).every(s => s.activityId !== refId));
  assert.equal(trip.recommendedPlanId, null);
  assert.ok(!plan.selectable && reviewRequired(trip, plan));
  assert.equal(plan.missedMust[0]!.id, refId);
  assert.match(trip.nextAction!, /개인 일정/);
  const capped = first({ primary, budgetUsd: 300, budgetPolicy: 'limit' });
  assert.equal(capped.recommendedPlanId, null);
  assert.match(capped.nextAction!, /예산 상한/);
});

it('등록이 같은 기업의 여러 부스는 한 번만 추천하고 고객이 지정한 두 곳은 모두 남깁니다', () => {
  const primary = { goal: 'trends' as const, categories: ['1|229'], business };
  const direct = planCesRequest({ ...base, primary });
  const ids = stops(direct).flatMap(s => s.companyIds);
  assert.ok(ids.length && new Set(ids).size === ids.length);
  const multi = CES_COMPANY_CATALOG.registrations.find(c =>
    c.categories?.includes('1|229') && visitChoices(c.id).filter(v => v.activityId).length > 1)!;
  const selected = visitChoices(multi.id).filter(v => v.activityId).slice(0, 2);
  const pinned = planCesRequest({ ...base, primary,
    targets: selected.map(v => ({ kind: 'booth', priority: 'must', refId: v.id })) });
  for (const v of selected) assert.ok(stops(pinned).some(s => s.isMust && s.activityId === v.activityId));
});

it('자동 추가를 허용해도 공동관에서 직접 지정한 기업의 근거와 다른 입주사를 구별합니다', () => {
  const selected = '0014V00003NBBl1QAH';
  const results = planCesCourses({
    ...base, primary: { goal: 'integrate', products: ['audio'] },
    targets: [{ kind: 'booth', priority: 'must', refId: 'ces27/' + selected + '/M/1/62100' }],
  });
  for (const { trip } of results) {
    const visit = stops(trip).find(s => s.isMust)!;
    assert.deepEqual(visit.companyIds, [selected]);
    assert.ok(visit.mismatch);
    assert.ok(!trip.objectives[0]!.activityIds.includes(visit.activityId));
    assert.ok(visit.evidence.every(e => e.companyId === selected && e.goal === 'activities'));
  }
});

it('단일 기술 방문을 보강해도 실제 근거와 질문을 유지하고 미확인 거래는 보류합니다', () => {
  for (const goal of ['validate', 'integrate'] as const) {
    const primary = { goal, business, products: ['vehicle-sensor'] };
    const original = planCesRequest({ ...base, primary });
    const trip = first({ primary });
    const visit = stops(trip).find(s => s.activityId === stops(original)[0]!.activityId)!;
    assert.ok(stops(trip).length > 1);
    assert.equal(trip.primaryStatus, 'covered');
    assert.equal(visit.question, original.goals[0]!.direct.find(m =>
      visit.companyIds.includes(m.company.id))!.capability.question);
    assert.deepEqual(coursePreview(trip)!.price, coursePreview(original)!.price);
  }
  const request = { primary: { goal: 'buy' as const, business, markets: ['미국'] } };
  const trip = first(request);
  assert.ok(stops(trip).length >= 2);
  assert.equal(trip.primaryStatus, 'unmet');
  assert.equal(trip.recommendedPlanId, null);
  assert.match(trip.nextAction!, /구매 의향은 확인되지 않았습니다/);
});

it('필수 검증사와 차량 산업 동향을 함께 요청하면 차량 센서 제품 근거가 있는 부스를 우선합니다', () => {
  const must = visitChoices('0013A00001eXqrVQAS').find(v => v.activityId === 'booth-dspace')!;
  const trip = first({
    primary:{goal:'validate',products:['vehicle-sensor'],business},
    additional:[{goal:'trends',categories:['1|224'],business}],
    heldPass:'standard', visitDays:[{date:'2027-01-06'}, {date:'2027-01-07'}],
    blockedTimes:[{date:'2027-01-06',start:'09:00',end:'12:00'}],
    targets:[{kind:'booth',refId:must.id,priority:'must'}],
  });
  const selected = stops(trip);
  assert.ok(selected.some(s => s.isMust && s.companyIds.includes(must.companyId)));
  const other = selected.filter(s=>s.place.booth && !s.isMust);
  assert.ok(other.length >= 4);
  for (const s of other) {
    const company = CES_COMPANY_CATALOG.registrations.find(c=>s.companyIds.includes(c.id))!;
    assert.ok(company.capabilities.some(c=>c.goal==='explore' && c.products.includes('vehicle-sensor')));
    assert.ok(!s.evidence.some(e=>e.goal==='validate') || trip.goals[0]!.companyIds.includes(company.id));
  }
});
