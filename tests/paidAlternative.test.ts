import assert from 'node:assert/strict';
import { it } from 'node:test';
import { EXAMPLE_HANBIT } from '../src/data/examples.js';
import type { Brief } from '../src/engine/types.js';
import { planCesVisit } from '../src/events/ces2027/plan.js';
import { CES_DATASET } from '../src/events/ces2027/program.js';

const included = 'CES27-2e14f8ec4cbb2abc'; // The Courage to Pivot
const paid = 'CES27-0397740295b3c6c1'; // Grocery Rewired
const brief: Brief = {
  ...EXAMPLE_HANBIT, productCategory: 'other', counterpart: 'product-provider',
  productName: '현장 조사', date: '2027-01-07', registrationDate: '2026-12-08',
  availStart: '09:00', availEnd: '09:40', heldPass: 'standard',
  budgetUsd: null, interests: [], interestCompanies: [],
  targets: [included, paid].map((refId) => ({ refId, kind: 'session', priority: 'nice' })),
};
const access = CES_DATASET.activities.find((activity) => activity.id === paid)!.facts.access;
if (access.kind !== 'track') throw new Error('유료 회차의 검수 자료를 확인하십시오.');
const trackId = access.trackId;

it('같은 시각의 무료·유료 활동 중 기본안은 무료 발표를, 트랙 추가안은 고객이 고른 유료 발표를 견적합니다', () => {
  const result = planCesVisit(brief);
  const plans = result.passPlans.plans;
  const standard = plans.find((p) => p.id === 'standard')!;
  const tracks = plans.find((p) => p.id === 'tracks')!;
  assert.deepEqual(result.rec.options[0]!.stops.map((s) => s.activityId), [included]);
  assert.deepEqual(result.requestedPasses.groups[0]!.pass!.trackIds, []);
  assert.deepEqual(standard.activityIds, [included]);
  assert.equal(standard.price.confirmedUpper, 0);
  assert.deepEqual(tracks.activityIds, [paid]);
  assert.deepEqual(tracks.option!.pass.trackIds, [trackId]);
  assert.equal(tracks.price.state, 'unconfirmed');
  assert.equal(tracks.price.unknown.length, 1);
  assert.equal(tracks.noExtraBenefit, false);
  const upgrade = plans.find((p) => p.id === 'premium')!;
  assert.deepEqual(upgrade.activityIds, [paid]);
  assert.equal(upgrade.sameStopsAs, 'tracks');
  assert.equal(upgrade.price.state, 'unconfirmed');
});

it('유료 발표로 바꿔도 기존 필수 발표를 포기하거나 이미 보유한 트랙을 다시 구매하지 않습니다', () => {
  const result = planCesVisit({ ...brief, targets: [
    { kind: 'session', refId: included, priority: 'must' }, { kind: 'session', refId: paid, priority: 'nice' },
  ] });
  const tracks = result.passPlans.plans.find((p) => p.id === 'tracks')!;
  assert.deepEqual(tracks.activityIds, [included]);
  assert.deepEqual(tracks.mustMet, [included]);
  assert.deepEqual(tracks.option!.pass.trackIds, []);
  assert.equal(tracks.noExtraBenefit, true);
  const owned = planCesVisit({ ...brief, ownedTracks: [trackId] });
  assert.deepEqual(owned.passPlans.plans.map((p) => p.id), ['standard']);
});

it('다른 날의 유료 목표는 당일 트랙 추가안의 상품명에 섞이지 않습니다', () => {
  const otherTracks = CES_DATASET.activities.filter((a) => a.facts.timing.kind === 'fixed' &&
    a.facts.timing.date === '2027-01-06' && a.facts.access.kind === 'track' && a.facts.access.trackId !== trackId);
  const result = planCesVisit({ ...brief, targets: [...brief.targets, ...otherTracks.slice(0, 2)
    .map((a) => ({ kind: 'session' as const, refId: a.id, priority: 'nice' as const }))] });
  assert.equal(result.passPlans.plans.find((p) => p.id === 'tracks')!.label,
    planCesVisit(brief).passPlans.plans.find((p) => p.id === 'tracks')!.label);
});
