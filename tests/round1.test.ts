import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EXAMPLE_HANBIT } from '../src/data/examples.js';
import { PLAN_CONFIG } from '../src/config.js';
import type { Activity, Brief, Target } from '../src/engine/types.js';
import { memoMovement } from '../src/engine/movement.js';
import { scheduleSet } from '../src/engine/schedule.js';
import { briefToDraft, validateAll } from '../src/engine/validate.js';
import { sanitizeDraft } from '../src/store.js';
import { cesMovement, routeBooths } from '../src/events/ces2027/movement.js';
import { planCesVisit } from '../src/events/ces2027/plan.js';
import { CES_DATASET as ds } from '../src/events/ces2027/program.js';
import { visitChoices } from '../src/events/ces2027/visits.js';
import { upgradeAlwaysCosts } from '../src/events/ces2027/passPricing.js';
import { PRICING } from '../src/data/pricing.js';

// 1·2차 독립 검토 잔여 항목의 회귀 테스트. 함수의 존재가 아니라 planCesVisit의 실제 반환값을 확인합니다.
const INSTA = routeBooths.find((b) => b.facts.venue.booth === '20154')!.id;
const HEALTH = 'CES27-8e2bc83576d41861'; // 1/7 15:00–15:40 Venetian, Health 트랙
const MANTI = visitChoices('0014V00001gaXFvQAM').find((v) => v.activityId)!.id; // 네덜란드 공동관 62100
const TUNOPTIX_MEETING = visitChoices('001Pp00001Q9KMmIAN').find((v) => v.id.endsWith('/meeting'))!.id;
const INVITE_0107 = ds.activities.find((a) => a.facts.access.kind === 'invite-only' && a.facts.timing.kind === 'fixed' && a.facts.timing.date === '2027-01-07')!.id;
const COURSE = ds.activities.find((a) => a.facts.access.kind === 'separate-ticket')!.id; // 1/9 $495 교육
const FESTIVAL = 'CES27-2365a195cf12e640'; // Global Hardware Festival, 주최자 티켓 $100
const act = (id: string) => ds.activities.find((a) => a.id === id)!;
const trackOf = (id: string) => { const x = act(id).facts.access; return x.kind === 'track' ? x.trackId : null; };

const healthCase = (over: Partial<Brief>): Brief => ({
  ...EXAMPLE_HANBIT, date: '2027-01-07', interests: [], interestCompanies: [], registrationDate: '2026-12-08', budgetUsd: null,
  availEnd: '15:40', targets: [{ kind: 'booth', refId: INSTA, priority: 'must' }, { kind: 'session', refId: HEALTH, priority: 'nice' }], ...over,
});
const food = (over: Partial<Brief>): Brief => ({
  ...EXAMPLE_HANBIT, productCategory: 'food-analysis', productName: '식품 검사기', counterpart: 'integration-partner', date: '2027-01-07',
  availStart: '09:00', availEnd: '17:00', interests: [], targets: [], heldPass: 'standard', budgetUsd: null, registrationDate: '2026-12-08', ...over,
});

