import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EXAMPLE_HANBIT } from '../src/data/examples.js';
import type { Brief, Priority, Target } from '../src/engine/types.js';
import { briefToDraft, validateAll } from '../src/engine/validate.js';
import { planCesVisit } from '../src/events/ces2027/plan.js';
import { CES_DATASET as ds } from '../src/events/ces2027/program.js';

// Codex 인수 검증(2026-12-09, 대상 9820ba6)에서 재현한 구매 판단 반례의 회귀 테스트.
// 입력은 Codex 재현 코드(07-round1-acceptance.mjs)와 같고, planCesVisit의 실제 반환값을 확인합니다.
// 새로 더한 반환 필드는 수정 전 코드에서도 컴파일되도록 느슨한 형식으로 읽습니다.
const loose = (x: unknown) => x as Record<string, any>;

const HEALTH = 'CES27-8e2bc83576d41861'; // 1/7 15:00–15:40, Health 트랙
const INSTA = ds.activities.find((a) => a.type === 'booth' && a.facts.venue.booth === '20154')!.id;
const COURSE = ds.activities.find((a) => a.facts.access.kind === 'separate-ticket')!; // 1/9 $495 교육
const FESTIVAL = 'CES27-2365a195cf12e640'; // 1/7 Global Hardware Festival, 주최자 티켓 $100
const VEHICLE = 'session-vehicle-data-value'; // 1/7 11:00–11:40, Vehicle Tech 트랙
const FIVE = ['CES27-d398c1baf5343b2b', VEHICLE, 'CES27-220d0c2ce4b4c964', 'CES27-b403b96b75eca8f5', 'session-simulating-road'];

const base: Brief = {
  ...EXAMPLE_HANBIT, productCategory: 'other', productName: '현장 조사', counterpart: 'product-provider',
  date: '2027-01-07', registrationDate: '2026-12-08', availStart: '08:00', availEnd: '18:00',
  heldPass: 'standard', budgetUsd: null, interests: [], interestCompanies: [], targets: [],
};
const target = (refId: string, priority: Priority = 'must', kind: Target['kind'] = 'session'): Target => ({ refId, priority, kind });
const run = (over: Partial<Brief>) => {
  const v = validateAll(briefToDraft({ ...base, ...over }));
  assert.ok(v.brief, JSON.stringify(v.errors));
  return planCesVisit(v.brief);
};
type Plan = ReturnType<typeof run>;
const planOf = (p: Plan, id: string) => p.passPlans.plans.find((x) => x.id === id);
const lastGroup = (p: Plan) => p.requestedPasses.groups.at(-1)!;
/** 견적에 실제로 남은 활동(시간 판정으로 뺀 활동 제외) */
const quotedIds = (g: Plan['requestedPasses']['groups'][number]) => {
  const blocked = new Set(g.timeBlocked.map((b) => b.item.activity?.id));
  return g.selection.flatMap((i) => i.activity && !blocked.has(i.activity.id) ? [i.activity.id] : []).sort();
};

describe('X1 동시간대 발표: 견적은 추천 일정이 고른 발표를 따릅니다', () => {
  it('Standard 포함 발표와 유료 트랙 발표가 같은 시각이면 추천과 견적이 같은 활동을 씁니다', () => {
    const eligible = ds.activities.filter((a) => a.facts.venue.disclosed && a.facts.timing.kind === 'fixed' && a.facts.timing.date === base.date);
    let tested = 0;
    const disagreements: string[] = [];
    for (const included of eligible.filter((a) => a.facts.access.kind === 'standard')) {
      const ti = included.facts.timing as { start: string; end: string };
      for (const paid of eligible.filter((a) => {
        const t = a.facts.timing as { start: string; end: string };
        return a.facts.access.kind === 'track' && t.start === ti.start && t.end === ti.end;
      })) {
        const p = run({ availStart: ti.start, availEnd: ti.end, targets: [target(included.id, 'nice'), target(paid.id, 'nice')] });
        tested++;
        const stops = p.rec.options[0]?.stops.map((s) => s.activityId).sort() ?? [];
        const g = p.requestedPasses.groups[0]!;
        if (stops.length && JSON.stringify(quotedIds(g)) !== JSON.stringify(stops))
          disagreements.push(`${included.id}/${paid.id}: 일정 ${stops.join(',')} · 견적 ${quotedIds(g).join(',')} · 트랙 ${g.pass?.trackIds.join(',')}`);
      }
    }
    assert.equal(tested, 115);
    assert.deepEqual(disagreements, []);
  });

  it('09:00 The Courage to Pivot 일정이면 Food Tech Summit 트랙을 견적하지 않고 이유를 남깁니다', () => {
    const kept = 'CES27-2e14f8ec4cbb2abc', paid = 'CES27-0397740295b3c6c1';
    const t = ds.activities.find((a) => a.id === paid)!.facts.timing as { start: string; end: string };
    const p = run({ availStart: t.start, availEnd: t.end, targets: [target(kept, 'nice'), target(paid, 'nice')] });
    assert.deepEqual(p.rec.options[0]!.stops.map((s) => s.activityId), [kept]);
    const g = p.requestedPasses.groups[0]!;
    assert.deepEqual(g.pass!.trackIds, []);
    assert.equal(g.state, 'confirmed');
    assert.deepEqual(g.timeBlocked.map((b) => b.item.key), [paid]);
    assert.match(g.timeBlocked[0]!.reason, /먼저 담은 선택 방문/);
  });
});

