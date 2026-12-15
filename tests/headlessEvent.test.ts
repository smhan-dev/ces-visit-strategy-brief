import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createCatalogPlanner, planDailyPassTrip, planEvent, type EventCatalog, type EventRequest, type VisitActivity } from '../src/headless/index.js';
import type { CompanyCatalog, CompanyRegistration } from '../src/engine/companyMatch.js';

// 검수용 가상 행사. 실제 기업, 입장권, 운영시간을 나타내지 않습니다.
const edition = 'seoul-demo-2027';
const date = '2027-06-15';
const source = 'https://example.org/demo-program';
const evidence = { text: '가상 행사 등록 및 제공 역량', section: '등록업체 검수 표', source };
function registration(id: string, goal: 'integrate' | 'distribute', market: string): CompanyRegistration {
  return {
    id, name: id, checked: '2027-06-01', directory: source, product: evidence,
    participation: evidence, meeting: null, locations: [id],
    capabilities: [{ goal, products: ['tester'], markets: [market], evidence, question: '협업 조건은 무엇입니까?' }],
  };
}
const companies: CompanyCatalog = {
  edition, version: '1', vocabulary: { tester: ['검사기'] },
  registrations: [
    registration('supplier', 'integrate', '미국'),
    registration('sales', 'distribute', '미국'),
    registration('local-sales', 'distribute', '한국'),
  ],
};

function activity(id: string, start: number, options: Partial<VisitActivity> = {}): VisitActivity {
  return { id, name: id, date, companyIds: [], placeId: 'hall', timing: { kind: 'fixed', start, end: start + 30 },
    admission: ['day'], approvalRequired: false, sourceId: 'program', ...options };
}
const talks = ['talk-a', 'talk-b', 'talk-c'];
const catalog: EventCatalog = {
  companies, timezone: 'Asia/Seoul', currency: 'KRW', dates: [date],
  sources: [{ id: 'program', url: source, section: '가상 행사 일정 및 입장표', asOf: '2027-06-01' }],
  passes: [{ id: 'day', name: '1일 입장권', sales: [{ from: '2027-06-01', through: date, amount: 20_000, sourceId: 'program' }] }],
  places: ['hall', 'annex'].map((id) => ({ id, name: id, sourceId: 'program' })), legs: [],
  activities: [
    activity('supplier-booth', 480, { companyIds: ['supplier'] }),
    activity('sales-booth', 480, { companyIds: ['sales'] }),
    ...talks.map((id, i) => activity(id, 540 + i * 45)),
    activity('buyer-meeting', 690, { approvalRequired: true }),
    activity('annex-talk', 690, { placeId: 'annex' }),
  ],
};
const brief: EventRequest = {
  editionId: edition, version: companies.version, date, registrationDate: '2027-06-08', window: { start: 480, end: 735 },
  company: { goal: 'integrate', product: 'tester', description: '검사기', requiredMarket: '미국' },
  heldPassIds: ['day'], targets: talks.map((id) => ({ id, priority: 'must' })),
  budget: { amount: 0, currency: 'KRW' },
};
const run = (changes: Partial<EventRequest> = {}, event: EventCatalog = catalog) =>
  planEvent(createCatalogPlanner(event), { ...brief, ...changes });
function chosen(result: ReturnType<typeof run>) {
  const plan = result.plans.find((item) => item.id === result.recommendedPlanId);
  assert.ok(plan, '실행 가능한 추천안이 있어야 합니다.');
  return plan;
}

