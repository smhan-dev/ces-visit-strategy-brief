import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { missingMovementForVisit, scheduleVisits, type ScheduleCandidate, type MovementLeg } from '../src/headless/schedule.js';

const day = { start: 540, end: 660 };
const fixed = (id: string, placeId: string, start: number, end: number, must = false, score = 1): ScheduleCandidate =>
  ({ id, placeId, timing: { kind: 'fixed', start, end }, must, score });
const booth: ScheduleCandidate = { id: 'booth', placeId: 'exhibit',
  timing: { kind: 'flexible', ...day, duration: 23 }, must: true, score: 1 };
const hallTrip: MovementLeg = { from: 'stage', to: 'exhibit', minutes: 7, source: 'test:walk-survey' };

describe('행사 공통 방문 일정', () => {
  it('고정 필수 발표 뒤에 근거가 있는 이동시간과 실제 체류 시간을 반영합니다', () => {
    const talk = fixed('talk', 'stage', 540, 600, true);
    const plan = scheduleVisits(day, [booth, talk], [hallTrip]);
    assert.deepEqual(plan, { stops: [
      { id: 'talk', placeId: 'stage', start: 540, end: 600, movement: null },
      { id: 'booth', placeId: 'exhibit', start: 607, end: 630, movement: hallTrip },
    ], missedMust: [], searchLimited: false });
    assert.deepEqual(scheduleVisits(day, [talk, booth], [hallTrip]), plan);
  });
  it('역방향 이동 근거만 있거나 부스 체류시간이 부족하면 필수 부스도 동선에 넣지 않습니다', () => {
    const talk = fixed('talk', 'stage', 540, 600, true, 3);
    for (const legs of [[], [{ ...hallTrip, from: hallTrip.to, to: hallTrip.from }], [{ ...hallTrip, minutes: 38 }]]) {
      const plan = scheduleVisits(day, [booth, talk], legs);
      assert.deepEqual(plan.stops.map(s => s.id), ['talk']);
      assert.deepEqual(plan.missedMust, ['booth']);
    }
  });
  it('다음 방문까지 알려진 구간만으로 시간이 부족하면 이동시간 미확인으로 표시하지 않습니다', () => {
    const first = fixed('first', 'stage', 540, 600, true);
    const last = fixed('last', 'room', 630, 660, true);
    const stageRoom = { from: 'stage', to: 'room', minutes: 6, source: 'test:walk-survey' };
    const stops = scheduleVisits(day, [first, last], [stageRoom]).stops;
    assert.deepEqual(missingMovementForVisit(day, booth, stops, [stageRoom]), [
      { from: 'stage', to: 'exhibit' }, { from: 'exhibit', to: 'room' },
    ]);
    assert.deepEqual(missingMovementForVisit(day, booth, stops, [stageRoom, hallTrip]), [
      { from: 'exhibit', to: 'room' },
    ]);
    assert.deepEqual(missingMovementForVisit(day, booth, stops, [stageRoom, { ...hallTrip, minutes: 8 }]), []);
    assert.deepEqual(missingMovementForVisit(day, booth, stops,
      [stageRoom, { ...hallTrip, minutes: 4 }, { ...hallTrip, from: 'exhibit', to: 'room', minutes: 3 }]), []);
  });
  it('점수가 높은 선택 발표가 겹쳐도 필수 두 건을 우선하고, 남은 시간대에서 적합도가 높은 발표를 고릅니다', () => {
    const sessions = [fixed('long', 'stage', 540, 620, true, 100), fixed('a', 'stage', 540, 580, true),
      fixed('b', 'stage', 580, 620, true), fixed('wrong', 'stage', 540, 630, false, 1000),
      fixed('low', 'stage', 620, 660), fixed('high', 'stage', 620, 660, false, 10)];
    assert.deepEqual(scheduleVisits(day, sessions, []).stops.map(s => s.id), ['a', 'b', 'high']);
  });
  it('유연 방문 조합을 모두 탐색하지 못했으면 그 한계를 결과에 남기고 같은 부스를 두 번 넣지 않습니다', () => {
    const booths = Array.from({ length: 9 }, (_, i) => ({ ...booth, id: String(i),
      timing: { kind: 'flexible' as const, ...day, duration: 1 } }));
    const plan = scheduleVisits(day, booths, []);
    assert.equal(plan.searchLimited, true);
    assert.equal(plan.stops.length, booths.length);
    assert.equal(new Set(plan.stops.map(s => s.id)).size, plan.stops.length);
  });
  it('후보가 없어도 잘못된 방문 시간 범위와 미확인 이동시간을 거부합니다', () => {
    assert.throws(() => scheduleVisits({ start: 10, end: 10 }, [], []));
    assert.throws(() => scheduleVisits(day, [], [{ ...hallTrip, source: '' }]));
    assert.throws(() => scheduleVisits(day, [booth, booth], []));
    assert.throws(() => scheduleVisits(day, [{ ...booth, timing: { kind: 'flexible', ...day, duration: 0 } }], []));
  });
});
