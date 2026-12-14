import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EXAMPLE_HANBIT } from '../src/data/examples.js';
import { PLAN_CONFIG } from '../src/config.js';
import type { Activity, Brief, Target } from '../src/engine/types.js';
import type { ResolveMovement } from '../src/engine/movement.js';
import { scheduleSet } from '../src/engine/schedule.js';
import { parseUsd } from '../src/engine/validate.js';
import { shortVerdict } from '../src/engine/verdict.js';
import { cesMovement, routeBooths } from '../src/events/ces2027/movement.js';
import { planCesVisit } from '../src/events/ces2027/plan.js';
import { CES_DATASET as ds } from '../src/events/ces2027/program.js';
import { shuttleLeg, visitChoices } from '../src/events/ces2027/visits.js';

// 0332a31 기준 추가 검토(Antigravity F-01~F-10, Codex C-01~C-06)의 재현 입력을 회귀 테스트로 남깁니다.
const S = (refId: string, priority: 'must' | 'nice' = 'must'): Target => ({ kind: 'session', refId, priority });
const B = (refId: string, priority: 'must' | 'nice' = 'must'): Target => ({ kind: 'booth', refId, priority });
const base = (o: Partial<Brief>): Brief => ({ ...EXAMPLE_HANBIT, interests: [], interestCompanies: [], targets: [], date: '2027-01-07', availStart: '09:00',
  availEnd: '18:00', registrationDate: '2026-12-08', budgetUsd: null, heldPass: 'none', ...o });
const act = (id: string) => ds.activities.find((a) => a.id === id)!;
const HEALTH = 'CES27-8e2bc83576d41861';
const STANDARD_TALK = 'CES27-3f5258f49d1b02b4';
const FESTIVAL = 'CES27-2365a195cf12e640';
const COURSE = ds.activities.find((a) => a.facts.access.kind === 'separate-ticket')!.id;
const SWIFT = routeBooths.find((b) => b.facts.venue.booth === '3061')!.id;
const UBER = routeBooths.find((b) => b.facts.venue.booth === '3067')!.id;
const MANTI = visitChoices('0014V00001gaXFvQAM').find((v) => v.activityId)!;

describe('F-01 희망 목록 견적은 방문일·시간·겹침·입장 불가를 반영합니다', () => {
  it('방문일이 다른 회차는 이 방문일의 구매 판단에서 뺍니다', () => {
    for (const priority of ['must', 'nice'] as const) {
      const g = planCesVisit(base({ date: '2027-01-08', heldPass: 'standard', targets: [S(HEALTH, priority)] })).requestedPasses.groups[0]!;
      assert.equal(g.state, 'not-on-visit');
      assert.equal(g.pass, null);
      assert.match(g.timeBlocked[0]!.reason, /방문일/);
    }
  });
  it('같은 시간의 선택 트랙 3개는 하나만 견적에 남기고, 필수끼리 겹치면 구매를 확정하지 않습니다', () => {
    const three = ['CES27-4f5a06e0bfb089cb', 'CES27-bcb79e68cbd75fbc', 'CES27-0397740295b3c6c1'];
    const nice = planCesVisit(base({ targets: three.map((id) => S(id, 'nice')) }));
    const g = nice.requestedPasses.groups[0]!;
    assert.equal(g.pass!.mode, 'standard-or-premium');
    assert.equal(g.pass!.trackIds.length, 1);
    assert.equal(g.timeBlocked.length, 2);
    assert.deepEqual(nice.rec.options[0]!.stops.map((s) => s.activityId), g.selection.filter((i) => !g.timeBlocked.some((b) => b.item === i)).map((i) => i.key));
    assert.equal(planCesVisit(base({ targets: three.map((id) => S(id)) })).requestedPasses.groups[0]!.state, 'must-conflict');
  });
  it('입장 불가로 입력한 외부 행사의 티켓은 합산하지 않습니다', () => {
    const g = planCesVisit(base({ targets: [S(FESTIVAL)], deniedAccess: [FESTIVAL] })).requestedPasses.groups[0]!;
    assert.deepEqual([g.state, g.externalSubtotal, g.lower], ['ineligible', 0, 0]);
  });
});