describe('화면 없이 호출하는 가상 행사', () => {
  it('원화 1일권 보유자는 추가 결제 없이 같은 날 세 발표와 기술 공급사 부스를 방문합니다', () => {
    const result = run();
    assert.equal(result.editionId, edition);
    assert.equal(result.version, '1');
    assert.equal(result.currency, 'KRW');
    assert.equal(result.timezone, 'Asia/Seoul');
    const plan = chosen(result);
    assert.deepEqual(plan.purchasePassIds, []);
    assert.equal(plan.price.state, 'confirmed');
    assert.equal(plan.price.knownLower, 0);
    assert.equal(plan.price.confirmedUpper, 0);
    assert.deepEqual(plan.missedMust, []);
    assert.deepEqual(plan.schedule.stops.map((s) => s.id), ['supplier-booth', ...talks]);
    assert.deepEqual(result.companyMatches.priority.map((m) => m.key), [edition + '/supplier']);
  });

  it('미국 유통 파트너를 찾는 의뢰로 바꾸면 근거와 추천 부스가 함께 바뀝니다', () => {
    const result = run({ company: { ...brief.company, goal: 'distribute' } });
    assert.deepEqual(result.companyMatches.priority.map((m) => m.key), [edition + '/sales']);
    assert.deepEqual(result.companyMatches.conditional.map((m) => m.key), [edition + '/local-sales']);
    assert.deepEqual(chosen(result).schedule.stops.map((s) => s.id), ['sales-booth', ...talks]);
  });

  it('1일권이 없으면 2만원을 한 번만 청구하고 절대 예산 초과도 표시합니다', () => {
    const buy = chosen(run({ heldPassIds: [], budget: { amount: 20_000, currency: 'KRW' } }));
    assert.deepEqual(buy.purchasePassIds, ['day']);
    assert.equal(buy.price.knownLower, 20_000);
    assert.equal(buy.price.confirmedUpper, 20_000);
    assert.equal(buy.price.sourceId, 'program');
    assert.deepEqual(buy.missedMust, []);
    const below = run({ heldPassIds: [], budget: { amount: 19_999, currency: 'KRW' } });
    const extra = below.plans.find((p) => p.purchasePassIds.includes('day'))!;
    assert.equal(extra.price.state, 'over-limit');
    assert.notEqual(below.recommendedPlanId, extra.id);
  });

  it('가격 미공개인 입장권은 예산 내 확정으로 표시하지 않습니다', () => {
    const day = catalog.passes[0]!;
    const event = { ...catalog, passes: [{ ...day, sales: day.sales.map((s) => ({ ...s, amount: null })) }] };
    const result = run({ heldPassIds: [] }, event);
    const extra = result.plans.find((p) => p.purchasePassIds.includes('day'))!;
    assert.equal(extra.price.state, 'unconfirmed');
    assert.equal(extra.price.confirmedUpper, null);
  });

  it('승인제 상담회는 입장권 보유 여부와 별도로 해당 회차 승인 여부를 확인합니다', () => {
    const targets = [...brief.targets, { id: 'buyer-meeting', priority: 'must' as const }];
    const blocked = run({ targets }).plans.find((p) => p.purchasePassIds.length === 0)!;
    assert.ok(blocked.omitted.some((m) => m.id === 'buyer-meeting' && m.reason === 'approval-required'));
    assert.ok(blocked.missedMust.includes('buyer-meeting'));
    const confirmed = chosen(run({ targets, approvedActivityIds: ['buyer-meeting'] }));
    assert.ok(confirmed.schedule.stops.some((s) => s.id === 'buyer-meeting'));
    assert.deepEqual(confirmed.missedMust, []);
  });

  it('두 건물 사이 근거가 없는 구간은 확정 일정에서 제외하고 방향·일자가 맞는 출처를 주면 연결합니다', () => {
    const targets = [...brief.targets, { id: 'annex-talk', priority: 'must' as const }];
    const oneWay = { from: 'annex', to: 'hall', date, minutes: 15, source: 'program' };
    const otherDay = '2027-06-16';
    const wrongDay = { ...oneWay, from: 'hall', to: 'annex', date: otherDay };
    for (const legs of [[], [oneWay], [wrongDay]]) {
      const plan = run({ targets }, { ...catalog, dates: [date, otherDay], legs }).plans.find((p) => p.purchasePassIds.length === 0)!;
      assert.ok(plan.missedMust.length > 0);
      assert.ok(!plan.schedule.stops.some((s) => s.id === 'annex-talk'));
      const omitted = plan.omitted.find((o) => o.id === 'annex-talk')!;
      assert.equal(omitted.reason, 'movement-unverified');
      assert.deepEqual(omitted.missingLegs, [{ from: 'hall', to: 'annex' }]);
    }
    const routed = chosen(run({ targets }, { ...catalog, legs: [{ ...oneWay, from: 'hall', to: 'annex' }] }));
    assert.deepEqual(routed.missedMust, []);
    assert.equal(routed.schedule.stops.at(-1)!.movement!.minutes, 15);
  });

  it('다른 회차가 같은 패스·장소·기업 번호를 써도 그 회차 가격과 기업 근거만 반환합니다', () => {
    const second = 'other-demo-2027';
    const other: EventCatalog = { ...catalog, currency: 'EUR', timezone: 'Europe/Paris',
      companies: { ...companies, edition: second, registrations: companies.registrations.map((r) => ({ ...r, name: '새 등록 ' + r.id })) },
      passes: [{ ...catalog.passes[0]!, sales: [{ from: '2027-06-01', through: date, amount: 15, sourceId: 'program' }] }],
    };
    const result = run({ editionId: second, heldPassIds: [], budget: { amount: 15, currency: 'EUR' } }, other);
    assert.equal(result.currency, 'EUR');
    assert.equal(chosen(result).price.confirmedUpper, 15);
    assert.equal(result.companyMatches.priority[0]!.company.name, '새 등록 supplier');
    assert.equal(result.companyMatches.priority[0]!.key, second + '/supplier');
    assert.throws(() => run({}, other));
    assert.throws(() => run({ editionId: second }, other)); // 원화 예산을 유로로 묵시적으로 해석할 수 없습니다.
  });

  it('오래된 자료 버전·타 회차 날짜·없는 방문 활동·없는 보유권을 거절합니다', () => {
    assert.throws(() => run({ version: 'old' }));
    assert.throws(() => run({ date: '2027-01-07' }));
    assert.throws(() => run({ targets: [{ id: 'CES27-unknown', priority: 'nice' }] }));
    assert.throws(() => run({ heldPassIds: ['premium'] }));
    assert.throws(() => run({ company: { ...brief.company, excluded: ['other-edition/supplier'] } }));
  });
});