describe('T1 시간상 넣을 수 없는 활동은 구매 판단에서 뺍니다', () => {
  it('14:15 시작: 필수 부스만 남고 Health 구매를 권하지 않습니다', () => {
    const p = planCesVisit(healthCase({ heldPass: 'standard', availStart: '14:15' }));
    const o = p.rec.options[0]!;
    assert.deepEqual(o.stops.map((s) => s.activityId), [INSTA]);
    assert.deepEqual(o.pass.options.map((x) => [x.spend.known, x.spend.unknown.length]), [[0, 0]]);
    const skipped = o.skipped.find((s) => s.activityId === HEALTH)!;
    assert.match(skipped.reason, /계획용 여유 부족/);
    assert.match(skipped.reason, /옮겨도 함께 넣을 수 없습니다/);
    assert.doesNotMatch(skipped.reason, /트랙/);
    const all = p.requestedPasses.groups.at(-1)!;
    assert.equal(all.state, 'confirmed');
    assert.equal(all.lower, 0);
    assert.deepEqual(all.pass!.trackIds, []);
    assert.deepEqual(all.timeBlocked.map((b) => b.item.key), [HEALTH]);
    // 같은 날 다른 유료 트랙 회차도 시간이 맞지 않으면 트랙 구매 대상으로 표시하지 않습니다.
    for (const e of o.extras.filter((x) => trackOf(x.activityId))) if (e.status === 'needs-track') assert.match(e.note, /^시간상 넣을 수 있지만/);
    const tracks = p.passPlans.plans.find((x) => x.id === 'tracks')!;
    assert.deepEqual(tracks.activityIds, [INSTA]);
    assert.equal(tracks.sameStopsAs, 'standard');
  });

  it('13:45 시작: 두 곳을 잇는 안을 허용하되 도착 시각은 미확인이고 셔틀 10분은 배차 간격입니다', () => {
    const p = planCesVisit(healthCase({ heldPass: 'standard', availStart: '13:45' }));
    const o = p.rec.options[0]!;
    assert.deepEqual(o.stops.map((s) => s.activityId), [INSTA, HEALTH]);
    const m = o.stops[1]!.movement!;
    assert.deepEqual([m.gap, m.status, m.minutes], [50, 'unknown', null]);
    const steps = m.steps.map((s) => s.text).join(' ');
    assert.match(steps, /배차 10분/);
    assert.match(steps, /이동시간은 미확인/);
    assert.ok(p.requestedPasses.groups.at(-1)!.pass!.trackIds.includes('Health'));
    assert.deepEqual(p.requestedPasses.groups.at(-1)!.timeBlocked, []);
  });
});

describe('T2 구매안별 방문안과 예산 판정(13:45, 절대 상한 $300)', () => {
  const plansFor = (over: Partial<Brief>) => Object.fromEntries(planCesVisit(healthCase({ availStart: '13:45', budgetUsd: 300, budgetPolicy: 'limit', ...over }))
    .passPlans.plans.map((x) => [x.id, x]));
  it('Standard 보유: Standard만 확정 $0, 트랙 추가·Premium 전환은 두 곳 배치·금액 미확인', () => {
    const p = plansFor({ heldPass: 'standard' });
    assert.deepEqual(Object.keys(p), ['standard', 'tracks', 'premium']);
    assert.deepEqual(p.standard!.activityIds, [INSTA]);
    assert.deepEqual([p.standard!.price.state, p.standard!.price.confirmedUpper], ['confirmed', 0]);
    assert.match(p.standard!.skipped.find((s) => s.activityId === HEALTH)!.reason, /Health 트랙이 포함되지 않아/);
    assert.deepEqual(p.tracks!.activityIds, [INSTA, HEALTH]);
    assert.deepEqual([p.tracks!.price.state, p.tracks!.price.unknown], ['unconfirmed', ['Health 트랙 추가금']]);
    assert.deepEqual(p.premium!.activityIds, [INSTA, HEALTH]);
    assert.deepEqual([p.premium!.price.state, p.premium!.price.unknown], ['unconfirmed', ['Premium 업그레이드 정산 금액']]);
    for (const x of Object.values(p)) assert.equal(x.mustMissed.length, 0);
  });
  it('패스 없음·12/8 등록: Standard $349·Premium $1,750으로 세 안 모두 상한 초과', () => {
    const p = plansFor({ heldPass: 'none' });
    assert.deepEqual(Object.keys(p), ['standard', 'tracks', 'premium']);
    assert.deepEqual([p.standard!.price.state, p.standard!.price.knownLower], ['over-limit', 349]);
    // Health 단가를 몰라도 Standard 기본 금액만으로 초과 판정합니다.
    assert.deepEqual([p.tracks!.price.state, p.tracks!.price.knownLower, p.tracks!.price.unknown], ['over-limit', 349, ['Health 트랙 추가금']]);
    assert.deepEqual([p.premium!.price.state, p.premium!.price.knownLower], ['over-limit', 1750]);
    assert.deepEqual(p.tracks!.activityIds, [INSTA, HEALTH]);
  });
  it('Premium 보유는 보유 Premium 한 가지 안만 비교합니다', () => {
    const p = plansFor({ heldPass: 'premium' });
    assert.deepEqual(Object.keys(p), ['held-premium']);
    assert.deepEqual([p['held-premium']!.price.state, p['held-premium']!.price.confirmedUpper], ['confirmed', 0]);
  });
  it('업그레이드 정산액이 0보다 크다는 판단은 공개 가격표에서 나옵니다', () => {
    assert.equal(upgradeAlwaysCosts(PRICING), true);
    assert.equal(upgradeAlwaysCosts({ ...PRICING, tiers: PRICING.tiers.map((t) => ({ ...t, premium: t.standard })) }), false);
  });
});

