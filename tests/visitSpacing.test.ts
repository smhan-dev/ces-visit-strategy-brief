import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PLAN_CONFIG as cfg } from '../src/config.js';
import { bufferBetween } from '../src/engine/schedule.js';
import { toMin } from '../src/engine/time.js';
import type { Activity } from '../src/engine/types.js';
import { coursePreview, planCesCourses } from '../src/events/ces2027/courses.js';
import { planCesRequest } from '../src/events/ces2027/firstPlan.js';
import { CES_DATASET as ds } from '../src/events/ces2027/program.js';
import { cesVersion, type CesRequest } from '../src/events/ces2027/request.js';

const byId = new Map(ds.activities.map((a) => [a.id, a]));
const zone = (id: string) => byId.get(id)!.facts.venue.zone!;
const campus = (z: string) => cfg.campuses.findIndex((c) => c.test(z)) + 1 || z;
const request = (o: Partial<CesRequest>): CesRequest => ({
  requestId: 'spacing', version: cesVersion, registrationDate: '2026-12-22', heldPass: 'none', visitDays: [{ date: '2027-01-07' }],
  primary: { goal: 'trends', topics: ['general'], business: { sector: 'S04', item: 'P028', roles: ['R03'] } }, ...o,
});
const study = (date: '2027-01-06' | '2027-01-07', category: string) => request({
  visitDays: [{ date }], primary: { goal: 'trends', categories: [category], business: { sector: 'S04', item: 'P028', roles: ['R03'] } },
});

describe('추천 시간표의 긴 공백', () => {
  for (const [date, category] of [['2027-01-06', '1|215'], ['2027-01-07', '1|224']] as const)
    it(date + ' ' + category + ' 분야 조사에서 발표 사이의 빈 시간에 부스를 배치합니다', () => {
      const stops = coursePreview(planCesCourses(study(date, category))[0]!.trip)!.days[0]!.stops;
      const booths = stops.filter((s) => byId.get(s.activityId)!.type === 'booth');
      const lastTalk = Math.max(...stops.filter((s) => !booths.includes(s)).map((s) => s.start));
      assert.ok(booths.length >= 2 && stops.length > booths.length);
      assert.ok(booths.every((s) => s.start < lastTalk), JSON.stringify(stops.map((s) => [s.activityId, s.start])));
    });
});

