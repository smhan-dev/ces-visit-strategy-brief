import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EXAMPLE_HANBIT } from '../src/data/examples.js';
import type { Brief, Priority, Target } from '../src/engine/types.js';
import { briefToDraft, validateAll } from '../src/engine/validate.js';
import { planCesVisit } from '../src/events/ces2027/plan.js';
import { CES_DATASET as ds } from '../src/events/ces2027/program.js';

const FREE_09 = 'CES27-2e14f8ec4cbb2abc';   // 1/7 09:00 Standard 포함 (The Courage to Pivot)
const FOOD_09 = 'CES27-0397740295b3c6c1';   // 1/7 09:00 Food Tech 트랙 (Grocery Rewired)
const AUTO_09 = 'CES27-4f5a06e0bfb089cb';   // 1/7 09:00 Vehicle Tech 트랙 (5G Lite)
const SPACE_09 = 'CES27-bcb79e68cbd75fbc';  // 1/7 09:00 Novaspace 트랙
const HEALTH_15 = 'CES27-8e2bc83576d41861'; // 1/7 15:00 Health 트랙 (The Invisible Health System)

const base: Brief = {
  ...EXAMPLE_HANBIT,
  productCategory: 'other',
  productName: '현장 조사',
  counterpart: 'product-provider',
  date: '2027-01-07',
  registrationDate: '2026-12-08',
  availStart: '09:00',
  availEnd: '16:00',
  heldPass: 'standard',
  budgetUsd: null,
  interests: [],
  interestCompanies: [],
  targets: [],
};

const target = (refId: string, priority: Priority = 'nice', kind: Target['kind'] = 'session'): Target => ({ refId, priority, kind });
const run = (over: Partial<Brief>) => {
  const v = validateAll(briefToDraft({ ...base, ...over }));
  assert.ok(v.brief, JSON.stringify(v.errors));
  return planCesVisit(v.brief);
};

describe('I-01 Standard 보유자의 다중 유료 트랙 비용 순서', () => {
  it('다른 시각에 유료 트랙 1개가 있어도 동점인 동시간 무료·유료 발표 중 기본 추천은 추가 트랙이 적은 무료 발표를 택합니다', () => {
    for (const healthPriority of ['must', 'nice'] as const) {
      const p = run({
        targets: [target(FREE_09, 'nice'), target(FOOD_09, 'nice'), target(HEALTH_15, healthPriority)],
      });
      assert.deepEqual(p.rec.options[0]!.stops.map((s) => s.activityId), [FREE_09, HEALTH_15]);
      const g = p.requestedPasses.groups.at(-1)!;
      assert.deepEqual(g.pass!.trackIds, ['Health']);
    }
  });
});

describe('I-02 다중 유료 회차 교체안 및 트랙 구매안 제목 일관성', () => {
  it('15:00 유료 필수 발표가 있어도 트랙 추가안·Premium 안은 09:00 유료 선택 발표로 교체한 일정을 제시하고 제목과 청구 트랙이 일치합니다', () => {
    const p = run({
      availEnd: '15:40',
      targets: [target(FREE_09, 'nice'), target(AUTO_09, 'nice'), target(HEALTH_15, 'must')],
    });
    assert.deepEqual(p.rec.options[0]!.stops.map((s) => s.activityId), [FREE_09, HEALTH_15]);

    const tracks = p.passPlans.plans.find((x) => x.id === 'tracks')!;
    assert.deepEqual(tracks.activityIds, [AUTO_09, HEALTH_15]);
    assert.deepEqual(tracks.option!.pass.trackIds, ['Health', 'vehicle-tech']);
    assert.match(tracks.label, /Vehicle Tech and Advanced Mobility/);
    assert.match(tracks.label, /Health/);
    assert.match(tracks.purchaseLabel!, /Vehicle Tech and Advanced Mobility/);
    assert.match(tracks.purchaseLabel!, /Health/);

    const premium = p.passPlans.plans.find((x) => x.id === 'premium')!;
    assert.deepEqual(premium.activityIds, [AUTO_09, HEALTH_15]);
    assert.equal(premium.sameStopsAs, 'tracks');
  });

  it('같은 시각(09:00) 유료 발표 3개를 모두 선택으로 담았을 때 트랙 추가안 제목은 실제로 방문 가능한 1개 트랙만 표시합니다', () => {
    const p = run({
      availStart: '09:00',
      availEnd: '09:40',
      targets: [target(AUTO_09, 'nice'), target(SPACE_09, 'nice'), target(FOOD_09, 'nice')],
    });
    const tracks = p.passPlans.plans.find((x) => x.id === 'tracks')!;
    assert.equal(tracks.activityIds.length, 1);
    assert.equal(tracks.option!.pass.trackIds.length, 1);
    const chosenTrackName = ds.tracks.find((t) => t.id === tracks.option!.pass.trackIds[0])!.name;
    assert.equal(tracks.label, `보유 Standard + ${chosenTrackName} 트랙 추가`);
    assert.doesNotMatch(tracks.label, /3개부터 Premium 전환/);
  });

  for (const budgetUsd of [348, 349, 350]) {
    it(`절대 상한 ${budgetUsd}달러에서 구매명·일정·견적이 같은 방문안을 설명합니다`, () => {
      const p = run({ heldPass: 'none', budgetPolicy: 'limit', budgetUsd, availEnd: '09:40',
        targets: [target(FREE_09), target(FOOD_09), target(AUTO_09)] });
      const tracks = p.passPlans.plans.find((x) => x.id === 'tracks')!;
      const split = budgetUsd === 349;
      const food = 'The Spoon: Food Tech Summit';
      const paidTitle = `Standard + ${food} 트랙 구매`;
      assert.equal(tracks.label, tracks.option!.title);
      assert.equal(tracks.option!.title, split ? 'Standard 구매' : paidTitle);
      assert.deepEqual(tracks.activityIds, [split ? FREE_09 : FOOD_09]);
      assert.equal(tracks.purchaseLabel, split ? 'Standard' : `Standard + ${food}`);
      assert.equal(tracks.price.knownLower, 349);
      assert.equal(tracks.price.confirmedUpper, split ? 349 : null);
      assert.equal(tracks.price.state, split ? 'confirmed' : budgetUsd < 349 ? 'over-limit' : 'unconfirmed');
      const alt = tracks.budgetAlternative;
      if (split) {
        assert.ok(alt);
        assert.equal(alt.kind, 'over-limit');
        assert.equal(alt.option.title, paidTitle);
        assert.deepEqual(alt.activityIds, [FOOD_09]);
        assert.deepEqual(alt.option.pass.trackIds, [food]);
        assert.equal(alt.price.knownLower, 349);
        assert.equal(alt.price.confirmedUpper, null);
        assert.equal(alt.price.state, 'over-limit');
      } else assert.equal(alt, null);
    });
  }

  it('15:00 Health와 양립 가능한 1/7 동시간 무료·유료 52쌍 전수에서 트랙 추가안이 유료 발표 교체 일정을 제시합니다', () => {
    const eligible07 = ds.activities.filter(
      (a) => a.facts.venue.disclosed && a.facts.timing.kind === 'fixed' && a.facts.timing.date === '2027-01-07',
    );
    let pairs = 0;
    for (const inc of eligible07.filter((a) => a.facts.access.kind === 'standard')) {
      const ti = inc.facts.timing as { start: string; end: string };
      if (ti.end > '14:20') continue;
      for (const paid of eligible07.filter((a) => {
        const t = a.facts.timing as { start: string; end: string };
        return a.facts.access.kind === 'track' && a.facts.access.trackId !== 'Health' && t.start === ti.start && t.end === ti.end;
      })) {
        pairs++;
        const p = run({
          availStart: ti.start,
          availEnd: '15:40',
          targets: [target(inc.id, 'nice'), target(paid.id, 'nice'), target(HEALTH_15, 'must')],
        });
        const tracks = p.passPlans.plans.find((x) => x.id === 'tracks')!;
        assert.ok(tracks.activityIds.includes(paid.id), `${inc.id}/${paid.id}: tracks 안에 유료 발표 포함`);
        assert.ok(tracks.activityIds.includes(HEALTH_15));
      }
    }
    assert.equal(pairs, 52);
  });
});

