import { it } from 'node:test';
import assert from 'node:assert/strict';
import { profileChoices } from '../src/api/contracts.js';
import { coursePreview, cesVersion, planCesCourses, planCesRequest, type CesRequest } from '../src/events/ces2027/headless.js';
import { normalizeRequest } from '../src/events/ces2027/request.js';

const seven = { date: '2027-01-07', availStart: '09:00', availEnd: '17:00' } as const;
const eight = { ...seven, date: '2027-01-08' } as const;
const base: CesRequest = {
  requestId: 'visit-purpose-test', version: cesVersion, heldPass: 'none',
  registrationDate: '2026-12-15', visitDays: [seven], primary: { goal: 'activities' },
};
const booth = { kind: 'booth', refId: 'booth-dspace', priority: 'must' } as const;
const talk = { kind: 'session', refId: 'CES27-3f5258f49d1b02b4', priority: 'must' } as const;
const booked = (start: string, end: string, date = seven.date as string) => ({ date, start, end });
const run = (changes: Partial<CesRequest>) => planCesRequest({ ...base, ...changes });
function reject(changes: Partial<CesRequest>, pattern: RegExp) {
  try {
    normalizeRequest({ ...base, ...changes });
  } catch (error) {
    assert.ok(error instanceof RangeError);
    assert.match(error.message, pattern);
    return;
  }
  throw new Error('입력을 거절해야 합니다.');
}

it('개인 일정은 확정 방문일의 시간과 개수를 확인하고 준비 정보는 형식만 검증합니다', () => {
  const invalid: Partial<CesRequest>[] = [
    { visitDays: undefined, blockedTimes: [booked('10:00', '11:00')] },
    { blockedTimes: [booked('10:00', '11:00', eight.date)] },
    { blockedTimes: [booked('10:0', '11:00')] },
    { blockedTimes: [booked('11:00', '11:00')] },
    { blockedTimes: [booked('08:50', '09:10')] },
    { blockedTimes: Array.from({ length: 13 }, () => booked('10:00', '11:00')) },
  ];
  for (const changes of invalid) reject(changes, /blockedTimes/);

  const visitContext = {
    partySize: 100, attendeeRoles: [profileChoices.jobs[0]!], firstVisit: 'unknown' as const,
    totalBudgetUsd: 100_000_000, lodging: '가'.repeat(120), support: '가'.repeat(300), note: '가'.repeat(600),
  };
  for (const changes of [
    { partySize: 0 }, { partySize: 101 }, { partySize: 1.5 },
    { attendeeRoles: ['기타', '기타'] }, { attendeeRoles: ['미등록 역할'] },
    { totalBudgetUsd: -1 }, { totalBudgetUsd: 100_000_001 }, { totalBudgetUsd: Infinity },
    { lodging: '가'.repeat(121) }, { support: '가'.repeat(301) }, { note: '가'.repeat(601) },
  ]) reject({ visitContext: { ...visitContext, ...changes } }, /visitContext/);

  const changes = { mode: 'manual', targets: [booth] } satisfies Partial<CesRequest>;
  assert.deepEqual(run({ ...changes, visitContext }), run(changes));
  assert.equal(normalizeRequest({ ...base, blockedTimes: [] }).fixed?.length, 1);
});

it('부스를 개인 일정 직후의 정확한 시각에 배치하고 예약만 있는 날에는 다른 날을 사용합니다', () => {
  const boundary = run({
    mode: 'manual', targets: [booth],
    visitDays: [{ ...seven, availEnd: '10:32' }], blockedTimes: [booked('09:00', '10:07')],
  });
  const first = coursePreview(boundary)!;
  assert.deepEqual(first.days[0]!.stops.map(s => [s.start, s.end]), [[607, 632]]);
  assert.equal(first.price.confirmedUpper, 350);
  const request = {
    ...base, mode: 'manual' as const, targets: [booth],
    visitDays: [seven, eight], blockedTimes: [booked('09:00', '17:00')],
  };
  const result = planCesRequest(request);
  const rerun = planCesRequest(structuredClone(request));
  assert.deepEqual(rerun, result);
  assert.deepEqual(coursePreview(result)!.days.map(day => day.activityIds), [[], ['booth-dspace']]);
  assert.equal(coursePreview(result)!.price.confirmedUpper, 350);
});