describe('F-04·F-05 비용 비교와 절대 예산 탐색', () => {
  it('비용 관점은 확정 $1,750 Premium 안이 $350부터 가능한 안을 이기지 않습니다', () => {
    const rec = planCesVisit(base({ budgetPolicy: 'target', targets: ['CES27-bcb79e68cbd75fbc', 'session-vehicle-data-value', HEALTH].map((id) => S(id, 'nice')) })).rec;
    const cost = rec.options.find((o) => o.perspectives.includes('cost'))!;
    assert.equal(Math.min(...cost.pass.options.map((o) => o.spend.known)), 350);
    assert.notEqual(cost.id, rec.options.find((o) => o.pass.mode === 'premium-only')?.id);
  });
  it('혼자서도 절대 예산을 넘는 활동이 탐색 자리를 차지해 무료 활동을 밀어내지 않습니다', () => {
    const paid = ds.activities.filter((a) => a.facts.timing.kind === 'fixed' && a.facts.timing.date === '2027-01-07' && a.facts.access.kind === 'track' && a.facts.venue.zone)
      .map((a) => a.id).sort().slice(0, 12);
    const free = 'CES27-fee0e5caee7e18c7';
    const rec = planCesVisit(base({ heldPass: 'standard', budgetPolicy: 'limit', budgetUsd: 0, targets: [...paid, free].map((id) => S(id, 'nice')) })).rec;
    assert.equal(rec.status, 'ok');
    assert.deepEqual(rec.options[0]!.stops.map((s) => s.activityId), [free]);
  });
});

describe('F-07 같은 건물 구역과 셔틀 운행 경계', () => {
  it('Venetian Expo의 홀 부스와 회차는 같은 건물로 계산합니다', () => {
    const zones = new Set(ds.activities.map((a) => a.facts.venue.zone).filter((z): z is string => !!z && /Venetian Expo|Mandalay/.test(z)));
    assert.deepEqual([...zones].sort(), ['Mandalay Bay', 'Venetian Expo']);
    const p = planCesVisit(base({ heldPass: 'standard', availStart: '09:20', productCategory: 'food-analysis', productName: '식품 검사기', counterpart: 'integration-partner',
      companyVisits: [MANTI.id], targets: [S('CES27-598f9018db8b2b39')] }));
    const o = p.rec.options[0]!;
    assert.equal(o.stops.length, 2);
    assert.equal(o.stops[1]!.transition, 'same-zone');
    assert.equal(o.stops[1]!.movement!.required, PLAN_CONFIG.bufferSameZoneMin);
  });
  it('운행 시간과 겹치는 구간이 배차 간격보다 짧으면 셔틀로 안내하지 않고, 방향별 승차장 경로 미확인을 밝힙니다', () => {
    const west = act(SWIFT);
    const venetian = act(HEALTH);
    assert.equal(shuttleLeg(west, venetian, '2027-01-09', 420, 455), null); // 07:00→07:35, 첫차 07:30
    assert.ok(shuttleLeg(west, venetian, '2027-01-09', 440, 465)); // 07:20→07:45
    assert.equal(shuttleLeg(west, venetian, '2027-01-09', 985, 1020), null); // 16:25→17:00, 막차 16:30
    assert.ok(shuttleLeg(west, venetian, '2027-01-09', 975, 1020));
    // 고객에게 노출되는 문구에는 내부 구역 ID(lvcc-west) 대신 공식 건물명을 쓴다(AGENTS.md).
    assert.match(shuttleLeg(west, venetian, '2027-01-07', 700, 780)!.text, /출발 건물\(LVCC West Hall\)에서 Central Plaza 승차장까지의 경로는 확인하지 않았습니다/);
    // R4-16: 막차(1/7 18:30) 이후 캠퍼스 사이 이동에는 운행 시간 밖이라는 안내가 붙습니다.
    const tmpl = act(HEALTH);
    const at = (id: string, zone: string, start: string, end: string): Activity => ({ ...tmpl, id, facts: { ...tmpl.facts, program: undefined,
      venue: { zone, building: zone, disclosed: true }, timing: { kind: 'fixed', date: '2027-01-07', start, end } } });
    const late = cesMovement(at('lv2', 'lvcc-west', '17:40', '18:40'), at('ve2', 'Venetian', '19:10', '19:40'), '2027-01-07', 1120, 1150);
    assert.ok(late.steps.some((s) => /정규 운행시간 밖/.test(s.text)));
    const back = shuttleLeg(venetian, west, '2027-01-07', 700, 780)!.text;
    assert.match(back, /Sands Avenue 도로변 → Central Plaza/);
    assert.match(back, /Central Plaza에서 도착 건물\(LVCC West Hall\)까지/);
  });
});