describe('T3 미팅 준비와 입장 판단을 분리합니다', () => {
  for (const heldPass of ['standard', 'premium'] as const) it(`${heldPass} 보유: 공개 공동관만 일정에 넣고 추가금 $0`, () => {
    const p = planCesVisit(food({ heldPass, companyVisits: [MANTI, TUNOPTIX_MEETING], targets: [{ kind: 'session', refId: INVITE_0107, priority: 'nice' }] }));
    const o = p.rec.options[0]!;
    assert.deepEqual(o.stops.map((s) => s.activityId), ['ces27-exhibit-M-1-62100']);
    assert.deepEqual(o.pass.options.map((x) => [x.spend.known, x.spend.unknown.length]), [[0, 0]]);
    const [must, all] = p.requestedPasses.groups;
    assert.equal(must!.state, 'confirmed');
    assert.deepEqual(must!.pending, []);
    assert.deepEqual(must!.followUps.map((i) => [i.key, i.followUp]), [[TUNOPTIX_MEETING, 'meeting']]);
    assert.match(must!.followUps[0]!.check ?? '', /신청|확정/);
    // 전체 묶음의 확인 필요는 초청 회차 때문이며 미팅 때문이 아닙니다.
    assert.equal(all!.state, 'check-access');
    assert.deepEqual(all!.pending.map((i) => i.key), [INVITE_0107]);
    assert.ok(o.unverified.every((u) => !/미팅.*확정되었/.test(u)));
  });
});

describe('입장·비용 판정과 사유', () => {
  const course = (over: Partial<Brief>) => planCesVisit({ ...EXAMPLE_HANBIT, date: '2027-01-09', availStart: '08:00', availEnd: '16:00', interests: [],
    heldPass: 'premium', budgetUsd: 300, registrationDate: '2026-12-08', targets: [{ kind: 'session', refId: COURSE, priority: 'must' }], ...over });
  it('별도 교육 $495: 희망 예산 $195 초과, 절대 상한 초과, 기구매 $0. 선택으로 바꿔도 확인된 가격을 유지합니다', () => {
    for (const priority of ['must', 'nice'] as const) {
      const targets: Target[] = [{ kind: 'session', refId: COURSE, priority }];
      const soft = course({ targets });
      assert.equal(soft.rec.status, 'ok');
      assert.match(soft.rec.options[0]!.pass.options[0]!.budget.text, /\$495만으로.*\$195 넘습니다/);
      const hard = course({ targets, budgetPolicy: 'limit' });
      assert.equal(hard.rec.budgetIssue?.kind, 'over-limit');
      assert.match(hard.rec.budgetIssue!.text, /\$495.*\$195 초과/);
      assert.doesNotMatch(hard.rec.budgetIssue!.text, /확인하지 못했습니다/);
      const paid = course({ targets, budgetPolicy: 'limit', ownedTickets: [COURSE] });
      assert.equal(paid.rec.options[0]!.pass.options[0]!.spend.known, 0);
    }
  });
  it('외부 행사: 자격 확보는 티켓 구매가 아니며 남은 조건을 원장 기준으로 밝힙니다', () => {
    const b: Brief = { ...EXAMPLE_HANBIT, date: '2027-01-07', availStart: '09:00', availEnd: '23:00', interests: [], heldPass: 'none', budgetUsd: null,
      registrationDate: '2026-12-08', targets: [{ kind: 'session', refId: FESTIVAL, priority: 'must' }] };
    const cleared = planCesVisit({ ...b, confirmedAccess: [FESTIVAL] });
    const g = cleared.requestedPasses.groups[0]!;
    assert.deepEqual([g.state, g.lower, g.pass], ['confirmed', 100, null]);
    const hold = cleared.rec.conflicts[0]!;
    assert.match(hold.text, /남은 조건: 주최자 티켓 \$100 구매\(구매 전\)/);
    assert.match(hold.text, /StarBase 13:00–22:00/);
    assert.doesNotMatch(hold.text, /CES 패스의 적용 범위/);
    assert.doesNotMatch(hold.relax, /참가 자격과 신청 절차를 확인하십시오/);
    const paid = planCesVisit({ ...b, confirmedAccess: [FESTIVAL], ownedTickets: [FESTIVAL] });
    assert.equal(paid.requestedPasses.groups[0]!.lower, 0);
    assert.match(paid.rec.conflicts[0]!.text, /티켓\(\$100\) 구매를 입력했습니다/);
  });
});