describe('X2 필수 5곳을 채운 뒤에도 선택 활동을 시간 판정합니다', () => {
  it('필수 5곳 + 동시간대 Health 선택: 전체 견적에서 Health를 빼고 이유를 남깁니다', () => {
    const p = run({ ownedTracks: ['vehicle-tech'], targets: [...FIVE.map((id) => target(id)), target(HEALTH, 'nice')] });
    assert.deepEqual(p.rec.options[0]!.stops.map((s) => s.activityId), FIVE);
    const all = lastGroup(p);
    assert.equal(all.title, '필수와 선택 방문 전체');
    assert.deepEqual(all.pass!.trackIds, []);
    assert.equal(all.state, 'confirmed');
    assert.equal(all.lower, 0);
    assert.deepEqual(all.timeBlocked.map((b) => b.item.key), [HEALTH]);
    // 시간 판정을 상한보다 먼저 봅니다(필수 한 곳을 뺀 대조군과 같은 종류의 이유).
    assert.match(all.timeBlocked[0]!.reason, /필수 방문 ‘.+’ 일정과 계획용 이동 여유를 지키며 함께 넣을 수 없어/);
  });
});

describe('X3 절대 상한에서 같은 패스로 예산 안의 방문안을 보입니다', () => {
  it('Insta360 필수·교육 선택·상한 $300: Standard 안은 부스만 $0, $495 안은 초과 대안으로 남습니다', () => {
    const p = run({ date: (COURSE.facts.timing as { date: Brief['date'] }).date, budgetUsd: 300, budgetPolicy: 'limit', availEnd: '16:00',
      targets: [target(INSTA, 'must', 'booth'), target(COURSE.id, 'nice')] });
    assert.deepEqual(p.rec.options[0]!.stops.map((s) => s.activityId), [INSTA]);
    const std = planOf(p, 'standard')!;
    assert.deepEqual(std.activityIds, [INSTA]);
    assert.equal(std.mustMet.length, 1);
    assert.equal(std.price.state, 'confirmed');
    assert.equal(std.price.knownLower, 0);
    const alt = loose(std).budgetAlternative;
    assert.ok(alt, '예산을 넘는 안을 대안으로 보존합니다');
    assert.equal(alt.kind, 'over-limit');
    assert.deepEqual([...alt.activityIds].sort(), [COURSE.id, INSTA].sort());
    assert.equal(alt.price.state, 'over-limit');
    assert.equal(alt.price.knownLower, 495);
  });
});

describe('X4 구매안에 넣을 활동이 없어도 필수와 제외 사유를 반환합니다', () => {
  it('Health 필수·Standard 보유: Standard만 사용 안은 필수 1건 미충족과 트랙 사유를 남깁니다', () => {
    const p = run({ targets: [target(HEALTH)] });
    const std = planOf(p, 'standard')!;
    assert.equal(std.option, null);
    assert.equal(std.mustTotal, 1);
    assert.deepEqual(std.mustMissed, [HEALTH]);
    const skip = std.skipped.find((s) => s.activityId === HEALTH)!;
    assert.ok(skip.isMust);
    assert.match(skip.reason, /Health 트랙이 포함되지 않아 넣을 수 없습니다/);
    // 트랙을 포함한 안과 같은 필수 수를 셉니다.
    assert.equal(planOf(p, 'tracks')!.mustTotal, 1);
  });
});

describe('X5 추가 구매가 방문을 바꾸지 않으면 그렇게 표시합니다', () => {
  it('14:15 시작: 트랙 추가·Premium 안은 추가 구매 실익이 없고 실제 구매는 보유 Standard입니다', () => {
    const p = run({ availStart: '14:15', availEnd: '15:40', targets: [target(INSTA, 'must', 'booth'), target(HEALTH, 'nice')] });
    for (const id of ['tracks', 'premium']) {
      const x = loose(planOf(p, id));
      assert.equal(x.sameStopsAs, 'standard');
      assert.equal(x.noExtraBenefit, true, id);
    }
    assert.equal(loose(planOf(p, 'tracks')).purchaseLabel, '보유 Standard');
    assert.equal(loose(planOf(p, 'standard')).noExtraBenefit, false);
  });

  it('13:45 시작: 트랙 추가안은 발표를 더하므로 실익 있음으로 둡니다', () => {
    const p = run({ availStart: '13:45', availEnd: '15:40', budgetUsd: 300, budgetPolicy: 'limit',
      targets: [target(INSTA, 'must', 'booth'), target(HEALTH, 'nice')] });
    const tracks = loose(planOf(p, 'tracks'));
    assert.deepEqual(tracks.activityIds, [INSTA, HEALTH]);
    assert.equal(tracks.noExtraBenefit, false);
    assert.match(tracks.purchaseLabel, /Health/);
  });
});