describe('F-08·F-09·C-04·C-05·C-06 판정과 설명', () => {
  it('같은 부스를 필수 목표로 지정하면 선택 기업 방문이어도 견적에서 필수입니다', () => {
    const p = planCesVisit(base({ productCategory: 'food-analysis', productName: '식품 검사기', counterpart: 'integration-partner', heldPass: 'standard',
      companyVisits: [MANTI.id], optionalCompanyVisits: [MANTI.id], targets: [B(MANTI.activityId!)] }));
    assert.equal(p.rec.options[0]!.stops[0]!.isMust, true);
    assert.equal(p.requestedPasses.items.find((i) => i.key === MANTI.id)!.priority, 'must');
  });
  it('보유 트랙 2개에 세 번째 트랙을 더하면 개별 트랙이 아니라 Premium이 필요하다고 안내합니다', () => {
    const o = planCesVisit(base({ heldPass: 'standard', ownedTracks: ['vehicle-tech', 'connect2car'], targets: [S(STANDARD_TALK)] })).rec.options[0]!;
    const health = o.extras.filter((e) => { const x = act(e.activityId).facts.access; return x.kind === 'track' && x.trackId === 'Health' && e.status === 'needs-track'; });
    assert.ok(health.length > 0);
    for (const e of health) assert.match(e.note, /Premium\(보유 Standard면 업그레이드\)이 필요합니다/);
  });
  it('대표단 조건부 교육비를 확정 금액처럼 쓰지 않습니다', () => {
    const b = base({ date: '2027-01-09', availStart: '08:00', availEnd: '16:00', targets: [S(COURSE)], budgetPolicy: 'limit', budgetUsd: 845 });
    const deleg = shortVerdict(planCesVisit({ ...b, delegation: 'secured' }).rec, ds);
    assert.match(deleg, /추가 입장비는 \$845입니다/);
    assert.match(deleg, /대표단 전용 경로를 이용할 수 있으면 조건부로 \$495입니다/);
    assert.equal(shortVerdict(planCesVisit(b).rec, ds), '선택한 교육은 별도 구매가 필요합니다. 티켓을 포함한 추가 입장비는 $845입니다.');
  });
  it('교육과 유료 트랙을 함께 담으면 미확인 트랙 추가금을 함께 밝힙니다', () => {
    const rec = planCesVisit(base({ date: '2027-01-09', availStart: '08:00', availEnd: '16:00', heldPass: 'standard', targets: [S(COURSE)] })).rec;
    assert.match(shortVerdict(rec, ds), /\$495/);
    const withTrack = planCesVisit(base({ date: '2027-01-07', targets: [S('session-vehicle-data-value')] })).rec;
    assert.match(withTrack.reason, /트랙 추가금은 공개 단가를 확인하지 못해/);
  });
  it('이미 산 트랙의 회차와 새로 사야 할 트랙의 회차를 나눠 설명합니다', () => {
    const rec = planCesVisit(base({ heldPass: 'standard', ownedTracks: ['vehicle-tech'], targets: [S('session-vehicle-data-value'), S(HEALTH)] })).rec;
    assert.deepEqual(rec.options[0]!.pass.trackIds, ['Health']);
    const access = rec.reasonPoints.filter((x) => x.kind === 'access').map((x) => x.text);
    assert.ok(access.some((t) => /^‘The Invisible Health System’.*Abbott.*Humetrix.*에는 Health 트랙/.test(t)));
    assert.ok(access.some((t) => /Turning Vehicle Data Into Value.*이미 구매한 트랙으로 추가 결제 없이/.test(t)));
    assert.ok(access.every((t) => !/Turning Vehicle Data Into Value.*Health 트랙 또는 Premium/.test(t)));
    assert.equal(shortVerdict(rec, ds), 'The Invisible Health System 발표는 Standard 패스로 입장할 수 없습니다.');
  });
  it('목록 밖 필수가 남으면 필수를 모두 담았다고 쓰지 않습니다', () => {
    const rec = planCesVisit(base({ targets: [S(STANDARD_TALK)], unlisted: [{ name: '목록 밖 발표', kind: 'session', priority: 'must' }] })).rec;
    assert.equal(rec.pendingMustCount, 1);
    assert.doesNotMatch(rec.options[0]!.judgment, /모두 담았습니다/);
    assert.match(rec.options[0]!.judgment, /목록 밖 필수 1개는 확인 대기입니다/);
    assert.match(shortVerdict(rec, ds), /목록 밖 필수 1개는 확인이 필요합니다/);
  });
});