describe('고객의 원래 선택과 현재 계산에 쓰는 선택', () => {
  it('목적을 유통사로 바꾸면 계산에서만 빠지고, 되돌리면 같은 선택과 필수·선택 상태가 돌아옵니다', () => {
    const start = food({ salesMarket: '미국', companyVisits: [MANTI, TUNOPTIX_MEETING], optionalCompanyVisits: [TUNOPTIX_MEETING] });
    const roundTrip = (b: Brief) => validateAll(sanitizeDraft(briefToDraft(b))).brief!;
    const a = planCesVisit(roundTrip(start));
    assert.deepEqual(a.visits.map((v) => v.id).sort(), [MANTI, TUNOPTIX_MEETING].sort());
    const switched = roundTrip({ ...start, counterpart: 'distributor' });
    const b = planCesVisit(switched);
    assert.deepEqual(b.visits, []);
    assert.deepEqual(b.inactiveVisits.map((v) => v.id).sort(), [MANTI, TUNOPTIX_MEETING].sort());
    assert.ok(b.inactiveVisits.every((v) => /조건을 되돌리면 다시 반영합니다/.test(v.reason)));
    assert.ok(b.rec.options.every((o) => o.stops.every((s) => s.activityId !== 'ces27-exhibit-M-1-62100')));
    assert.ok(b.requestedPasses.items.every((i) => i.kind !== 'company'));
    // 계산은 저장값을 바꾸지 않습니다.
    assert.deepEqual(switched.companyVisits, [MANTI, TUNOPTIX_MEETING]);
    const back = planCesVisit(roundTrip({ ...switched, counterpart: 'integration-partner' }));
    assert.deepEqual(back.inactiveVisits, []);
    assert.deepEqual(back.requestedPasses.items.filter((i) => i.kind === 'company').map((i) => [i.key, i.priority]).sort(),
      [[MANTI, 'must'], [TUNOPTIX_MEETING, 'nice']].sort());
    assert.deepEqual(back.rec.options[0]!.stops.map((s) => s.activityId), ['ces27-exhibit-M-1-62100']);
  });
  it('같은 공동관의 두 기업은 방문지 한 곳으로 세고 기업별 필수·선택을 유지합니다', () => {
    const exx = visitChoices('001Pp00002UWP94IAH').find((v) => v.activityId)!.id;
    const ley = visitChoices('0014V00003NBBl1QAH').find((v) => v.activityId)!.id;
    const p = planCesVisit(food({ productCategory: 'other', counterpart: 'product-provider', productName: '전력 설비 감시', companyVisits: [exx, ley], optionalCompanyVisits: [ley] }));
    assert.equal(p.rec.options[0]!.stops.length, 1);
    assert.equal(p.rec.options[0]!.stops[0]!.isMust, true);
    assert.deepEqual(p.requestedPasses.items.filter((i) => i.kind === 'company').map((i) => i.priority), ['must', 'nice']);
  });
});

