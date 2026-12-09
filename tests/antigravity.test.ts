import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EXAMPLE_HANBIT } from '../src/data/examples.js';
import { PLAN_CONFIG } from '../src/config.js';
import { PRICING } from '../src/data/pricing.js';
import type { Activity, Brief, Target } from '../src/engine/types.js';
import type { ResolveMovement } from '../src/engine/movement.js';
import { scheduleSet } from '../src/engine/schedule.js';
import { routeBooths } from '../src/events/ces2027/movement.js';
import { upgradeAlwaysCosts } from '../src/events/ces2027/passPricing.js';
import { planCesVisit } from '../src/events/ces2027/plan.js';
import { CES_DATASET as ds } from '../src/events/ces2027/program.js';
import { shuttleLeg } from '../src/events/ces2027/visits.js';

const S = (refId: string, priority: 'must' | 'nice' = 'must'): Target => ({ kind: 'session', refId, priority });
const base = (over: Partial<Brief>): Brief => ({
  ...EXAMPLE_HANBIT,
  interests: [],
  interestCompanies: [],
  targets: [],
  date: '2027-01-07',
  availStart: '09:00',
  availEnd: '18:00',
  registrationDate: '2026-12-08',
  budgetUsd: null,
  heldPass: 'standard',
  ...over,
});
const act = (id: string) => ds.activities.find((a) => a.id === id)!;

const HEALTH = 'CES27-8e2bc83576d41861'; // 1/7 15:00–15:40 Venetian, Health
const STANDARD_TALK = 'CES27-3f5258f49d1b02b4'; // 1/7 11:00–11:40 West Hall, Standard
const SHARK_TANK = 'CES27-4164b8583de22918'; // 1/8 08:00–19:00 Venetian Expo, includedAfterApproval
const JAN8_TRACK = 'CES27-43453432b6eebc99'; // 1/8 09:00–09:40 Resilient Communities 트랙
const HOLD_JAN6 = 'CES27-0dc78dc70de92cff'; // 1/6 11:45–12:15 층 표기 상충
const TRAININGS = ds.activities.filter((a) => a.facts.access.kind === 'separate-ticket').map((a) => a.id);

describe('N-01..N-04a 희망 목록 견적의 승인 행사·타일 교육·장소 보류·점심 규칙 일치', () => {
  it('N-01 승인 확보 행사(includedAfterApproval)와 겹치는 유료 트랙의 충돌 및 구매 제외를 반영합니다', () => {
    const common: Partial<Brief> = {
      date: '2027-01-08',
      availStart: '07:30',
      availEnd: '20:00',
      heldPass: 'standard',
      confirmedAccess: [SHARK_TANK],
    };
    const bothMust = planCesVisit(base({ ...common, targets: [S(SHARK_TANK, 'must'), S(JAN8_TRACK, 'must')] }));
    assert.equal(bothMust.rec.status, 'conflict');
    assert.equal(bothMust.requestedPasses.groups[0]!.state, 'must-conflict');

    const mustAndNice = planCesVisit(base({ ...common, targets: [S(SHARK_TANK, 'must'), S(JAN8_TRACK, 'nice')] }));
    assert.deepEqual(mustAndNice.rec.options[0]!.stops.map((s) => s.activityId), [SHARK_TANK]);
    const all = mustAndNice.requestedPasses.groups.at(-1)!;
    assert.equal(all.state, 'confirmed');
    assert.deepEqual(all.pass!.trackIds, []);
    assert.deepEqual(all.timeBlocked.map((b) => b.item.key), [JAN8_TRACK]);
  });

  it('N-02 다른 방문일의 동시간대 교육 2개가 당일 유효 패스 견적을 지우지 않습니다', () => {
    const p = planCesVisit(base({
      date: '2027-01-07',
      heldPass: 'none',
      targets: [S(STANDARD_TALK, 'must'), S(TRAININGS[0]!, 'nice'), S(TRAININGS[1]!, 'nice')],
    }));
    const all = p.requestedPasses.groups.at(-1)!;
    assert.equal(all.state, 'confirmed');
    assert.equal(all.lower, 349);
    assert.equal(all.timeBlocked.length, 2);
  });

  it('N-03 장소 보류 회차도 방문일이 다르면 당일 패스 견적에서 제외합니다', () => {
    const p = planCesVisit(base({ date: '2027-01-07', heldPass: 'none', targets: [S(HOLD_JAN6, 'must')] }));
    assert.equal(p.rec.status, 'empty');
    const g = p.requestedPasses.groups[0]!;
    assert.equal(g.state, 'not-on-visit');
    assert.equal(g.pass, null);
    assert.equal(g.lower, 0);
    assert.equal(g.timeBlocked.length, 1);
  });

  it('N-04a 넣으면 점심 여유(40분)가 사라지는 선택 유료 트랙은 구매 판단에서도 뺍니다', () => {
    const p = planCesVisit(base({
      date: '2027-01-07',
      availStart: '09:00',
      availEnd: '14:00',
      heldPass: 'standard',
      targets: [S('CES27-e5be768d9c4f6409', 'must'), S('CES27-03e9cabf7107307d', 'nice')],
    }));
    assert.deepEqual(p.rec.options[0]!.pass.trackIds, []);
    const all = p.requestedPasses.groups.at(-1)!;
    assert.equal(all.state, 'confirmed');
    assert.deepEqual(all.pass!.trackIds, []);
    assert.match(all.timeBlocked[0]!.reason, /점심·휴식 여유/);
  });
});