it('고정 발표와 점심이 개인 일정에 겹치지 않고 필수 발표 충돌 사유를 보존합니다', () => {
  const t = run({
    targets: [talk, booth], mode: 'manual',
    blockedTimes: [booked('11:05', '11:20'), booked('11:30', '12:27')],
  });
  const plan = coursePreview(t)!;
  assert.equal(plan.days[0]!.stops.every(s => s.activityId !== talk.refId), true);
  assert.match(plan.missedMust.find(m => m.id === talk.refId)!.reason, /개인 일정/);
  assert.equal(t.recommendedPlanId, null);
  assert.ok(plan.days[0]!.lunch && plan.days[0]!.lunch.start >= 12 * 60 + 27);
  assert.equal(plan.price.confirmedUpper, 350);
});

it('개인 일정과 충돌한 외부 행사의 미구매 티켓을 별도 비용 합계에 넣지 않습니다', () => {
  const external = 'CES27-2365a195cf12e640';
  const targets: CesRequest['targets'] = [booth, { kind: 'session', refId: external, priority: 'nice' }];
  const changes = { mode: 'manual', targets } as const;
  assert.equal(coursePreview(run(changes))!.withExternal?.confirmedUpper, 450);
  const reserved = run({ ...changes, blockedTimes: [booked('14:00', '15:00')] });
  assert.equal(coursePreview(reserved)!.price.confirmedUpper, 350);
  assert.equal(coursePreview(reserved)!.withExternal, null);
  assert.deepEqual(reserved.externalTickets, []);
});

it('개장일 전체 동향은 종합 관람을 먼저 보여주고 미확정 면담을 확인 목록에 남깁니다', () => {
  const request: CesRequest = {
    ...base, primary: { goal: 'trends', topics: ['general'] },
    targets: [{ kind: 'meeting', refId: '0013A00001eXqrVQAS', priority: 'must' }],
  };
  const first = planCesCourses(request)[0]!;
  assert.equal(first.id, 'overview');
  const plan = coursePreview(first.trip)!;
  assert.ok(plan.days[0]!.stops.some(stop => stop.place.booth));
  assert.equal(first.trip.primaryStatus, 'covered');
  assert.deepEqual(plan.missedMust, []);
  assert.match(first.trip.pendingChecks[0]!.reason, /상대 수락/);
  assert.deepEqual(planCesRequest({ ...request, course: 'overview' }), first.trip);
});

it('선택한 전시 분야를 기본 일정의 전시와 발표에 함께 연결합니다', () => {
  for (const primary of [
    { goal: 'trends', categories: ['1|215'] },
    { goal: 'trends', categories: ['1|215'], topics: ['Robotics'] },
  ] satisfies CesRequest['primary'][]) {
    const result = planCesCourses({ ...base, primary })[0]!;
    const itinerary = coursePreview(result.trip)!;
    assert.ok(itinerary.days[0]!.stops.some(s => s.place.booth));
    assert.ok(itinerary.days[0]!.stops.some(s => s.occurrenceId));
    assert.equal(result.trip.primaryStatus, 'covered');
    assert.equal(itinerary.price.confirmedUpper, 350);
  }
});

it('발표 주제만 선택한 기본 방문안은 해당 공식 발표로 구성합니다', () => {
  const first = planCesCourses({ ...base, primary: { goal: 'trends', topics: ['Robotics'] } })[0]!;
  assert.equal(first.id, 'direct');
  const stops = coursePreview(first.trip)!.days[0]!.stops;
  assert.ok(stops.length > 0 && stops.every(stop => !!stop.occurrenceId));
});
