import assert from 'node:assert/strict';
import { it } from 'node:test';
import { matchCompanies, type CompanyRequest } from '../src/engine/companyMatch.js';
import { CES_COMPANY_CATALOG, registrationFor } from '../src/events/ces2027/companyCatalog.js';
import { cesVersion, planCesRequest, type CesRequest } from '../src/events/ces2027/headless.js';
import { supportsOccurrence } from '../src/events/ces2027/intent.js';
import { CES_DATASET } from '../src/events/ces2027/program.js';
import { programRows } from '../src/events/ces2027/programFacts.js';
import { snapshotId } from '../src/events/ces2027/request.js';

const evidence = {
  text: '검증용 기업 근거',
  source: 'https://example.org/evidence',
  section: '제품 취급 표',
  checked: '2026-12-14',
};
const company = {
  id: 'fixture',
  name: '검증용 회사',
  checked: evidence.checked,
  product: evidence,
  directory: evidence.source,
  locations: [],
  participation: null,
  meeting: null,
  business: null,
};
const claim = {
  goal: 'distribute',
  products: ['audio'],
  markets: ['미국'],
  question: '취급 범위는 어디까지입니까?',
  evidence,
};
const request: CesRequest = {
  requestId: 'fixture',
  registrationDate: '2026-12-14',
  visitDays: [{ date: '2027-01-06' }],
  heldPass: 'none',
  primary: { goal: 'activities' },
};
const run = (change: Partial<CesRequest>) => planCesRequest({ ...request, ...change });
const session = (refId: string) => ({ kind: 'session' as const, refId, priority: 'must' as const });

it('거래 역할, 시장, 규격, 사용 환경, 참여 회차를 한 근거 안에서 확인합니다', () => {
  const row = registrationFor(
    {
      ...company,
      reviewedCapabilities: [
        claim,
        { ...claim, goal: 'buy', markets: ['일본'] },
        { ...claim, goal: 'co-develop', standards: ['A'], uses: ['병원'], occurrenceIds: ['CES27-aba1'] },
        { ...claim, goal: 'license', products: ['optics'] },
        { ...claim, goal: 'compare', profileItems: ['P030'] },
      ],
    },
    ['audio'],
  );
  const catalog = { ...CES_COMPANY_CATALOG, registrations: [row] };
  const find = (input: Partial<CompanyRequest>) =>
    matchCompanies(catalog, {
      edition: catalog.edition,
      product: 'audio',
      description: '음성',
      goal: 'distribute',
      requiredMarket: '미국',
      ...input,
    });
  assert.equal(find({}).priority.length, 1);
  assert.equal(find({ goal: 'buy' }).priority.length, 0);
  assert.equal(find({ requiredMarket: '일본' }).conditional.length, 1);
  assert.equal(find({ goal: 'license' }).priority.length, 0);
  assert.equal(find({ goal: 'license', product: 'optics' }).priority.length, 1);
  assert.equal(find({ goal: 'compare', profileItem: 'P030' }).priority.length, 1);
  assert.equal(find({ goal: 'compare', profileItem: 'P023' }).priority.length, 0);
  const joint = find({ goal: 'co-develop', standard: 'A', requiredUse: '병원' }).priority[0]!;
  assert.ok(joint);
  assert.equal(find({ goal: 'co-develop', standard: 'B', requiredUse: '병원' }).priority.length, 0);
  assert.equal(find({ goal: 'co-develop', standard: 'A', requiredUse: '학교' }).priority.length, 0);
  const registrations = [{ id: company.id }];
  assert.ok(supportsOccurrence(joint, { id: 'CES27-aba1', registrations }));
  assert.ok(!supportsOccurrence(joint, { id: 'CES27-aba2', registrations }));
  assert.ok(!supportsOccurrence(joint, { id: 'CES27-aba1', registrations: [] }));
});

it('역할 철회 후 이전 하드코딩으로 복귀하지 않고 불완전한 출처를 거릅니다', () => {
  const known = { ...company, id: '0013A00001eXqrVQAS' };
  assert.ok(registrationFor(known).capabilities.some((c) => c.goal === 'validate'));
  const withdrawn = registrationFor({ ...known, reviewedCapabilities: [] }, ['vehicle-sensor']);
  assert.deepEqual(
    withdrawn.capabilities.map((c) => c.goal),
    ['explore'],
  );
  assert.throws(() =>
    registrationFor({
      ...company,
      reviewedCapabilities: [{ ...claim, evidence: { ...evidence, checked: '' } }],
    }),
  );
  assert.throws(() =>
    registrationFor({ ...company, reviewedCapabilities: [{ ...claim, products: ['unknown'] }] }),
  );
  const before = snapshotId([known]);
  for (const after of [[known, company], [{ ...known, name: '수정' }], []])
    assert.notEqual(snapshotId(after), before);
  assert.throws(() => run({ version: { ...cesVersion, snapshot: 'stale' } }));
});

