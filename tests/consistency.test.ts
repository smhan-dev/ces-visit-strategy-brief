import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EXAMPLE_HANBIT } from '../src/data/examples.js';
import type { Brief, Target } from '../src/engine/types.js';
import { planCesVisit } from '../src/events/ces2027/plan.js';
import { CES_DATASET } from '../src/events/ces2027/program.js';

// 같은 실행의 반환값끼리(빠진 활동 사유·추가 가능 목록·충돌 설명·견적)가 서로 맞는지 확인합니다.
const S = (refId: string, priority: 'must' | 'nice' = 'must'): Target => ({ kind: 'session', refId, priority });
const base = (over: Partial<Brief> = {}): Brief => ({
  ...EXAMPLE_HANBIT, interests: [], interestCompanies: [], targets: [], date: '2027-01-07',
  availStart: '09:00', availEnd: '18:00', registrationDate: '2026-12-07', budgetUsd: null, heldPass: 'premium', ...over,
});
const trackOf = (id: string) => {
  const access = CES_DATASET.activities.find((a) => a.id === id)!.facts.access;
  return access.kind === 'track' ? access.trackId : null;
};
const TRAININGS = CES_DATASET.activities.filter((a) => a.facts.access.kind === 'separate-ticket').map((a) => a.id);
const STANDARD_TALK = 'CES27-3f5258f49d1b02b4'; // 1/7 11:00–11:40 West Hall, Standard 포함
const VEHICLE_TALK = 'session-vehicle-data-value'; // 1/7 11:00–11:40 West Hall, Vehicle Tech 트랙
const HEALTH_TALK = 'CES27-8e2bc83576d41861'; // 1/7 15:00–15:40 Venetian, Health 트랙

describe('보유 트랙과 사유·추가 가능 목록', () => {
  it('이미 산 트랙의 회차를 트랙 구매가 필요하다고 안내하지 않습니다', () => {
    const owned = planCesVisit(base({ heldPass: 'standard', ownedTracks: ['vehicle-tech'], targets: [S('CES27-600c29224112f97d')], availEnd: '17:00' })).rec.options[0]!;
    const vehicle = owned.extras.filter((e) => trackOf(e.activityId) === 'vehicle-tech');
    assert.ok(vehicle.length > 0);
    assert.ok(vehicle.every((e) => e.status !== 'needs-track'));
    // 보유하지 않으면 시간상 넣을 수 있는 회차만 트랙 필요로 표시하고, 시간이 맞지 않는 회차는 충돌로 표시합니다.
    const notOwned = planCesVisit(base({ heldPass: 'standard', targets: [S('CES27-600c29224112f97d')], availEnd: '17:00' })).rec.options[0]!;
    const vehicleExtras = notOwned.extras.filter((e) => trackOf(e.activityId) === 'vehicle-tech');
    assert.ok(vehicleExtras.some((e) => e.status === 'needs-track'));
    assert.ok(vehicleExtras.every((e) => e.status === 'needs-track' || e.status === 'conflict'));
    assert.ok(vehicleExtras.filter((e) => e.status === 'conflict').every((e) => !/트랙/.test(e.note)));

    const skipped = planCesVisit(base({ heldPass: 'standard', ownedTracks: ['vehicle-tech'], targets: [S(STANDARD_TALK), S(VEHICLE_TALK, 'nice')],
      availStart: '10:30', availEnd: '12:00' })).rec.options[0]!.skipped.find((s) => s.activityId === VEHICLE_TALK)!;
    assert.doesNotMatch(skipped.reason, /트랙 비용/);
    assert.match(skipped.reason, /겹칩니다/);
  });

  it('보유 트랙을 포함해 3개가 되면 이미 산 트랙과 새 트랙을 나눠 설명합니다', () => {
    const rec = planCesVisit(base({ heldPass: 'standard', ownedTracks: ['vehicle-tech', 'connect2car'], targets: [S(HEALTH_TALK)], availEnd: '17:00' })).rec;
    assert.equal(rec.options[0]!.pass.mode, 'premium-only');
    assert.match(rec.reason, /이미 구매한 유료 트랙 2개.*Health 트랙을 더하면 3개/);
  });
});

describe('절대 예산 충돌 설명', () => {
  it('Standard 보유자의 유료 트랙 회차는 $0 절대 예산에서 초과로 판정합니다', () => {
    const p = planCesVisit(base({ heldPass: 'standard', targets: [S(HEALTH_TALK)], budgetPolicy: 'limit', budgetUsd: 0, availEnd: '17:00' }));
    assert.equal(p.rec.budgetIssue?.kind, 'over-limit');
    assert.equal(p.requestedPasses.groups[0]!.state, 'over-limit');
  });

  it('동시에 갈 수 없는 필수 교육 두 개의 금액을 합산하지 않습니다', () => {
    const brief = base({ date: '2027-01-09', availStart: '08:00', availEnd: '16:00', targets: TRAININGS.map((id) => S(id)), budgetPolicy: 'limit' });
    const short = planCesVisit({ ...brief, budgetUsd: 494.99 }).rec;
    assert.equal(short.budgetIssue?.kind, 'over-limit');
    assert.match(short.budgetIssue!.text, /최소 \$495로, 절대 예산을 \$0\.01 초과/);
    assert.doesNotMatch(short.budgetIssue!.text, /990/);
    const enough = planCesVisit({ ...brief, budgetUsd: 495 }).rec;
    assert.equal(enough.status, 'conflict');
    assert.equal(enough.budgetIssue, undefined);
  });

  it('선택 활동만 있으면 확인된 정가 초과를 그대로 알리고 필수 목표라고 쓰지 않습니다', () => {
    const brief = base({ heldPass: 'none', targets: [S(STANDARD_TALK, 'nice')], budgetPolicy: 'limit' });
    const short = planCesVisit({ ...brief, budgetUsd: 349.99 });
    assert.deepEqual([short.rec.budgetIssue?.kind, short.rec.budgetIssue?.scope], ['over-limit', 'selected']);
    assert.match(short.rec.budgetIssue!.text, /\$350.*\$0\.01 초과/);
    assert.doesNotMatch(short.rec.headline, /필수/);
    assert.equal(short.requestedPasses.groups[0]!.state, 'over-limit');
    assert.equal(planCesVisit({ ...brief, budgetUsd: 350 }).rec.status, 'ok');
  });
});