describe('C-01·F-10 분 단위 시각의 부스 배치', () => {
  it('10:31~11:31에 같은 홀 부스 두 곳을 10분 여유로 잇습니다', () => {
    const rec = planCesVisit(base({ heldPass: 'standard', availStart: '10:31', availEnd: '11:31', targets: [B(SWIFT), B(UBER)] })).rec;
    assert.equal(rec.status, 'ok');
    assert.deepEqual(rec.options[0]!.stops.map((s) => [s.start, s.end]), [[631, 656], [666, 691]]);
    // 1분 모자라면 함께 넣지 않습니다.
    assert.equal(planCesVisit(base({ heldPass: 'standard', availStart: '10:31', availEnd: '11:30', targets: [B(SWIFT), B(UBER)] })).rec.status, 'conflict');
    // 5분 단위로 맞출 수 있으면 지금처럼 5분 단위 시각을 씁니다.
    assert.deepEqual(planCesVisit(base({ heldPass: 'standard', availStart: '10:31', availEnd: '12:00', targets: [B(SWIFT)] })).rec.options[0]!.stops.map((s) => s.start), [635]);
  });
  it('근거 있는 이동시간이 5분 단위가 아니어도 들어갈 수 있으면 배치합니다', () => {
    const tmpl = act(STANDARD_TALK);
    const booth0 = act('booth-sonatus');
    const talk: Activity = { ...tmpl, id: 'talk', facts: { ...tmpl.facts, program: undefined, venue: { zone: 'X', building: 'X', disclosed: true }, timing: { kind: 'fixed', date: '2027-01-07', start: '10:00', end: '10:30' } } };
    const booth: Activity = { ...booth0, id: 'booth', facts: { ...booth0.facts, venue: { zone: 'Y', building: 'Y', disclosed: true, booth: 'Y1' } } };
    const src = { label: '합성 실측', url: 'https://example.org/walk' };
    const seven: ResolveMovement = () => ({ minutes: 7, durationSource: src, steps: [{ text: '합성', sources: [src] }] });
    const r = scheduleSet([talk, booth], base({ availStart: '10:00', availEnd: '11:04' }), PLAN_CONFIG, seven);
    assert.deepEqual(r?.placed.map((p) => [p.activity.id, p.start]), [['talk', 600], ['booth', 637]]);
  });
});

describe('C-02·C-03 예산 입력과 외부 티켓 합산', () => {
  it('통화 기호·쉼표만 있거나 쉼표 위치가 틀린 금액을 오류로 돌려줍니다', () => {
    for (const bad of ['$', ',', '100,00', '1,,000', '1,0000']) assert.ok(parseUsd(bad).error, bad);
    for (const [good, v] of [['0', 0], ['300', 300], ['$300', 300], ['1,000', 1000], ['12,500.50', 12500.5], ['$ 1,000', 1000]] as const)
      assert.deepEqual(parseUsd(good), { value: v, error: null }, good);
  });
  it('외부 티켓을 더한 금액으로 각 구매 방법의 예산도 판정합니다', () => {
    const b = base({ budgetPolicy: 'limit', confirmedAccess: [FESTIVAL], availEnd: '23:00', targets: [S(STANDARD_TALK), S(FESTIVAL)] });
    const at400 = planCesVisit({ ...b, budgetUsd: 400 }).requestedPasses.groups[0]!;
    assert.equal(at400.state, 'over-limit');
    assert.deepEqual([at400.decision!.lower, at400.decision!.best!.budget.status, at400.decision!.best!.budget.diff], [450, 'over', 50]);
    const at450 = planCesVisit({ ...b, budgetUsd: 450 }).requestedPasses.groups[0]!;
    assert.deepEqual([at450.state, at450.decision!.best!.budget.diff], ['confirmed', 0]);
  });
});