describe('구매할 수 있는 두 패스 비교', () => {
  const day = catalog.passes[0]!;
  const products: EventCatalog = {
    ...catalog,
    passes: [
      { ...day, sales: [
        { from: '2027-06-01', through: '2027-06-08', amount: 20_000, sourceId: 'program' },
        { from: '2027-06-09', through: date, amount: 25_000, sourceId: 'program' },
      ] },
      { id: 'plus', name: '추가 발표 입장권', sales: [{ from: '2027-06-01', through: date, amount: 50_000, sourceId: 'program' }] },
    ],
    activities: [
      activity('open-session', 480, { admission: 'open' }),
      activity('main-session', 540, { admission: ['day', 'plus'] }),
      activity('extra-session', 600, { admission: ['plus'], companyIds: ['supplier'] }),
    ],
  };
  const open = { id: 'open-session', priority: 'must' as const };
  const main = { id: 'main-session', priority: 'must' as const };
  const extra = { id: 'extra-session', priority: 'nice' as const };
  const request = { heldPassIds: [], budget: null, targets: [open, main] };

  it('등록일이 각 판매 기간의 경계에 걸리면 그날 적용되는 가격으로 원하는 회차를 충족하는 저가권을 고릅니다', () => {
    for (const [registrationDate, cost] of [['2027-06-01', 20_000], ['2027-06-08', 20_000],
      ['2027-06-09', 25_000], [date, 25_000]] as const) {
      const result = run({ ...request, registrationDate }, products);
      const best = chosen(result);
      assert.deepEqual(best.purchasePassIds, ['day']);
      assert.equal(best.price.confirmedUpper, cost);
      assert.deepEqual(best.missedMust, []);
      const plus = result.plans.find((p) => p.purchasePassIds.includes('plus'))!;
      assert.ok(plus.schedule.stops.some((s) => s.id === extra.id), '자동 추가된 부스·발표만으로 고가권 결제를 권하지 않습니다.');
    }
  });

  it('고객이 유료 회차도 직접 담으면 고가권을 추천하고, 예산 상한 밖이면 차이와 제외 사유를 보존합니다', () => {
    const both = { ...request, targets: [open, main, extra] };
    const affordable = run({ ...both, budget: { currency: 'KRW', amount: 50_000 } }, products);
    assert.deepEqual(chosen(affordable).purchasePassIds, ['plus']);
    const limited = run({ ...both, budget: { currency: 'KRW', amount: 20_000 } }, products);
    const cheap = chosen(limited);
    assert.deepEqual(cheap.purchasePassIds, ['day']);
    assert.ok(cheap.omitted.some((o) => o.id === extra.id && o.reason === 'pass-required'));
    const expensive = limited.plans.find((p) => p.purchasePassIds.includes('plus'))!;
    assert.equal(expensive.price.state, 'over-limit');
    assert.equal(expensive.price.knownLower, 50_000);
    assert.ok(expensive.schedule.stops.some((s) => s.id === extra.id));
    assert.deepEqual(expensive.missedMust, []);
  });

  it('판매 구간 밖에서 무료 공개 회차만 가능하면 구매 가능 상품을 만들지 않고 미충족 필수와 사유를 알립니다', () => {
    const registrationDate = '2027-05-31';
    const noSale = run({ ...request, registrationDate }, products);
    assert.deepEqual(noSale.plans.map((p) => p.purchasePassIds), [[]]);
    assert.equal(noSale.recommendedPlanId, null);
    const free = noSale.plans.find(p => p.id === noSale.previewPlanId)!;
    assert.equal(free.price.confirmedUpper, 0);
    assert.deepEqual(free.schedule.stops.map((s) => s.id), [open.id]);
    assert.deepEqual(free.missedMust, [main.id]);
    assert.ok(free.omitted.some((o) => o.id === main.id && o.reason === 'pass-required'));

    const owned = chosen(run({ ...request, heldPassIds: ['day'], registrationDate }, products));
    assert.deepEqual(owned.missedMust, []);
    assert.equal(owned.price.confirmedUpper, 0);
  });
});