describe('N-06..N-09 패스별 비교·추가 후보·셔틀 건물명·업그레이드 조건', () => {
  it('N-06 구매안으로 필수 목표에 입장할 수 없을 때도 필수 총수와 미충족 사유를 보존합니다', () => {
    const p = planCesVisit(base({ heldPass: 'standard', targets: [S(HEALTH, 'must')] }));
    const std = p.passPlans.plans.find((x) => x.id === 'standard')!;
    assert.equal(std.status, 'empty');
    assert.equal(std.mustTotal, 1);
    assert.deepEqual(std.mustMissed, [HEALTH]);
    assert.match(std.skipped.find((s) => s.activityId === HEALTH)!.reason, /Health 트랙이 포함되지 않아/);
  });

  it('N-07 트랙 추가 구매안에서 3개 트랙 전환 한도로 빠진 필수 발표를 우선순위나 이동 사유로 오기하지 않습니다', () => {
    const p = planCesVisit(base({
      heldPass: 'none',
      availStart: '09:00',
      availEnd: '17:00',
      targets: [
        S('CES27-4f5a06e0bfb089cb', 'must'),
        S('CES27-695c7984f9635013', 'must'),
        S('CES27-a62270dec50fbbf6', 'must'),
      ],
    }));
    const tracksPlan = p.passPlans.plans.find((x) => x.id === 'tracks')!;
    const dropped = tracksPlan.skipped.find((s) => s.isMust)!;
    assert.match(dropped.reason, /구매안 범위를 넘어 상위 패스 전환이 필요/);
    assert.doesNotMatch(dropped.reason, /우선순위가 낮아|건물 이동을 줄이려고/);
  });

  it('N-08 보유 트랙 2개 상태의 시간 교체(swap) 후보와 절대 예산 $0의 추가 후보를 일관되게 안내합니다', () => {
    const free15 = ds.activities.find((a) =>
      a.facts.timing.kind === 'fixed' && a.facts.timing.date === '2027-01-07' &&
      a.facts.venue.disclosed && a.facts.access.kind === 'standard' && a.facts.timing.start === '15:00')!;
    const swapPlan = planCesVisit(base({
      heldPass: 'standard',
      ownedTracks: ['vehicle-tech', 'connect2car'],
      targets: [S(free15.id, 'nice')],
    })).rec.options[0]!;
    const healthExtra = swapPlan.extras.find((e) => e.activityId === HEALTH)!;
    assert.match(healthExtra.note, /Premium\(보유 Standard면 업그레이드\)도 필요합니다/);
    assert.doesNotMatch(healthExtra.note, /Health 트랙 또는 Premium/);

    const hardZero = planCesVisit(base({
      heldPass: 'standard',
      budgetPolicy: 'limit',
      budgetUsd: 0,
      targets: [S(STANDARD_TALK, 'must')],
    })).rec.options[0]!;
    assert.equal(hardZero.extras.filter((e) => e.status === 'needs-track').length, 0);
  });

  it('N-09 셔틀 승차장 연결 안내에 내부 슬러그 대신 공식 홀 이름을 표시하고, 기구매 트랙 보유 시 업그레이드 양수를 단정하지 않습니다', () => {
    const swift = act(routeBooths.find((b) => b.facts.venue.booth === '3061')!.id);
    const north = ds.activities.find((a) => a.facts.venue.zone === 'lvcc-north')!;
    const venetian = act(HEALTH);
    for (const hall of [swift, north]) {
      const text = shuttleLeg(hall, venetian, '2027-01-07', 700, 780)!.text;
      assert.doesNotMatch(text, /lvcc-/);
      assert.match(text, /LVCC (West|North) Hall/);
    }
    assert.equal(upgradeAlwaysCosts(PRICING, 0), true);
    assert.equal(upgradeAlwaysCosts(PRICING, 1), false);
  });
});

describe('N-10 scheduleSet 비-5분 이동시간 뒤 후속 고정 일정 배치', () => {
  it('이동시간으로 밀린 비격자 시작 시각을 5분 올림하면 뒤 고정 일정과 충돌할 때 정확한 시각으로 배치합니다', () => {
    const tmpl = act(STANDARD_TALK);
    const booth0 = act('booth-sonatus');
    const talk1: Activity = { ...tmpl, id: 'talk1', facts: { ...tmpl.facts, program: undefined, venue: { zone: 'X', building: 'X', disclosed: true }, timing: { kind: 'fixed', date: '2027-01-07', start: '10:00', end: '10:30' } } };
    const booth: Activity = { ...booth0, id: 'booth', facts: { ...booth0.facts, venue: { zone: 'Y', building: 'Y', disclosed: true, booth: 'Y1' } } };
    const talk2: Activity = { ...tmpl, id: 'talk2', facts: { ...tmpl.facts, program: undefined, venue: { zone: 'Y', building: 'Y', disclosed: true }, timing: { kind: 'fixed', date: '2027-01-07', start: '11:12', end: '11:40' } } };
    const src = { label: '실측', url: 'https://example.org/walk' };
    const depResolve: ResolveMovement = (from, _to, _day, depart, start) => ({
      minutes: from.id === 'talk1' ? (start <= depart ? 5 : 7) : 10,
      durationSource: src,
      steps: [{ text: '합성', sources: [src] }],
    });
    const r = scheduleSet([talk1, booth, talk2], base({ availStart: '10:00', availEnd: '12:00' }), PLAN_CONFIG, depResolve);
    assert.deepEqual(r?.placed.map((p) => [p.activity.id, p.start, p.end]), [
      ['talk1', 600, 630],
      ['booth', 637, 662],
      ['talk2', 672, 700],
    ]);
  });
});
