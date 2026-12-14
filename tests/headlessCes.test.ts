import assert from 'node:assert/strict';
import { it } from 'node:test';
import { EXAMPLE_HANBIT } from '../src/data/examples.js';
import type { Brief } from '../src/engine/types.js';
import { briefToDraft, validateAll } from '../src/engine/validate.js';
import { ces2027Planner } from '../src/events/ces2027/headless.js';
import { planCesVisit } from '../src/events/ces2027/plan.js';
import { planEvent } from '../src/headless/index.js';

const editionId = 'ces-2027';

function compareToSite(brief: Brief) {
  const validated = validateAll(briefToDraft(brief));
  assert.ok(validated.brief);
  const actual = planEvent(ces2027Planner, { editionId, brief: validated.brief });
  assert.deepEqual(actual, planCesVisit(validated.brief));
  return actual;
}

it('같은 CES 의뢰의 기업 매칭·부스 추천·이동·구매 결과가 기존 사이트와 일치합니다', () => {
  const result = compareToSite(EXAMPLE_HANBIT);
  assert.ok(result.companyMatches.priority.some((m) => m.company.name === 'Sonatus'));
  assert.ok(result.rec.options.some((option) => option.stops.some((s) => s.activityId === 'booth-sonatus')));
});

it('CES 350달러 상한의 대표안과 트랙 대안이 동일한 전체 결과에 보존됩니다', () => {
  const result = compareToSite({
    ...EXAMPLE_HANBIT, date: '2027-01-07', registrationDate: '2026-12-08',
    availStart: '09:00', availEnd: '09:40', heldPass: 'none', budgetPolicy: 'limit', budgetUsd: 350,
    productCategory: 'other', productName: '현장 조사', counterpart: 'product-provider',
    interests: [], interestCompanies: [],
    targets: ['CES27-2e14f8ec4cbb2abc', 'CES27-0397740295b3c6c1', 'CES27-4f5a06e0bfb089cb']
      .map((refId) => ({ kind: 'session', refId, priority: 'nice' })),
  });
  const tracks = result.passPlans.plans.find((p) => p.id === 'tracks');
  assert.ok(tracks?.option);
  assert.equal(tracks.option.title, 'Standard 구매');
  assert.equal(tracks.price.confirmedUpper, 350);
  assert.ok(tracks.budgetAlternative);
  assert.equal(tracks.budgetAlternative.option.title, 'Standard + The Spoon: Food Tech Summit 트랙 구매');
  assert.equal(tracks.budgetAlternative.price.state, 'over-limit');
});

it('다른 회차 ID와 CES 범위를 벗어난 시간 입력을 각각 거부합니다', () => {
  assert.throws(() => planEvent(ces2027Planner, { editionId: 'other-2027', brief: EXAMPLE_HANBIT }));
  assert.throws(() => planEvent(ces2027Planner, { editionId, brief: { ...EXAMPLE_HANBIT, availEnd: '09:30' } }));
});