describe('행사별 묶음 판매 규칙', () => {
  const day = catalog.passes[0]!;
  const event: EventCatalog = { ...catalog, passes: [day, { ...day, id: 'lab', name: '실습 입장권' }],
    activities: [activity('talk', 540, { admission: ['day'] }), activity('lab-work', 600, { admission: ['lab'] })] };
  const request: EventRequest = { ...brief, heldPassIds: [], budget: { currency: 'KRW', amount: 30_000 },
    targets: event.activities.map((a) => ({ id: a.id, priority: 'must' })) };
  const bundle = { id: 'combo', name: '발표·실습 묶음', passIds: ['day', 'lab'], amount: 28_000, sourceId: 'program' };

  it('각 단독권으로 한 곳씩 방문할 수 있는 두 필수 회차에 할인된 묶음 가격으로 모두 입장합니다', () => {
    const planner = createCatalogPlanner(event, { additionalOffers: (data, input) =>
      data.companies.edition === edition && input.registrationDate === request.registrationDate ? [bundle] : [] });
    const result = planEvent(planner, request);
    const best = chosen(result);
    assert.deepEqual(best.purchasePassIds, ['day', 'lab']);
    assert.equal(best.price.knownLower, 28_000);
    assert.equal(best.price.confirmedUpper, 28_000);
    assert.equal(best.price.sourceId, 'program');
    assert.deepEqual(best.missedMust, []);
    assert.deepEqual(best.schedule.stops.map((s) => s.id), ['talk', 'lab-work']);
    const singles = result.plans.filter((p) => p.purchasePassIds.length === 1);
    assert.equal(singles.length, 2);
    assert.ok(singles.every((p) => p.missedMust.length === 1 && p.price.confirmedUpper === 20_000));

    const below = planEvent(planner, { ...request, budget: { currency: 'KRW', amount: 27_999 } });
    assert.equal(below.plans.find((p) => p.purchasePassIds.length === 2)!.price.state, 'over-limit');
    assert.equal(below.recommendedPlanId, null);
    assert.equal(below.plans.find(p => p.id === below.previewPlanId)!.missedMust.length, 1);
  });

  it('묶음 견적에 출처 없음·잘못된 패스나 상품 ID·음수 금액이 있으면 거절합니다', () => {
    for (const changes of [{ id: '' }, { sourceId: 'unknown' }, { amount: -1 }, { passIds: ['day', 'bad'] }]) {
      assert.throws(() => planEvent(createCatalogPlanner(event, { additionalOffers: () => [{ ...bundle, ...changes }] }), request));
    }
    assert.throws(() => planEvent(createCatalogPlanner(event, { additionalOffers: () => [bundle, bundle] }), request));
  });
});