describe('행사장 사이의 이동 여유', () => {
  it('같은 건물·같은 행사장·다른 행사장을 구별합니다', () => {
    assert.equal(bufferBetween('lvcc-west', 'lvcc-west', cfg), cfg.bufferSameZoneMin);
    assert.equal(bufferBetween('lvcc-west', 'LVCC South Hall', cfg), cfg.bufferCrossZoneMin);
    assert.equal(bufferBetween('Venetian', 'Venetian Expo', cfg), cfg.bufferCrossZoneMin);
    assert.equal(bufferBetween('lvcc-west', 'fontainebleau', cfg), cfg.bufferCrossZoneMin);
    for (const [a, b] of [['lvcc-north', 'Venetian Expo'], ['ARIA', 'LVCC South Hall'], ['ARIA', 'Venetian'], ['fontainebleau', 'Mandalay Bay']] as const)
      assert.equal(bufferBetween(a, b, cfg), cfg.bufferCrossCampusMin);
  });
  it('자동으로 넣은 방문은 다른 행사장까지 정한 여유를 지킵니다', () => {
    const aria = ds.activities.filter((a) => a.facts.venue.zone === 'ARIA' && a.facts.access.kind === 'standard' && a.facts.timing.kind === 'fixed').slice(0, 6);
    let crossings = 0;
    for (const target of aria) {
      if (target.facts.timing.kind !== 'fixed') continue;
      for (const preference of ['booth', 'session'] as const)
        for (const { trip } of planCesCourses(request({ preference, visitDays: [{ date: target.facts.timing.date }], targets: [{ kind: 'session', refId: target.id, priority: 'must' }] })))
          for (const plan of trip.plans) for (const day of plan.days) day.stops.forEach((s, i) => {
            const prev = day.stops[i - 1];
            if (!prev || campus(zone(prev.activityId)) === campus(zone(s.activityId))) return;
            crossings++;
            assert.ok(s.start - prev.end >= cfg.bufferCrossCampusMin, prev.activityId + ' → ' + s.activityId);
          });
    }
    assert.ok(crossings > 0);
  });
  it('고객이 필수로 고른 발표끼리는 여유가 모자라도 빼지 않고 검토안으로 남깁니다', () => {
    const talks = ds.activities.filter((a) => a.facts.access.kind === 'standard' && a.facts.venue.disclosed && a.facts.timing.kind === 'fixed');
    const at = (a: Activity) => a.facts.timing as Extract<Activity['facts']['timing'], { kind: 'fixed' }>;
    const pair = talks.flatMap((a) => talks.filter((b) => {
      const gap = toMin(at(b).start) - toMin(at(a).end);
      return at(a).date === at(b).date && gap >= cfg.bufferCrossZoneMin && gap < cfg.bufferCrossCampusMin &&
        campus(a.facts.venue.zone!) !== campus(b.facts.venue.zone!);
    }).map((b) => [a, b] as const))[0]!;
    const trip = planCesRequest(request({ mode: 'manual', visitDays: [{ date: at(pair[0]).date }],
      targets: pair.map((a) => ({ kind: 'session' as const, refId: a.id, priority: 'must' as const })) }));
    const plan = trip.plans[0]!;
    assert.deepEqual(plan.days[0]!.activityIds, pair.map((a) => a.id));
    assert.deepEqual(plan.missedMust, []);
    const move = plan.days[0]!.stops[1]!.movement!;
    assert.equal(move.status, 'unknown');
    assert.ok(move.gap < move.required);
    assert.equal(plan.selectable, false);
    assert.equal(trip.recommendedPlanId, null);
  });
});

it('1월 7일 종일 일반 참관에는 오후 프로그램도 포함합니다', () => {
  const first = planCesCourses(request({}))[0]!;
  const day = coursePreview(first.trip)!.days[0]!;
  assert.equal(first.id, 'overview');
  assert.ok(day.stops.some(s => s.start < 720));
  assert.ok(day.stops.some(s => s.start >= 780));
  assert.ok(day.stops.length <= cfg.maxStops);
});

it('종일 부스 중심일은 오전과 오후에 나눕니다. 반일·기존 일정·직접 선택 조건을 지킵니다', () => {
  const date = '2027-01-09' as const;
  const sameDay = (extra: Partial<CesRequest>) => {
    const first = planCesCourses(request({visitDays:[{date}], primary:{goal:'trends',topics:['general']}, ...extra}))[0]!;
    return coursePreview(first.trip)!.days[0]!;
  };
  const day = sameDay({});
  assert.ok(day.lunch);
  assert.ok(day.stops.filter(s => s.start < 720).length >= 2);
  assert.ok(day.stops.filter(s => s.start >= 780).length >= 2);
  for (const s of day.stops) {
    assert.ok(s.start >= 540 && s.end <= 960);
    assert.ok(s.start >= day.lunch.end || s.end <= day.lunch.start);
    assert.ok(!s.movement || s.movement.gap >= s.movement.required);
  }
  const half = sameDay({visitDays:[{date,availEnd:'12:00'}]});
  assert.ok(half.stops.length && half.stops.every(s=>s.end <= 720));
  const blocked = sameDay({blockedTimes:[{date,start:'12:00',end:'16:00'}]});
  assert.ok(blocked.stops.length && blocked.stops.every(s=>s.end <= 720));
  const targets = day.stops.map(s => ({kind:'booth' as const, refId:s.activityId, priority:'must' as const}));
  const manual = sameDay({mode:'manual',primary:{goal:'activities'},targets});
  assert.deepEqual(new Set(manual.activityIds),new Set(day.activityIds));
  assert.ok(manual.stops.every(s=>s.isMust));
});
