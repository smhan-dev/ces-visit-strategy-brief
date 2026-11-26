import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { recommend } from '../src/engine/recommend.js';
import { analyzePass, buildCost, priceTier } from '../src/engine/pricing.js';
import { evaluateEligibility } from '../src/engine/eligibility.js';
import { buildMapModel } from '../src/engine/mapModel.js';
import { buildMemo } from '../src/engine/memo.js';
import { briefToDraft, validateAll } from '../src/engine/validate.js';
import { activityLabel, venueText } from '../src/engine/format.js';
import { EXAMPLE_HANBIT, withSessionMust } from '../src/data/examples.js';
import { SAMPLE_DATASET } from '../src/data/sample.js';
import { PRICING } from '../src/data/pricing.js';
import { PLAN_CONFIG } from '../src/config.js';
import type { Activity, Brief, Dataset, RouteOption } from '../src/engine/types.js';

const ds = SAMPLE_DATASET;
const b = (over: Partial<Brief>): Brief => ({ ...EXAMPLE_HANBIT, ...over });
const ids = (o: RouteOption) => o.stops.map((s) => s.activityId);
const act = (id: string) => ds.activities.find((a) => a.id === id)!;

const SDV = 'session-sdv-scale';
const EY = 'session-ey-disposable-car';
const SONATUS = 'booth-sonatus';