it('같은 자동 방문 목적을 덜 충족하는 가격 미확인권과 초과 미리보기를 구별합니다',()=>{
 const event:EventCatalog={...catalog,passes:[...catalog.passes,{id:'vip',name:'VIP',
 sales:[{from:date,through:date,amount:null,sourceId:'program',knownLower:10000,positiveFee:true}]}],
 activities:[activity('first',500,{companyIds:['supplier'],admission:['day','vip']}),activity('second',590,{companyIds:['supplier']})]};
 const request={registrationDate:date,targets:[],heldPassIds:[],budget:null};
 const p=run(request,event);
 assert.equal(p.recommendedPlanId,'buy/day');
 const limited=run({...request,budget:{amount:10000,currency:'KRW'}},event);
 assert.equal(limited.recommendedPlanId,null);
 assert.ok(limited.previewPlanId);
 assert.equal(limited.plans.find(p=>p.id==='buy/vip')!.price.state,'over-limit');
});

it('추가 요금이 반드시 드는 일정은 예산이 소진되면 제외하며 같은 유연 부스를 반복하지 않습니다',()=>{
 const next='2027-06-16';
 const event:EventCatalog={...catalog,dates:[date,next],passes:[...catalog.passes,{id:'vip',name:'VIP',
 sales:[{from:'2027-06-01',through:next,amount:null,sourceId:'program'}]}],
 activities:[activity('must',510),activity('extra',560,{date:next,admission:['vip']}),
 ...[date,next].map(date=>activity('booth'+date,600,{date,companyIds:['supplier'],timing:{kind:'flexible',start:600,end:700,duration:25}}))]};
 const days=[date,next].map(date=>({date,window:brief.window,heldPassIds:[] as string[]}));
 const q={...brief,days,targets:[{id:'must',priority:'must' as const},{id:'extra',priority:'nice' as const}],budget:{amount:20000,currency:'KRW'}};
 const uncertain=planDailyPassTrip(event,q);
 assert.equal(uncertain.recommendedPlanId,null);
 assert.equal(uncertain.confirmedTotal,null);
 assert.equal(uncertain.missedMust.length,0);
 const paid=planDailyPassTrip({...event,passes:event.passes.map(p=>p.id==='vip'
   ? {...p,sales:p.sales.map(s=>({...s,positiveFee:true}))} : p)},q);
 assert.ok(paid.recommendedPlanId);
 assert.equal(paid.confirmedTotal,20000);
 const held=planDailyPassTrip(event,{...q,days:days.map(d=>({...d,heldPassIds:['day','vip']}))});
 assert.equal(held.days.flatMap(d=>d.plan.schedule.stops).filter(s=>s.id.startsWith('booth')).length,1);
 assert.equal(held.confirmedTotal,0);
});