describe('I-03 추천 일정 공백·자동 추천 개입 시 희망 목록 견적 일관성 및 차단 사유', () => {
  it('절대 예산 미달로 추천 일정이 비어도 견적은 기본 구매안의 무료 발표를 기준으로 하고 허위의 먼저 담은 사유를 쓰지 않습니다', () => {
    const p = run({
      heldPass: 'none',
      budgetPolicy: 'limit',
      budgetUsd: 300,
      availStart: '09:00',
      availEnd: '09:40',
      targets: [target(FREE_09, 'nice'), target(FOOD_09, 'nice')],
    });
    assert.equal(p.rec.status, 'empty');
    const std = p.passPlans.plans.find((x) => x.id === 'standard')!;
    assert.deepEqual(std.activityIds, [FREE_09]);

    const g = p.requestedPasses.groups[0]!;
    assert.equal(g.state, 'over-limit');
    assert.equal(g.lower, 349);
    assert.deepEqual(g.pass!.trackIds, []);
    assert.deepEqual(g.timeBlocked.map((b) => b.item.key), [FOOD_09]);

    // 입력 순서를 뒤집어 유료 발표를 먼저 넣어도 견적 결과는 불변이고, 뒤에 넣은 무료 발표를 '먼저 담은'으로 오기하지 않습니다.
    const reversed = run({
      heldPass: 'none',
      budgetPolicy: 'limit',
      budgetUsd: 300,
      availStart: '09:00',
      availEnd: '09:40',
      targets: [target(FOOD_09, 'nice'), target(FREE_09, 'nice')],
    });
    const gr = reversed.requestedPasses.groups[0]!;
    assert.deepEqual(gr.pass!.trackIds, []);
    assert.deepEqual(gr.timeBlocked.map((b) => b.item.key), [FOOD_09]);
    assert.doesNotMatch(gr.timeBlocked[0]!.reason, /먼저 담은/);
    assert.match(gr.timeBlocked[0]!.reason, /추천 일정에 포함된 선택 방문/);
  });

  it('자동 추천 무료 발표가 기본 일정에 선택된 시간대에서 동시간 무료·유료 선택 목표 중 해시 순서로 유료 트랙을 청구하지 않습니다', () => {
    const p = run({
      date: '2027-01-06',
      availStart: '10:00',
      availEnd: '10:40',
      heldPass: 'standard',
      interests: ['ai-engineering', 'physical-ai'],
      targets: [
        target('CES27-8e94dab207b98610', 'nice'), // Accessibility Reimagined with AI (Standard)
        target('CES27-85b812d42e763466', 'nice'), // Beyond the Dashboard (connect2car 트랙)
        target('nvidia', 'nice', 'meeting'),
        target('ptc', 'nice', 'meeting'),
      ],
    });
    assert.deepEqual(p.rec.options[0]!.stops.map((s) => s.activityId), ['session-ai-factory']);
    const g = p.requestedPasses.groups.at(-1)!;
    assert.equal(g.state, 'confirmed');
    assert.equal(g.lower, 0);
    assert.deepEqual(g.pass!.trackIds, []);
    assert.deepEqual(g.timeBlocked.map((b) => b.item.key), ['CES27-85b812d42e763466']);
  });
});