describe('X6 방문일과 다른 날 외부 행사 티켓은 이 방문일 견적에서 뺍니다', () => {
  it('지난 외부 행사의 승인 미입력·입장 불가가 오늘의 필수 방문 구매를 막지 않습니다', () => {
    const today = 'CES27-4164b8583de22918';
    const festival = 'CES27-2365a195cf12e640';
    const brief = { date: '2027-01-08' as const, availStart: '07:30', availEnd: '20:00',
      heldPass: 'standard' as const, confirmedAccess: [today], targets: [target(today), target(festival, 'nice')] };
    for (const deniedAccess of [[], [festival]]) {
      const all = lastGroup(run({...brief, deniedAccess}));
      assert.equal(all.state, 'confirmed');
      assert.equal(all.lower, 0);
      assert.deepEqual(all.pending, []);
      assert.deepEqual(all.timeBlocked.map((b) => b.item.key), [festival]);
    }
    const onlyPast = lastGroup(run({...brief, targets:[target(festival)]}));
    assert.equal(onlyPast.state, 'not-on-visit');
  });

  it('1/8 방문에 1/7 Global Hardware Festival 필수·자격 확보: $100을 견적하지 않습니다', () => {
    const p = run({ date: '2027-01-08', targets: [target(FESTIVAL)], confirmedAccess: [FESTIVAL] });
    const g = p.requestedPasses.groups[0]!;
    assert.equal(g.lower, 0);
    assert.equal(g.externalSubtotal, 0);
    assert.equal(g.state, 'not-on-visit');
    assert.deepEqual(g.timeBlocked.map((b) => b.item.key), [FESTIVAL]);
  });

  it('같은 날(1/7)이면 주최자 티켓 $100을 그대로 견적합니다', () => {
    const p = run({ targets: [target(FESTIVAL)], confirmedAccess: [FESTIVAL] });
    const g = p.requestedPasses.groups[0]!;
    assert.equal(g.lower, 100);
    assert.equal(g.state, 'confirmed');
    assert.deepEqual(g.timeBlocked, []);
  });
});

describe('X7 엔진이 자동 추천한 유료 발표에도 트랙 구매안을 비교합니다', () => {
  const topic: Partial<Brief> = { heldPass: 'none', interests: ['mobility-business'], availStart: '11:00', availEnd: '11:40' };
  it('패스 미보유·모빌리티 사업모델 관심: Standard + Vehicle Tech 트랙 안이 Premium과 함께 나옵니다', () => {
    const p = run(topic);
    const tracks = planOf(p, 'tracks');
    assert.ok(tracks, 'Standard + 트랙 구매안이 있어야 합니다');
    assert.deepEqual(tracks!.activityIds, [VEHICLE]);
    assert.equal(tracks!.price.knownLower, 350);
    assert.ok(tracks!.price.unknown.some((u) => /Vehicle Tech/.test(u)));
    assert.deepEqual(planOf(p, 'premium')!.activityIds, [VEHICLE]);
  });

  it('같은 발표를 고객이 선택으로 담은 경우와 트랙 구매안의 방문·금액이 같습니다', () => {
    const inferred = planOf(run(topic), 'tracks');
    const selected = planOf(run({ ...topic, targets: [target(VEHICLE, 'nice')] }), 'tracks')!;
    assert.deepEqual(inferred?.activityIds, selected.activityIds);
    assert.deepEqual(inferred?.price, selected.price);
  });
});

describe('X8 이미 산 트랙이 있으면 업그레이드 정산액이 양수라고 단정하지 않습니다', () => {
  it('보유 트랙 2개 + Health 필수·상한 $0: 확인된 금액만으로 초과라고 판정하지 않습니다', () => {
    const p = run({ ownedTracks: ['vehicle-tech', 'connect2car'], budgetUsd: 0, budgetPolicy: 'limit', targets: [target(HEALTH)] });
    const prem = planOf(p, 'premium')!;
    assert.deepEqual(prem.activityIds, [HEALTH]);
    assert.equal(prem.price.knownLower, 0);
    assert.equal(prem.price.state, 'unconfirmed');
    assert.equal(p.requestedPasses.groups[0]!.state, 'unconfirmed');
  });

  it('보유 트랙이 없으면 공개 가격표 근거로 정산액을 양수로 봅니다(현재 정책 유지)', () => {
    const p = run({ ownedTracks: [], budgetUsd: 0, budgetPolicy: 'limit', availStart: '13:45', availEnd: '15:40',
      targets: [target(INSTA, 'must', 'booth'), target(HEALTH, 'nice')] });
    const prem = planOf(p, 'premium')!;
    assert.equal(prem.price.state, 'over-limit');
  });
});