describe('구매안 비교의 후보 보존과 기존 규칙 유지', () => {
  it('Standard로 걸러진 모빌리티 사업모델 유료 발표가 Premium 비교에서 사라지지 않습니다', () => {
    for (const heldPass of ['none', 'standard'] as const) {
      const p = planCesVisit({ ...EXAMPLE_HANBIT, date: '2027-01-07', availStart: '09:00', availEnd: '17:00', interests: ['mobility-business'], targets: [],
        heldPass, budgetUsd: null, registrationDate: '2026-12-08' });
      const tracked = (ids: string[]) => ids.filter((id) => trackOf(id) === 'vehicle-tech');
      assert.equal(tracked(p.rec.options[0]?.stops.map((s) => s.activityId) ?? []).length, 0);
      const premium = p.passPlans.plans.find((x) => x.id === 'premium')!;
      assert.ok(tracked(premium.activityIds).length >= 2);
      // 같은 트랙의 여러 발표는 트랙 하나로 셉니다.
      assert.deepEqual(premium.option!.pass.trackIds, ['vehicle-tech']);
      assert.ok(premium.purchases.every((o) => o.id === 'premium' || o.id === 'held-standard-upgrade'));
    }
  });
  it('초청 전용 회차는 어느 구매안에도 넣지 않습니다', () => {
    const p = planCesVisit(food({ heldPass: 'none', targets: [{ kind: 'session', refId: INVITE_0107, priority: 'must' }, { kind: 'session', refId: HEALTH, priority: 'nice' }] }));
    for (const x of p.passPlans.plans) assert.ok(!x.activityIds.includes(INVITE_0107));
  });
});

describe('이동 판정 재사용', () => {
  const tmpl = act(HEALTH);
  const fixed = (id: string, zone: string, start: string, end: string): Activity => ({ ...tmpl, id,
    facts: { ...tmpl.facts, program: undefined, access: { kind: 'standard' }, venue: { zone, building: zone, disclosed: true }, timing: { kind: 'fixed', date: '2027-01-07', start, end } } });
  it('출발·도착 방향과 셔틀 운행 시각을 보존합니다', () => {
    const lv = fixed('lv', 'lvcc-west', '17:00', '18:00');
    const ve = fixed('ve', 'Venetian', '18:30', '19:00');
    const memo = memoMovement(cesMovement)!;
    const during = memo(lv, ve, '2027-01-07', 1080, 1110);
    const after = memo(lv, ve, '2027-01-07', 1120, 1150);
    const reverse = memo(ve, lv, '2027-01-07', 1080, 1110);
    assert.ok(during.steps.some((s) => /Tech Express/.test(s.text)));
    assert.ok(after.steps.every((s) => !/Tech Express/.test(s.text)));
    assert.ok(after.steps.some((s) => /정규 운행시간 밖/.test(s.text)));
    assert.deepEqual(reverse, cesMovement(ve, lv, '2027-01-07', 1080, 1110));
    assert.equal(memo(lv, ve, '2027-01-07', 1080, 1110), during);
  });
  it('기억 장치를 써도 일정 배치 결과가 같습니다', () => {
    const memo = memoMovement(cesMovement);
    const brief = healthCase({ availStart: '09:00', availEnd: '18:00' });
    const sets = [[INSTA, HEALTH], [INSTA, 'CES27-0fb7254414b69233', HEALTH], ['ces27-exhibit-M-1-62100', INSTA, 'CES27-31f22b6abe1b5410']];
    for (const ids of sets) {
      const acts = ids.map(act);
      assert.deepEqual(scheduleSet(acts, brief, PLAN_CONFIG, memo)?.placed.map((x) => [x.activity.id, x.start]),
        scheduleSet(acts, brief, PLAN_CONFIG, cesMovement)?.placed.map((x) => [x.activity.id, x.start]));
    }
  });
});