it('구형 보유권은 재확인을 안내하고 Standard 포함 발표와 다른 보유 트랙을 유지합니다', () => {
  const ownedTracks = ['CONNECTIONS Summit: Business of Smart Home', 'Health', 'Robotics'];
  const change = { heldPass: 'standard' as const, targets: [session('session-ey-disposable-car')] };
  const trip = run({ ...change, ownedTracks });
  assert.equal(trip.recommendedPlanId, 'standard');
  assert.equal(trip.plans.find(p => p.id === 'standard')!.price.confirmedUpper, 0);
  assert.ok(trip.pendingChecks.some(p => p.reason.includes('CONNECTIONS Summit')));
  assert.throws(() => run({ ...change, ownedTracks: ['Unknown Track'] }));
});

it('실제 영수증의 구 상품과 현행 Smart Home 보유권에 서로 다른 트랙 수를 적용합니다', () => {
  const request = {visitDays: [{date:'2027-01-07' as const}], heldPass: 'standard' as const, targets: [session('CES27-94c4d97ea55dd0bd')]};
  const legacy = run({...request, ownedTracks: ['Health','CONNECTIONS Summit: Business of Smart Home']});
  const current = run({...request, ownedTracks: ['Health','Smart Home']});
  assert.ok(legacy.plans.some(p => p.id === 'tracks' && p.pass));
  assert.ok(legacy.pendingChecks.some(c => c.id === 'track/legacy-smart-home'));
  const shortName = run({...request, ownedTracks: ['Health','CONNECTIONS Summit']});
  assert.deepEqual(shortName.pendingChecks, legacy.pendingChecks);
  assert.deepEqual(shortName.plans, legacy.plans);
  assert.ok(!current.plans.some(p => p.id === 'tracks' && p.pass));
  assert.ok(!current.pendingChecks.some(c => c.id === 'track/legacy-smart-home'));
});

it('공식 일정명과 판매 상품이 연결되지 않은 회차는 보유권이나 세 번째 트랙으로 계산하지 않습니다', () => {
  const unknown = programRows.filter((r) => r.track === 'Smart Home');
  assert.equal(unknown.length, 4);
  assert.equal(
    CES_DATASET.activities.filter((a) => a.facts.access.kind === 'track' && !a.facts.access.productUnverified)
      .length,
    103,
  );
  assert.ok(CES_DATASET.tracks.some((t) => t.id === 'Smart Home'));
  assert.ok(unknown.every(row => row.trackProduct === null));
  const summit = 'CONNECTIONS Summit: Business of Smart Home';
  for (const r of unknown) {
    const targets = [session(r.id)];
    for (const ownedTracks of [[], [summit], ['Smart Home'], ['Health', 'Robotics']]) {
      const t = run({ targets, heldPass: 'standard', ownedTracks });
      assert.equal(t.recommendedPlanId, null);
      const option = t.plans.find((p) => p.id === 'tracks')!;
      assert.equal(option.price.confirmedUpper, null);
      assert.ok(!option.selectable);
      assert.deepEqual(option.pass!.trackIds, []);
      assert.deepEqual(option.pass!.pendingTrackIds, [r.id]);
      assert.deepEqual(t.decision.priceChecks.map(c => c.id), ['premium']);
      assert.equal(t.decision.priceChecks[0]!.breakEven, null);
    }
    const held = run({ targets, heldPass: 'premium' });
    assert.equal(held.recommendedPlanId, 'held-premium');
    assert.equal(held.plans[0]!.price.confirmedUpper, 0);
  }
  const all = run({ targets: unknown.map((a) => ({ ...session(a.id), priority: 'nice' })) });
  const review = all.plans.find((p) => p.id === 'tracks')!;
  assert.equal(review.price.knownLower, 350);
  assert.equal(review.pass!.pendingTrackIds!.length, 4);
  assert.equal(review.price.unknown.length, 1);
  assert.equal(all.recommendedPlanId, null);
  assert.equal(all.plans.find((p) => p.id === 'premium')!.price.confirmedUpper, 1750);
});