describe('사례 1: 한빛모빌리티 · Sonatus 부스 필수', () => {
  const r = recommend(EXAMPLE_HANBIT);
  const primary = r.options[0]!;

  it('Standard $149를 권하고 Premium을 권하지 않는다', () => {
    assert.equal(r.status, 'ok');
    assert.equal(primary.pass.mode, 'standard-only');
    const std = primary.pass.options[0]!;
    assert.equal(std.id, 'standard');
    assert.equal(std.listPrice?.known, 149);
    assert.equal(std.spend.known, 149);
    assert.ok(r.options.every((o) => o.pass.options.every((p) => p.id !== 'premium')), '어느 안도 Premium을 요구하지 않음');
    assert.match(r.headline, /Standard 패스\(\$149\)/);
    assert.doesNotMatch(r.headline, /Premium/);
  });

  it('West #5925 부스가 들어가고 미팅은 미확정으로 표시된다', () => {
    const stop = primary.stops.find((s) => s.activityId === SONATUS)!;
    assert.ok(stop, 'Sonatus 부스가 루트에 있음');
    assert.equal(stop.isMust, true);
    assert.equal(stop.timeKind, 'proposed');
    assert.match(venueText(act(SONATUS)), /West Hall .*#5925/);
    assert.match(stop.meetingNote ?? '', /확정된 것이 없|미확정/);
  });

  it('EY 발표는 같은 홀(West)의 선택지다', () => {
    const inRoute = r.options.some((o) => ids(o).includes(EY));
    const asExtra = r.options.some((o) => o.extras.some((x) => x.activityId === EY && x.relation.includes('같은 홀')));
    assert.ok(inRoute || asExtra);
    assert.equal(act(EY).facts.venue.zone, act(SONATUS).facts.venue.zone);
  });

  it('부스 방문 시각은 10:30~16:30 제안 범위 안의 25분이다', () => {
    for (const o of r.options) {
      for (const s of o.stops.filter((x) => x.timeKind === 'proposed')) {
        assert.equal(s.end - s.start, 25);
        assert.ok(s.start >= 10 * 60 + 30 && s.end <= 16 * 60);
      }
    }
  });
});

describe('사례 2: 같은 입력에서 Sonatus CMO 발표 필수로 변경', () => {
  const r1 = recommend(EXAMPLE_HANBIT);
  const r = recommend(withSessionMust(EXAMPLE_HANBIT));
  const primary = r.options[0]!;

  it('W218 11:00 + Connect2Car 또는 Premium을 권한다', () => {
    assert.equal(r.status, 'ok');
    const stop = primary.stops.find((s) => s.activityId === SDV)!;
    assert.ok(stop);
    assert.equal(stop.start, 11 * 60);
    assert.equal(stop.timeKind, 'official');
    assert.equal(act(SDV).facts.venue.room, 'W218');
    assert.equal(primary.pass.mode, 'standard-or-premium');
    assert.deepEqual(primary.pass.trackIds, ['connect2car']);
    assert.deepEqual(
      primary.pass.options.map((o) => o.id),
      ['standard-tracks', 'premium'],
    );
    assert.match(r.headline, /Connect2Car/);
    assert.match(r.headline, /Premium/);
    assert.match(r.headline, /W218, 11:00/);
  });

  it('추천 패스·동선이 사례 1과 실제로 다르다', () => {
    assert.notEqual(r1.options[0]!.pass.mode, primary.pass.mode);
    assert.notEqual(ids(r1.options[0]!).join(), ids(primary).join());
  });

  it('동시간 EY 발표는 W218과 함께 넣지 않는다', () => {
    for (const o of r.options) assert.ok(!(ids(o).includes(SDV) && ids(o).includes(EY)));
    const sk = primary.skipped.find((s) => s.activityId === EY);
    assert.ok(sk);
    assert.match(sk!.reason, /겹칩니다/);
  });

  it('예산 $300이어도 미확인 추가금을 예산 내라고 단정하지 않는다', () => {
    const st = primary.pass.options.find((o) => o.id === 'standard-tracks')!;
    assert.equal(st.budget.status, 'undetermined');
    assert.equal(st.spend.known, 149);
    assert.equal(st.spend.unknown.length, 1);
    assert.match(st.spend.unknown[0]!.label, /Connect2Car 트랙 추가금/);
    const pr = primary.pass.options.find((o) => o.id === 'premium')!;
    assert.equal(pr.budget.status, 'over');
    assert.equal(pr.budget.diff, 1150);
    const cost = primary.costs.find((c) => c.passOptionId === 'standard-tracks')!;
    assert.match(cost.subtotalLabel, /총액이 아닙니다/);
    assert.doesNotMatch(r.reason, /최저가는|가장 저렴/);
  });

  it('발표를 뺀 안은 부분 충족 대안이며 ‘필수 발표 포기’를 표시한다', () => {
    const partial = r.options.find((o) => o.isPartial);
    assert.ok(partial);
    assert.ok(!ids(partial!).includes(SDV));
    assert.deepEqual(partial!.mustMissed, [SDV]);
    assert.ok(partial!.skipped.some((s) => s.isMust && s.label.startsWith('필수 발표 포기')));
    assert.match(partial!.judgment, /부분 충족 대안/);
    assert.equal(partial!.pass.mode, 'standard-only');
  });
});

describe('사례 3: 트랙 수·시간 충돌·초청 행사', () => {
  const day7 = b({
    date: '2027-01-07',
    role: 'tech',
    outcome: 'tech-review',
    interests: ['sdv', 'simulation'],
    availStart: '10:00',
    availEnd: '17:00',
    targets: [
      { kind: 'session', refId: 'session-vehicle-data-value', priority: 'nice' },
      { kind: 'session', refId: 'session-simulating-road', priority: 'nice' },
    ],
  });

  it('1/7 Vehicle Tech 발표 두 개는 유료 트랙 한 개로 센다', () => {
    const r = recommend(day7);
    const both = r.options.find((o) => ids(o).includes('session-vehicle-data-value') && ids(o).includes('session-simulating-road'));
    assert.ok(both, '두 세션을 모두 담은 안이 있음');
    assert.deepEqual(both!.pass.trackIds, ['vehicle-tech']);
    assert.equal(both!.pass.mode, 'standard-or-premium');
  });

  it('15:00 발표와 15:15 Aptiv를 한 사람이 모두 듣는 안은 없다', () => {
    const r = recommend(day7);
    for (const o of r.options) {
      assert.ok(!(ids(o).includes('session-simulating-road') && ids(o).includes('session-aptiv-beyond-prompt')));
    }
    const mustBoth = recommend({
      ...day7,
      targets: [
        { kind: 'session', refId: 'session-simulating-road', priority: 'must' },
        { kind: 'session', refId: 'session-aptiv-beyond-prompt', priority: 'must' },
      ],
    });
    assert.equal(mustBoth.status, 'conflict');
    assert.ok(mustBoth.conflicts.some((c) => /Simulating the Road Ahead/.test(c.text) && /Beyond the Prompt/.test(c.text)));
    assert.ok(mustBoth.options.length >= 2, '충돌한 필수 목표마다 대안을 보인다');
    assert.ok(mustBoth.options.every((o) => o.isPartial));
  });

  it('1/6 SAE 라운드테이블은 Premium 보유여도 초청 행사로 남는다', () => {
    const r = recommend(
      b({ heldPass: 'premium', targets: [{ kind: 'session', refId: 'invite-sae-roundtable', priority: 'must' }] }),
    );
    const ex = r.exclusions.find((e) => e.activityId === 'invite-sae-roundtable')!;
    assert.ok(ex.codes.includes('invite-only'));
    assert.ok(ex.codes.includes('undisclosed-venue'));
    assert.match(ex.reasons.join(' '), /Premium 패스로도 초청을 대신할 수 없습니다/);
    assert.ok(r.options.every((o) => !ids(o).includes('invite-sae-roundtable')));
    assert.notEqual(r.status, 'ok');
    assert.ok(r.conflicts.some((c) => /초청/.test(c.relax)));
  });

  it('서로 다른 유료 트랙 3개면 Premium으로 전환한다(테스트 전용 합성 데이터)', () => {
    const mk = (id: string, start: string, end: string, trackId: string): Activity => ({
      id,
      type: 'session',
      facts: {
        title: `Synthetic ${id}`,
        descriptionKo: '테스트 전용',
        companyIds: [],
        timing: { kind: 'fixed', date: '2027-01-06', start, end },
        venue: { zone: 'lvcc-west', building: 'LVCC West Hall', room: id, disclosed: true },
        access: { kind: 'track', trackId },
        sources: [{ label: 'test', url: 'https://example.invalid/' }],
        verifiedAt: '2026-11-26',
      },
      planner: { topics: ['sdv'], roles: ['bizdev'], outcomes: ['partner'], question: { default: 'q' } },
    });
    const synth: Dataset = {
      label: '테스트 합성 데이터',
      verifiedAt: '2026-11-26',
      companies: [],
      tracks: [
        { id: 't1', name: 'Track One' },
        { id: 't2', name: 'Track Two' },
        { id: 't3', name: 'Track Three' },
      ],
      activities: [mk('x1', '10:30', '11:00', 't1'), mk('x2', '12:00', '12:30', 't2'), mk('x3', '14:00', '14:30', 't3')],
    };
    const brief = b({
      interests: [],
      targets: ['x1', 'x2', 'x3'].map((refId) => ({ kind: 'session' as const, refId, priority: 'must' as const })),
    });
    const r = recommend(brief, { dataset: synth });
    const o = r.options[0]!;
    assert.equal(o.stops.length, 3);
    assert.equal(o.pass.mode, 'premium-only');
    assert.deepEqual(o.pass.options.map((p) => p.id), ['premium']);
    assert.equal(o.pass.options[0]!.spend.known, 1450);
    const held = recommend({ ...brief, heldPass: 'standard' }, { dataset: synth });
    assert.deepEqual(held.options[0]!.pass.options.map((p) => p.id), ['held-standard-upgrade']);
    // UI에 쓰는 표본에는 합성 행사가 없다.
    assert.ok(SAMPLE_DATASET.activities.every((a) => !a.facts.title.startsWith('Synthetic')));
  });
});

describe('사례 4: 가격 경계·대표단·보유 패스·예외 입력', () => {
  it('11/30까지 149/1450, 12/1부터 349/1750, 행사 후는 구매 불가', () => {
    assert.deepEqual(priceTier('2026-11-30', PRICING), { label: '2026-11-30까지 등록 정가', standard: 149, premium: 1450 });
    assert.equal(priceTier('2026-12-01', PRICING)?.standard, 349);
    assert.equal(priceTier('2026-12-01', PRICING)?.premium, 1750);
    assert.equal(priceTier('2027-01-09', PRICING)?.standard, 349);
    assert.equal(priceTier('2027-01-10', PRICING), null);
    const after = analyzePass([], b({ registrationDate: '2027-01-10' }), ds, PRICING);
    assert.ok(after.options.every((o) => o.unavailable !== null));
    const dec1 = recommend(withSessionMust(b({ registrationDate: '2026-12-01' }))).options[0]!;
    assert.equal(dec1.pass.options.find((o) => o.id === 'standard-tracks')!.spend.known, 349);
    assert.equal(dec1.pass.options.find((o) => o.id === 'premium')!.spend.known, 1750);
    assert.equal(dec1.pass.breakEvenAddonUsd, 1401);
  });

  it('대표단 검토 중이면 할인하지 않고, 확보 시에만 조건부 적용한다', () => {
    const reviewing = analyzePass(['connect2car'], b({ delegation: 'reviewing' }), ds, PRICING);
    assert.equal(reviewing.options.find((o) => o.id === 'standard-tracks')!.spend.known, 149);
    assert.equal(reviewing.options.find((o) => o.id === 'premium')!.spend.known, 1450);
    assert.ok(reviewing.options.every((o) => o.conditional === null));
    assert.match(reviewing.options[0]!.notes.join(' '), /검토 중/);

    const secured = analyzePass(['connect2car'], b({ delegation: 'secured' }), ds, PRICING);
    const st = secured.options.find((o) => o.id === 'standard-tracks')!;
    const pr = secured.options.find((o) => o.id === 'premium')!;
    assert.equal(st.spend.known, 0);
    assert.equal(st.listPrice?.known, 149, '정가와 추가 지출을 분리');
    assert.equal(st.spend.unknown.length, 1, '대표단이어도 트랙 추가금은 미확인');
    assert.equal(pr.spend.known, 1087.5);
    assert.ok(st.conditional && pr.conditional);
    const securedDec = analyzePass([], b({ delegation: 'secured', registrationDate: '2026-12-01' }), ds, PRICING);
    assert.equal(securedDec.options[0]!.spend.known, 0);
    assert.equal(securedDec.options[0]!.listPrice?.known, 349);
  });

  it('이미 일반 등록한 패스에는 대표단 할인을 소급·중복 적용하지 않는다', () => {
    const held = analyzePass([], b({ heldPass: 'standard', delegation: 'secured' }), ds, PRICING);
    assert.equal(held.options[0]!.id, 'held-standard');
    assert.equal(held.options[0]!.spend.known, 0);
    assert.equal(held.options[0]!.conditional, null);
    assert.match(held.options[0]!.notes.join(' '), /소급/);
  });

  it('보유 패스를 중복 청구하지 않는다', () => {
    const prem = recommend(withSessionMust(b({ heldPass: 'premium' }))).options[0]!;
    assert.equal(prem.pass.mode, 'held-covers');
    assert.equal(prem.pass.options[0]!.spend.known, 0);
    assert.equal(prem.pass.options[0]!.listPrice, null);
    assert.equal(prem.pass.options[0]!.budget.status, 'within');

    const std = recommend(withSessionMust(b({ heldPass: 'standard' }))).options[0]!;
    assert.deepEqual(std.pass.options.map((o) => o.id), ['held-standard-tracks', 'held-standard-upgrade']);
    for (const o of std.pass.options) {
      assert.equal(o.spend.known, 0, 'Standard 금액을 다시 더하지 않음');
      assert.ok(o.spend.unknown.length > 0);
    }
    assert.match(std.pass.options[1]!.spend.unknown[0]!.label, /업그레이드 정산 금액/);
    assert.equal(std.pass.options[0]!.budget.status, 'undetermined');
  });

  it('장소 미공개 활동은 동선에 넣지 않는다', () => {
    const e = evaluateEligibility(act('invite-sae-roundtable'), EXAMPLE_HANBIT, PLAN_CONFIG);
    assert.equal(e.eligible, false);
    assert.ok(e.codes.includes('undisclosed-venue'));
    assert.equal(venueText(act('invite-sae-roundtable')), '장소 미공개');
  });

  it('표본 밖 기업·분야는 ‘현재 검증 표본에 없음’으로 남기고 불참이라 하지 않는다', () => {
    const r = recommend(b({ unlisted: [{ name: 'Acme Robotics', kind: 'booth', priority: 'must' }] }));
    const n = r.needsCheck.find((x) => x.label.includes('Acme Robotics'))!;
    assert.ok(n);
    assert.match(n.text, /검토한 자료에 없음/);
    assert.doesNotMatch(n.text, /불참/);
    assert.equal(r.status, 'ok', '표본 밖 기업은 다른 추천을 막지 않는다');

    const other = recommend(b({ interests: [], targets: [], interestOther: '의료기기' }));
    assert.equal(other.status, 'empty');
    assert.match(other.headline, /검토한 자료에 없습니다/);
    assert.equal(other.options.length, 0);
  });

  it('극히 짧은 가용 시간은 충돌 원인과 완화 조건을 보여준다', () => {
    const r = recommend(b({ availStart: '14:00', availEnd: '14:20' }));
    assert.notEqual(r.status, 'ok');
    assert.equal(r.options.length, 0);
    const ex = r.exclusions.find((e) => e.activityId === SONATUS)!;
    assert.ok(ex.codes.includes('booth-no-slot'));
    assert.ok(r.conflicts.length > 0);
    assert.match(r.conflicts[0]!.relax, /25분/);
    assert.ok(r.headline.length > 0 && r.reason.length > 0);
  });

  it('필수 발표가 가용 시간 밖이면 넓힐 시간을 알려준다', () => {
    const r = recommend(withSessionMust(b({ availStart: '12:00' })));
    assert.equal(r.status, 'conflict');
    assert.match(r.conflicts[0]!.relax, /11:00–11:40/);
  });

  it('부족한 입장 예산은 초과액을 보여준다', () => {
    const o = recommend(b({ budgetUsd: 100 })).options[0]!;
    assert.equal(o.pass.options[0]!.budget.status, 'over');
    assert.equal(o.pass.options[0]!.budget.diff, 49);
  });

  it('식비·교통비를 입력하지 않으면 $0이 아니라 미산정이다', () => {
    const o = recommend(EXAMPLE_HANBIT).options[0]!;
    const meals = o.costs[0]!.rows.find((r) => r.label.startsWith('식비'))!;
    assert.equal(meals.status, 'unestimated');
    assert.equal(meals.amount, null);
    assert.match(o.costs[0]!.subtotalLabel, /총액이 아닙니다/);

    const filled = buildCost(o.pass.options[0]!, b({ transportUsd: 30, mealsUsd: 45 }));
    assert.equal(filled.knownSubtotal, 149 + 30 + 45);
    assert.equal(filled.openItems, 0);
    assert.match(filled.subtotalLabel, /항공·숙박·서비스 수수료는 제외/);
  });

  it('예산 미정이면 예산과 비교하지 않는다', () => {
    const o = recommend(b({ budgetUsd: null })).options[0]!;
    assert.equal(o.pass.options[0]!.budget.status, 'no-budget');
  });
});

describe('일관성: 비용·시간표·지도·메모가 같은 루트를 참조', () => {
  const briefs: Brief[] = [
    EXAMPLE_HANBIT,
    withSessionMust(EXAMPLE_HANBIT),
    b({ date: '2027-01-07', role: 'tech', interests: ['simulation', 'physical-ai'], targets: [] }),
    b({ heldPass: 'premium', targets: [] }),
  ];
  it('번호·핀·비용 선택지·텍스트 동선이 서로 맞고 중복안이 없다', () => {
    for (const brief of briefs) {
      const r = recommend(brief);
      const keys = r.options.map((o) => [...ids(o)].sort().join('|'));
      assert.equal(new Set(keys).size, keys.length, '같은 활동 조합(순서만 다른 안) 중복 없음');
      for (const o of r.options) {
        assert.deepEqual(o.stops.map((s) => s.number), o.stops.map((_, i) => i + 1));
        for (let i = 1; i < o.stops.length; i++) assert.ok(o.stops[i]!.start >= o.stops[i - 1]!.end + o.stops[i]!.bufferBeforeMin);
        const map = buildMapModel(o, ds);
        assert.deepEqual(map.pins.map((p) => p.activityId), ids(o));
        assert.deepEqual(map.pins.map((p) => p.number), o.stops.map((s) => s.number));
        assert.equal(map.segments.length, Math.max(0, o.stops.length - 1));
        assert.deepEqual(o.costs.map((c) => c.passOptionId), o.pass.options.map((p) => p.id));
        assert.equal(o.routeText.length, o.stops.length);
        const memo = buildMemo(brief, r, o, ds);
        for (const s of o.stops) assert.ok(memo.includes(activityLabel(act(s.activityId), ds)));
        assert.doesNotMatch(memo, /@|요청 완료|예약 완료/);
        assert.match(memo, /확정된 것이 아닙니다/);
      }
    }
  });

  it('미팅 희망은 일정이 아니며, 같은 기업 부스 정차지를 가리킨다', () => {
    const r = recommend(
      b({
        targets: [
          { kind: 'booth', refId: SONATUS, priority: 'must' },
          { kind: 'session', refId: SDV, priority: 'must' },
          { kind: 'meeting', refId: 'sonatus', priority: 'nice' },
        ],
      }),
    );
    const m = r.meetings.find((x) => x.companyId === 'sonatus')!;
    const booth = r.options[0]!.stops.find((s) => s.activityId === SONATUS)!;
    assert.equal(m.inRouteStopNumber, booth.number);
    assert.match(m.text, /미팅은 확정되지 않았습니다/);
  });

  it('같은 입력은 같은 결과(순수함수)', () => {
    assert.deepEqual(recommend(EXAMPLE_HANBIT), recommend(EXAMPLE_HANBIT));
  });

  it('부스 질문은 고객이 원하는 다음 단계를 따르고, 세션 질문은 역할을 따른다', () => {
    const r = recommend(
      b({
        productCategory: 'vehicle-sensor',
        nextStep: 'joint-validation',
        role: 'bizdev',
        targets: [
          { kind: 'booth', refId: 'booth-dspace', priority: 'must' },
          { kind: 'session', refId: SDV, priority: 'must' },
        ],
      }),
    );
    const stops = r.options[0]!.stops;
    assert.equal(stops.find((s) => s.activityId === 'booth-dspace')!.question, '당사 센서 데이터를 귀사의 검증 환경에서 시험하려면 어떤 형식과 조건이 필요합니까?');
    assert.equal(stops.find((s) => s.activityId === SDV)!.question, '발표에서 말한 표준 데이터 체계에 외부 협력사가 참여하려면 어떤 조건이 필요합니까?');
  });

  it('담지 않은 부스는 자동으로 루트에 들어가지 않는다', () => {
    const r = recommend(b({ targets: [] }));
    for (const o of r.options) assert.ok(o.stops.every((s) => !s.activityId.startsWith('booth-')));
    for (const o of r.options) assert.ok(o.extras.every((x) => !x.activityId.startsWith('booth-')));
  });
});

describe('입력 검증', () => {
  const draft = briefToDraft(EXAMPLE_HANBIT);
  it('예시 프로필은 그대로 통과한다', () => {
    const v = validateAll(draft);
    assert.equal(v.errors.length, 0);
    assert.deepEqual(v.brief, EXAMPLE_HANBIT);
  });
  it('시간 역전·음수·형식 오류를 잡는다', () => {
    assert.ok(validateAll({ ...draft, availStart: '15:00', availEnd: '14:00' }).errors.some((e) => e.field === 'availEnd'));
    assert.ok(validateAll({ ...draft, budgetText: '-5' }).errors.some((e) => e.field === 'budget'));
    assert.ok(validateAll({ ...draft, mealsText: 'abc' }).errors.some((e) => e.field === 'meals'));
    assert.ok(validateAll({ ...draft, budgetText: '' }).errors.some((e) => e.field === 'budget'));
    assert.ok(validateAll({ ...draft, role: '' }).errors.some((e) => e.field === 'role' && e.step === 1));
  });
  it('예산 미정은 null로, 빈 식비는 null(미산정)로 넘긴다', () => {
    const v = validateAll({ ...draft, budgetText: '', budgetUndecided: true, mealsText: '' });
    assert.equal(v.brief?.budgetUsd, null);
    assert.equal(v.brief?.mealsUsd, null);
  });
  it('등록 예정일은 기준일 이후·방문일 이전이어야 한다', () => {
    assert.ok(validateAll({ ...draft, registrationDate: '2026-11-25' }).errors.some((e) => e.field === 'registrationDate'));
    assert.ok(validateAll({ ...draft, registrationDate: '2027-01-08' }).errors.some((e) => e.field === 'registrationDate'));
    assert.equal(validateAll({ ...draft, registrationDate: '2026-12-01' }).errors.length, 0);
  });
});


describe('선택 일정의 미팅 준비 메모', () => {
  it('다른 일정안을 선택하면 해당 안의 방문 순서로 미팅 기업을 안내한다', () => {
    const rec = recommend(EXAMPLE_HANBIT);
    const primary = rec.options[0]!;
    const alternative = rec.options.find((option) => option.id !== primary.id && option.moves < primary.moves)!;
    assert.ok(alternative);
    const booth = alternative.stops.find((stop) => stop.activityId === 'booth-sonatus')!;
    const primaryBooth = primary.stops.find((stop) => stop.activityId === 'booth-sonatus')!;
    assert.notEqual(booth.number, primaryBooth.number);
    const memo = buildMemo(EXAMPLE_HANBIT, rec, alternative, ds);
    assert.ok(memo.includes(`방문 순서 ${booth.number}번에서 공식 경로 확인`));
    assert.ok(memo.includes('담당팀 미팅을 직접 문의할 수 있습니다'));
  });
});
