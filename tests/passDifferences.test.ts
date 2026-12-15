import { it } from 'node:test';
import assert from 'node:assert/strict';
import { planCesRequest } from '../src/events/ces2027/firstPlan.js';
import { compareSchedules, difference, commonTimeLabel, exactPrice } from '../src/ui/passDifferences.js';
import type { CesRequest } from '../src/events/ces2027/request.js';

const sample: CesRequest = {
  requestId: 'comparison',
  registrationDate: '2026-12-14',
  heldPass: 'none',
  visitDays: [{ date: '2027-01-07' }],
  primary: { goal: 'trends', topics: ['Robotics'] },
};
const robot = planCesRequest(sample).plans;
const original = robot.find((p) => p.id === 'standard')!;
it('공통인 오후 발표와 서로 바뀌는 오전 발표를 분리합니다', () => {
  const info = compareSchedules(robot);
  assert.equal(info.common.length, 1);
  assert.equal(info.common[0]!.stop.start, 900);
  assert.equal(commonTimeLabel(info), '11:00 회차');
  assert.deepEqual(
    info.variants.map((r) => r.changes.length),
    [1, 1, 1],
  );
  // 같은 회차로 가는 직전 구간은 패스마다 다르다. 비교 대상은 방문지와 일시다.
  const reverse = compareSchedules([...robot].reverse());
  assert.deepEqual(
    reverse.common.map((v) => v.key),
    info.common.map((v) => v.key),
  );
  assert.notEqual(reverse.common[0]!.stop.leg?.from, info.common[0]!.stop.leg?.from);
  assert.equal(reverse.common[0]!.stop.leg?.shuttle?.totalMinutes, null);
});
it('구매안이 하나면 비교 대상과 공통 방문을 생성하지 않습니다', () => {
  const info = compareSchedules([original]);
  assert.equal(info.slot, undefined);
  assert.equal(info.common.length, 0);
  assert.equal(info.identical, false);
});
it('출입 가능한 일정이 같아도 가격이 미정이면 절감액을 단정하지 않습니다', () => {
  const food = planCesRequest({ ...sample, primary: { goal: 'trends', topics: ['Food Tech'] } }).plans;
  const info = compareSchedules(food);
  assert(info.identical);
  assert.equal(info.slot, undefined);
  assert.equal(info.common.length, food[0]!.days[0]!.stops.length);
  assert.equal(difference(food[0]!, food[1]!), null);
});
it('두 개 이상의 회차가 바뀌는 조합을 단일 시간대로 요약하지 않습니다', () => {
  for (const topic of ['Computing', 'Vehicle Tech & Advanced Mobility']) {
    const info = compareSchedules(
      planCesRequest({ ...sample, primary: { goal: 'trends', topics: [topic] } }).plans,
    );
    assert(info.variants.some((v) => v.changes.length > 1));
    assert.equal(commonTimeLabel(info), '');
  }
});
it('같은 활동이라도 날짜·시각·장소·대상 기업이 변하면 공통 목록에서 빠집니다', () => {
  const second = structuredClone(original);
  second.days[0]!.date = '2027-01-08';
  assert.equal(compareSchedules([original, second]).common.length, 0);
  for (const field of ['start', 'end', 'place', 'company'] as const) {
    const clone = structuredClone(original);
    const stop = clone.days[0]!.stops[0]!;
    if (field === 'start' || field === 'end') stop[field]++;
    else if (field === 'place') stop.place.id = 'other';
    else stop.companyIds.push('another');
    const common = compareSchedules([original, clone]).common;
    assert(!common.some((v) => v.stop.activityId === stop.activityId));
  }
});
it('확정 차액, 보유권의 실제 0달러, 미확인 정산액과 조건부 가격을 구분합니다', () => {
  const premium = robot.find((p) => p.id === 'premium')!;
  assert.equal(difference(premium, original), 1400);
  assert.equal(difference(original, premium), -1400);
  const clone = structuredClone(original);
  clone.price.conditional = true;
  assert.equal(difference(original, clone), null);
  const owned = planCesRequest({ ...sample, heldPass: 'standard' }).plans;
  assert.equal(exactPrice(owned.find((p) => p.id === 'standard')!), 0);
  assert.equal(exactPrice(owned.find((p) => p.id === 'premium')!), null);
});