it('자동 추가 교육비, 필수 도착 위험, 동종 제품 판정의 경계를 지킵니다', () => {
  const ai: Partial<CesRequest> = {
    primary: { goal: 'trends', topics: ['Artificial Intelligence'] },
    visitDays: [{ date: '2027-01-06', availStart: '09:00', availEnd: '09:40' }, { date: '2027-01-09' }],
    budgetPreference: 'basic',
  };
  for (const heldPass of ['none', 'standard', 'premium'] as const) {
    const t = run({ ...ai, heldPass });
    const p = t.plans.find((p) => p.id === t.recommendedPlanId)!;
    assert.equal(p.price.confirmedUpper, heldPass === 'none' ? 350 : 0);
    assert.equal(p.days[1]!.stops.length, 0);
  }
  const paid = run({ ...ai, targets: [session('CES27-4fa390b2900577d4')] });
  assert.equal(paid.plans[0]!.price.confirmedUpper, 845);
  for (const availStart of ['10:00', '10:30']) {
    const t = run({
      primary: { goal: 'validate', products: ['vehicle-sensor'] },
      targets: [session('session-ey-disposable-car')],
      visitDays: [{ date: '2027-01-06', availStart, availEnd: '13:00' }],
    });
    assert.equal(t.recommendedPlanId, 'standard');
    assert.deepEqual(t.plans[0]!.days[0]!.activityIds, ['session-ey-disposable-car', 'booth-dspace']);
  }
  const compare = run({
    primary: { goal: 'compare', business: { sector: 'S04', item: 'P028', roles: ['R03'] } },
  });
  assert.equal(compare.primaryStatus, 'unmet');
  assert.ok(compare.goals[0]!.conditional.length);
});

it('동일 순위의 규격별 요청은 순서에 관계없이 독립 판정합니다', () => {
  const audio = { goal: 'integrate' as const, products: ['audio'] };
  const additional = [audio, { ...audio, standard: '규격 A' }];
  const primary = { goal: 'integrate' as const, products: ['charging'] };
  const a = run({ primary, additional });
  const b = run({ primary, additional: [...additional].reverse() });
  assert.deepEqual(a.objectives, b.objectives);
  assert.deepEqual(a.plans, b.plans);
  assert.equal(a.objectives.length, 3);
  assert.equal(a.objectives.find((o) => o.standard === '규격 A')?.status, 'check');
});

it('형식 오류와 잘못된 보유 상품은 계산 전에 거절합니다', () => {
  for (const change of [
    { visitDays: 'invalid' },
    { targets: [null] },
    { role: 'invalid' },
    { ownedTickets: ['booth-dspace'] },
  ]) {
    try {
      run(change as unknown as Partial<CesRequest>);
      assert.ok(false, '잘못된 입력이 허용되었습니다.');
    } catch (error) {
      assert.ok(error instanceof RangeError);
      assert.match(error.message, /·/);
    }
  }
});

it('기존 하루 입력의 견적도 미확인 판매 상품을 확정하지 않습니다',async()=>{
  const {planCesVisit}=await import('../src/events/ces2027/plan.js');
  const {EXAMPLE_HANBIT}=await import('../src/data/examples.js');
  const d=planCesVisit({...EXAMPLE_HANBIT, registrationDate:'2026-12-14', date:'2027-01-06',
    interests:[], budgetUsd:null, targets:[session('CES27-d7c5a1967b1699e6')]});
  assert.equal(d.requestedPasses.groups[0]!.state,'check-access');
  assert.match(d.rec.headline,/개별 구매 상품/);
});

it('명시적인 탐색 제약은 일반 제품 분류와 병존해도 완화되지 않습니다',()=>{
 const record=registrationFor({...company,reviewedCapabilities:[
   {...claim,goal:'explore',supportingRole:true,uses:['병원'],occurrenceIds:[],question:'해당 조건을 충족합니까?'},
 ]},['audio','charging']);
 const catalog={...CES_COMPANY_CATALOG,registrations:[record]};
 const find=(product:string)=>matchCompanies(catalog,{edition:catalog.edition,goal:'explore',product,description:''});
 const result=find('audio');
 assert.equal(result.priority.length,0);
 assert.equal(result.conditional[0]!.capability.question,'해당 조건을 충족합니까?');
 assert.ok(!supportsOccurrence(result.conditional[0]!,{id:'CES27-000',registrations:[{id:company.id}]}));
 assert.equal(find('charging').priority.length,1);
 assert.throws(()=>registrationFor({...company,reviewedCapabilities:[{...claim,goal:'compare'}]}));
 const compare=registrationFor({...company,reviewedCapabilities:[{...claim,goal:'compare',profileItems:['P030']}]});
 assert.equal(matchCompanies({...catalog,registrations:[compare]},{edition:catalog.edition,goal:'compare',product:'audio',description:''}).priority.length,0);
});

