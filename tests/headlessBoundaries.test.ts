import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
  allocateTrip, createCatalogPlanner, planEvent,
  type EventCatalog, type EventRequest, type TripCandidate,
} from '../src/headless/index.js';

it('가격 원장과 반환 활동을 수정해도 다음 의뢰의 입장권과 금액은 보존됩니다', () => {
  const date = '2027-06-01';
  const catalog: EventCatalog = {
    companies: { edition: 'expo', version: '1', vocabulary: {}, registrations: [] },
    timezone: 'Europe/Paris', currency: 'EUR', dates: [date],
    sources: [{ id: 'guide', url: 'https://example.org/guide', asOf: date, section: '1' }],
    places: [{ id: 'a', name: 'A', sourceId: 'guide' }],
    legs: [],
    passes: [{ id: 'day', name: '하루권', sales: [{ from: date, through: date, amount: 100, sourceId: 'guide' }] }],
    activities: [{
      id: 'talk', name: '발표', companyIds: [], placeId: 'a', date, admission: ['day'], approvalRequired: false,
      timing: { kind: 'fixed', start: 600, end: 650 }, sourceId: 'guide',
    }],
  };
  const request: EventRequest = {
    editionId: 'expo', version: '1', date, registrationDate: date, window: { start: 580, end: 660 },
    targets: [{ id: 'talk', priority: 'must' }], heldPassIds: [], budget: null,
    company: { goal: 'explore', description: '', product: '' },
  };
  const planner = createCatalogPlanner(catalog);
  const first = planEvent(planner, request);
  assert.equal(first.recommendedPlanId, 'buy/day');
  first.activities[0]!.admission = 'open';
  first.sources[0]!.section = '잘못 편집한 출처';
  catalog.passes[0]!.sales[0]!.amount = 5;
  const second = planEvent(planner, request);
  assert.equal(second.recommendedPlanId, 'buy/day');
  assert.equal(second.plans.find(p => p.id === 'buy/day')!.price.confirmedUpper, 100);
  assert.equal(second.sources[0]!.section, '1');
  assert.deepEqual(catalog.activities[0]!.admission, ['day']);
});

it('날짜별 추가금이 다르면 예산 내에서 보유 입장권으로 갈 수 있는 날짜로 부스를 옮깁니다', () => {
  const booth: TripCandidate = { id: 'booth', priority: 'must', score: 0, dayIndexes: [0,1] };
  for (const heldDay of [0, 1]) {
    const picked = allocateTrip(2, [booth], () => true, (ids, days) => {
      assert.deepEqual(ids, ['booth']);
      return days[heldDay]!.includes('booth') ? [0] : null;
    });
    assert.deepEqual(picked.days[heldDay], ['booth']);
    assert.equal(picked.searchLimited, false);
  }
  const cheaper = allocateTrip(2, [booth], () => true, (_ids, days) => [days[0]!.length ? 50 : 15]);
  assert.deepEqual(cheaper.days, [[], ['booth']]);
});

it('같은 등급에서 충돌하면 목적 순위가 상품 선호와 점수보다 우선하며 필수 수가 최우선입니다', () => {
  const first: TripCandidate = { id: 'z', priority: 'must', dayIndexes: [0], score: 0, objectiveRank: 1 };
  const second: TripCandidate = { id: 'a', priority: 'must', dayIndexes: [0], score: 99, objectiveRank: 2, preferred: true };
  const pick = (rows: TripCandidate[]) => allocateTrip(1, rows, (_, ids) => ids.length <= 1, () => [0]).ids;
  assert.deepEqual(pick([first, second]), ['z']);
  assert.deepEqual(pick([second, first]), ['z']);
  assert.deepEqual(pick([{...first, priority: 'nice'}, second]), ['a']);
  assert.deepEqual(pick([{...first, objectiveRank: 2}, {...second, objectiveRank: 1}]), ['a']);
  assert.throws(() => pick([{...first, objectiveRank: 0}]));
});