it('같은 필수 회차에서 저렴할 수 있는 미정 상품은 단일일과 복수일 모두 정가 확정을 보류합니다', () => {
  const next = '2027-06-16';
  const event: EventCatalog = {
    ...catalog,
    dates: [date, next],
    passes: [
      {
        id: 'track',
        name: 'track',
        sales: [
          {
            from: date,
            through: next,
            sourceId: 'program',
            amount: null,
            knownLower: 350,
            positiveFee: true,
          },
        ],
      },
      {
        id: 'premium',
        name: 'premium',
        sales: [{ from: date, through: next, sourceId: 'program', amount: 1750 }],
      },
    ],
    activities: [
      activity('first', 540, { admission: ['track', 'premium'] }),
      activity('second', 600, { date: next, admission: ['track', 'premium'] }),
    ],
  };
  const days = [date, next].map((date) => ({ date, heldPassIds: [], window: brief.window }));
  const q = {
    ...brief,
    registrationDate: date,
    heldPassIds: [],
    targets: [{ id: 'first', priority: 'must' as const }],
    budget: null,
  };
  assert.equal(run(q, event).recommendedPlanId, null);
  for (const count of [1, 2]) {
    const t = planDailyPassTrip(event, {
      ...q,
      days: days.slice(0, count),
      targets: event.activities.slice(0, count).map((a) => ({ id: a.id, priority: 'must' })),
    });
    assert.equal(t.recommendedPlanId, null);
    assert.equal(t.confirmedTotal, null);
    assert.equal(t.knownLower, 350 * count);
    assert.ok(
      t.days.every((d) => d.plan.id === 'buy/track' && d.alternatives.some((a) => a.id === 'buy/premium')),
    );
  }
  const above = {
    ...event,
    passes: event.passes.map((p) =>
      p.id === 'track' ? { ...p, sales: p.sales.map((s) => ({ ...s, knownLower: 1750 })) } : p,
    ),
  };
  assert.equal(planDailyPassTrip(above, { ...q, days: days.slice(0, 1) }).confirmedTotal, 1750);
});

describe('같은 가격 하한에서 미확인 상품의 추가 방문', () => {
  for (const positiveFee of [false, true]) for (const extra of ['requested', 'automatic', 'none']) {
    it('하한 포함 ' + !positiveFee + ' · ' + extra + ' · 하루와 이틀', () => {
      const tomorrow = '2027-06-16';
      const event: EventCatalog = {
        ...catalog, dates: [date, tomorrow],
        passes: [...catalog.passes, { id: 'vip', name: '추가권',
          sales: [{ from: '2027-06-01', through: date, amount: null, sourceId: 'program',
            knownLower: 20_000, positiveFee }] }],
        activities: [
          activity('first', 480, { admission: ['day', 'vip'] }),
          activity('second', 540, { admission: ['vip'], companyIds: extra === 'automatic' ? ['supplier'] : [] }),
          activity('last', 600, { date: tomorrow }),
        ],
      };
      const request: EventRequest = { ...brief, heldPassIds: [], requireCompanyVisit: false,
        budget: { amount: 20_000, currency: 'KRW' }, targets: [{ id: 'first', priority: 'must' }] };
      if (extra === 'requested') request.targets = [...request.targets, { id: 'second', priority: 'nice' }];
      const one = run(request, event);
      const pending = !positiveFee && extra !== 'none';
      assert.equal(one.plans.find(p => p.id === 'buy/vip')!.price.state, positiveFee ? 'over-limit' : 'unconfirmed');
      assert.equal(one.recommendedPlanId, pending ? null : 'buy/day');
      const two = planDailyPassTrip(event, { ...request,
        targets: [...request.targets, { id: 'last', priority: 'must' }],
        days: [{ date, window: brief.window, heldPassIds: [] },
          { date: tomorrow, window: brief.window, heldPassIds: ['day'] }] });
      assert.equal(two.days.length, 2);
      assert.equal(two.recommendedPlanId === null, pending);
      assert.equal(two.days[0]!.plan.id, pending ? 'buy/vip' : 'buy/day');
      assert.equal(two.confirmedTotal, pending ? null : 20_000);
    });
  }
});