it('사업 품목 코드와 검증된 사용처 동의어만 같은 환경으로 인정합니다', () => {
  const record = registrationFor({
    ...company,
    reviewedCapabilities: [{ ...claim, uses: ['창고', 'P107', '식품 생산 라인'] }],
  });
  const catalog = { ...CES_COMPANY_CATALOG, registrations: [record] };
  const find = (requiredUse: string) =>
    matchCompanies(catalog, {
      edition: catalog.edition,
      goal: 'distribute',
      product: 'audio',
      description: '',
      requiredUse,
    });
  for (const use of ['P161', '창고 운영', '병원', '진료·병원 운영', '식품 생산 라인'])
    assert.equal(find(use).priority.length, 1);
  for (const use of ['P053', '공장', '식품', '외식 운영']) assert.equal(find(use).priority.length, 0);
  assert.throws(() => registrationFor({ ...company, reviewedCapabilities: [{ ...claim, uses: ['P999'] }] }));
});

it('기업 등록과 제품 근거만으로 주제가 다른 발표를 자동 방문에 넣지 않습니다', () => {
  const visitDays = [{ date: '2027-01-07' as const }];
  for (const [product, id] of [
    ['audio', 'CES27-18f574ebc1d06f79'],
    ['automotive-testing', 'CES27-611b9ac283c9abac'],
  ] as const) {
    const primary = { goal: 'explore' as const, products: [product] };
    const auto = run({ visitDays, primary });
    assert.ok(auto.plans.some(p => p.days[0]!.stops.some(s => s.place.booth)));
    for (const p of auto.plans) assert.ok(!p.days[0]!.stops.some(s => s.occurrenceId === id), product);
    const manual = run({ visitDays, primary, mode: 'manual', targets: [session(id)] });
    assert.equal(manual.primaryStatus, 'unmet');
    const stop = manual.plans.flatMap(p => p.days[0]!.stops).find(s => s.occurrenceId === id);
    assert.ok(stop?.mismatch);
    assert.ok(stop.evidence.every(e => e.goal === 'activities'));
  }
});

it('역할에 지정된 회차도 시장이 다르면 직접 근거로 쓸 수 없습니다', () => {
  const occurrence = { id: 'CES27-abc', registrations: [{ id: company.id }] };
  const record = registrationFor({
    ...company, reviewedCapabilities: [{ ...claim, occurrenceIds: [occurrence.id] }],
  });
  const find = (requiredMarket: string) => matchCompanies(
    { ...CES_COMPANY_CATALOG, registrations: [record] },
    { edition: CES_COMPANY_CATALOG.edition, goal: 'distribute', product: 'audio', description: '', requiredMarket },
  );
  assert.ok(supportsOccurrence(find('미국').priority[0]!, occurrence));
  assert.ok(!supportsOccurrence(find('일본').conditional[0]!, occurrence));
});

it('구형 복수 목적 의뢰의 순위와 직접 선택한 회차 설명에도 기업 소속만 사용하지 않습니다', async () => {
  const { prepareCesVisit } = await import('../src/events/ces2027/dayPlan.js');
  const { EXAMPLE_HANBIT } = await import('../src/data/examples.js');
  const legacy = prepareCesVisit({
    ...EXAMPLE_HANBIT,
    productCategory: 'other', productName: '오디오', counterpart: 'product-provider',
    additionalObjectives: [{
      productCategory: 'vehicle-sensor', productName: '차량용 센서', counterpart: 'validation-partner',
      salesMarket: '', note: '', nextStep: 'joint-validation',
    }],
  });
  const id = 'CES27-18f574ebc1d06f79';
  const activity = legacy.dataset.activities.find(a => a.facts.program?.id === id)!;
  assert.ok(!legacy.suggestedSessions.has(activity.id));
  assert.equal(activity.planner.objectiveRank, undefined);
  const result = run({
    visitDays: [{ date: '2027-01-07' }], mode: 'manual', targets: [session(id)],
    primary: { goal: 'trends', categories: ['1|192'] },
  });
  const stop = result.plans.flatMap(p => p.days[0]!.stops).find(s => s.occurrenceId === id);
  assert.ok(stop?.mismatch && stop.companyIds.length);
  assert.ok(stop.evidence.every(e => e.goal === 'activities'));
});

it('한 기업의 여러 유통 근거 중 요청 지역에 맞는 근거를 남기고 거래 확정은 보류합니다', () => {
  const markets = [
    {...claim, markets:['독일']},
    {...claim, markets:['미국'], supportingRole:true},
    {...claim, markets:[], supportingRole:true},
  ];
  for (const ordered of [markets, [...markets].reverse()]) {
    const row = registrationFor({...company, reviewedCapabilities:ordered}, ['audio']);
    const find = (requiredMarket: string) => matchCompanies({...CES_COMPANY_CATALOG,registrations:[row]}, {
      edition:'ces-2027', product:'audio', goal:'distribute', description:'오디오', requiredMarket,
    });
    assert.equal(find('독일').priority.length,1);
    assert.equal(find('미국').priority.length,0);
    assert.deepEqual(find('미국').conditional[0]?.capability.markets,['미국']);
    assert.deepEqual(find('일본').conditional[0]?.capability.markets,[]);
  }
});