describe('탐색 상한과 설명', () => {
  const sixMusts = ['CES27-4f5a06e0bfb089cb', 'CES27-f250de347e7f39b9', 'CES27-220d0c2ce4b4c964', 'CES27-b403b96b75eca8f5', 'session-simulating-road', 'CES27-94448c49f40f630d'];
  it('하루 5곳 상한에 걸린 필수 목표를 시간·이동 문제로 설명하지 않습니다', () => {
    const rec = planCesVisit(base({ targets: sixMusts.map((id) => S(id)), availEnd: '17:00' })).rec;
    assert.equal(rec.status, 'conflict');
    assert.match(rec.conflicts[0]!.text, /하루 방문 상한 5곳/);
    assert.ok(rec.conflicts.every((c) => !/가용 시간을 늘리/.test(c.relax)));
    const dropped = rec.options[0]!.skipped.find((s) => s.isMust)!;
    assert.match(dropped.reason, /5곳 상한/);
  });

  it('5곳을 채운 안에는 추가할 여유가 있다고 표시하지 않습니다', () => {
    const five = ['CES27-d398c1baf5343b2b', VEHICLE_TALK, 'CES27-220d0c2ce4b4c964', 'CES27-b403b96b75eca8f5', 'session-simulating-road'];
    const o = planCesVisit(base({ targets: five.map((id) => S(id)), availEnd: '17:00' })).rec.options[0]!;
    assert.equal(o.stops.length, 5);
    assert.ok(o.extras.every((e) => e.status !== 'addable'));
  });

  it('조합 탐색에 넣지 못한 지정 활동은 검토하지 않았다고 밝힙니다', () => {
    const overlapping = ['CES27-f250de347e7f39b9', 'CES27-d5b713497899edd4', 'CES27-600c29224112f97d', 'CES27-0607d7fc7aabb997', 'CES27-611b9ac283c9abac', 'CES27-358160228e4f2e42',
      'CES27-e5efdf6b81359dc8', STANDARD_TALK, 'CES27-94c4d97ea55dd0bd', 'CES27-fd03229c584de945', 'CES27-3595ab282e425818', 'CES27-0fb7254414b69233'];
    const afternoon = 'CES27-fee0e5caee7e18c7';
    const o = planCesVisit(base({ targets: [...overlapping, afternoon].map((id) => S(id, 'nice')) })).rec.options[0]!;
    const late = o.skipped.find((s) => s.activityId === afternoon);
    if (late) assert.match(late.reason, /검토/);
    else assert.ok(o.stops.some((s) => s.activityId === afternoon));
  });
});

describe('입력 형태와 추가 가능 표시', () => {
  it('같은 활동을 두 번 지정해도 순서와 상관없이 필수가 우선합니다', () => {
    const forward = planCesVisit(base({ targets: [S(VEHICLE_TALK, 'nice'), S(VEHICLE_TALK), S(STANDARD_TALK)] }));
    const backward = planCesVisit(base({ targets: [S(VEHICLE_TALK), S(VEHICLE_TALK, 'nice'), S(STANDARD_TALK)] }));
    for (const p of [forward, backward]) {
      assert.equal(p.rec.status, 'conflict');
      assert.equal(p.requestedPasses.groups.at(-1)!.selection.filter((i) => i.key === VEHICLE_TALK).length, 1);
    }
    assert.deepEqual(forward.rec.options.map((o) => o.id), backward.rec.options.map((o) => o.id));
  });

  it('5분 단위가 아닌 가용 시간에도 연속 25분이면 부스를 배치합니다', () => {
    const rec = planCesVisit(base({ targets: [{ kind: 'booth', refId: 'booth-sonatus', priority: 'must' }], availStart: '10:31', availEnd: '10:56' })).rec;
    assert.equal(rec.status, 'ok');
    assert.deepEqual([rec.options[0]!.stops[0]!.start, rec.options[0]!.stops[0]!.end], [631, 656]);
  });

  it('추가 가능한 교육에 별도 티켓 금액, 예산 초과, 기존 방문 시각 변경을 표시합니다', () => {
    const o = planCesVisit(base({ date: '2027-01-09', availEnd: '16:00', budgetUsd: 100, targets: [{ kind: 'booth', refId: 'booth-sonatus', priority: 'must' }] })).rec.options[0]!;
    const training = o.extras.filter((e) => TRAININGS.includes(e.activityId));
    assert.equal(training.length, 2);
    for (const e of training) {
      assert.match(e.note, /교육 티켓\(\$495\)/);
      assert.match(e.note, /입장 예산\(\$100\)을 넘습니다/);
      assert.match(e.note, /다른 방문 시각이 바뀝니다/);
    }
  });
});
