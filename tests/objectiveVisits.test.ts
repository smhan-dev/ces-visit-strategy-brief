import { it } from 'node:test';
import assert from 'node:assert/strict';
import { EXAMPLE_HANBIT } from '../src/data/examples.js';
import type { Brief, VisitObjective } from '../src/engine/types.js';
import { approvedProducts, CES_COMPANY_CATALOG } from '../src/events/ces2027/companyCatalog.js';
import { matchObjectives } from '../src/events/ces2027/objectives.js';
import { planCesTrip, planCesVisit } from '../src/events/ces2027/plan.js';
import { visitChoices } from '../src/events/ces2027/visits.js';

const sensor: VisitObjective = {
  productCategory: 'vehicle-sensor',
  productName: '차량용 센서',
  counterpart: 'validation-partner',
  nextStep: 'joint-validation',
  salesMarket: '',
  note: '',
};
const optics: VisitObjective = {
  productCategory: 'food-analysis',
  productName: '식품 검사기',
  counterpart: 'integration-partner',
  nextStep: 'demo',
  salesMarket: '',
  note: '',
};
const dspaceId = '0013A00001eXqrVQAS';
const dspace = visitChoices(dspaceId).find((v) => v.activityId === 'booth-dspace')!;
const mantis = visitChoices('0014V00001gaXFvQAM').find((v) => v.activityId)!;
const base: Brief = {
  ...EXAMPLE_HANBIT,
  ...optics,
  additionalObjectives: [sensor],
  budgetUsd: null,
  interests: [],
  availStart: '10:30',
  availEnd: '10:55',
  targets: [{ kind: 'booth', refId: 'booth-dspace', priority: 'must' }],
};

it('주력 목적을 바꿔도 2순위에 남은 부스와 질문이 보존되고, 같은 부스를 두 경로로 담아도 한 번만 방문합니다', () => {
  for (const b of [
    base,
    { ...base, targets: [], companyVisits: [dspace.id] },
    { ...base, companyVisits: [dspace.id] },
  ]) {
    const p = planCesVisit(b);
    assert.deepEqual(p.selection.dropped, []);
    assert.deepEqual(p.selection.picked, ['booth-dspace']);
    assert.deepEqual(
      p.rec.options[0]!.stops.map((s) => s.activityId),
      ['booth-dspace'],
    );
    assert.match(p.rec.options[0]!.stops[0]!.question, /센서 데이터를/);
    assert.deepEqual(planCesTrip(b).plans[0]!.missedMust, []);
  }
  for (const excluded of ['booth-dspace', 'ces-2027/' + dspaceId]) {
    const p = planCesVisit({ ...base, companyVisits: [dspace.id], excludedBooths: [excluded] });
    assert.deepEqual(p.selection.picked, []);
    assert.ok(!p.companyMatches.priority.some((m) => m.company.id === dspaceId));
  }
});

it('같은 시간에 한 곳만 방문할 수 있으면 1순위 목적의 부스를 우선하고 필수 지정이 목적 순위보다 앞섭니다', () => {
  for (const [first, second, expected] of [
    [sensor, optics, dspace],
    [optics, sensor, mantis],
  ] as const) {
    const b = {
      ...base,
      ...first,
      additionalObjectives: [second],
      targets: [],
      companyVisits: [dspace.id, mantis.id],
    };
    const secondDay = { date: '2027-01-07' as const, availStart: '08:00', availEnd: '08:10' };
    for (const trip of [planCesTrip(b), planCesTrip({ ...b, visitDays: [b, secondDay] })])
      assert.deepEqual(trip.plans[0]!.days[0]!.activityIds, [expected.activityId]);
    const optionalFirst = planCesTrip({ ...b, optionalCompanyVisits: [expected.id] });
    assert.deepEqual(optionalFirst.plans[0]!.days[0]!.activityIds, [
      (expected === dspace ? mantis : dspace).activityId,
    ]);
  }
});

it('제품과 거래 역할을 각각 다른 목적에서 잘못 조합하지 않습니다', () => {
  const b = {
    ...base,
    ...sensor,
    counterpart: 'buyer' as const,
    additionalObjectives: [{ ...optics, counterpart: 'validation-partner' as const }],
  };
  const result = planCesVisit(b);
  assert.deepEqual(result.selection.picked, []);
  assert.deepEqual(result.companyMatches.priority, []);
});

it('검토된 제품 키만 새 등록에 연결하며 넓은 분류의 다른 제품을 직접 일치로 올리지 않습니다', () => {
  assert.deepEqual(approvedProducts('new-row', ['battery', 'unreviewed-key']), ['battery']);
  assert.deepEqual(approvedProducts('new-row'), []);
  const other = {
    ...base,
    productCategory: 'other' as const,
    counterpart: 'product-provider' as const,
    additionalObjectives: [],
  };
  for (const [productName, key] of [['배터리', 'battery'], ['스마트홈', 'smart-home']] as const) {
    const expected = CES_COMPANY_CATALOG.registrations.filter(r =>
      r.capabilities.some(c => c.goal === 'explore' && !c.supportingRole && c.products.includes(key)));
    const matches = matchObjectives({ ...other, productName }).companyMatches.priority;
    assert.deepEqual(matches.map(m => m.company.id).sort(), expected.map(r => r.id).sort());
    assert.ok(matches.some(m => m.company.name === (key === 'battery' ? 'LeydenJar' : 'Aqara')));
  }
  assert.deepEqual(matchObjectives({ ...other, productName: 'Patriot' }).companyMatches.priority, []);
});

it('유럽 조달 지원 사례는 유통 역할 확인 대기로만 남기고 미국 유통 근거로 확대하지 않습니다', () => {
  const result = matchObjectives({
    ...base,
    additionalObjectives: [],
    counterpart: 'distributor',
    salesMarket: '유럽, 미국',
  });
  const [eu, us] = result.groups[0]!.matches;
  assert.deepEqual(result.companyMatches.priority, []);
  assert.ok(eu!.conditional[0]!.missing.some((r) => r.includes('직접 유통')));
  assert.ok(!eu!.conditional[0]!.missing.some((r) => r.includes('유럽 시장')));
  assert.ok(us!.conditional[0]!.missing.some((r) => r.includes('미국 시장')));
});

it('공식 소개에서 확인한 기술 통합과 시험 서비스를 제품별로 연결합니다', () => {
  const find = (productName: string, counterpart: VisitObjective['counterpart']) =>
    matchObjectives({ ...base, additionalObjectives: [], productCategory: 'other', productName, counterpart })
      .companyMatches;
  for (const [product, role, id] of [
    ['콜드체인', 'integration-partner', '0013A00001YWGF4QAP'],
    ['충전 알고리즘', 'integration-partner', '001Pp00000cRQrnIAG'],
    ['배터리 데이터', 'integration-partner', '001Pp00000cRQrnIAG'],
    ['의료기기 시험', 'validation-partner', '0014V00002JIK5CQAX'],
    ['자동차 시험', 'validation-partner', '0014V00002JIK5CQAX'],
    ['제품 성능 검증', 'validation-partner', '0013000001KaNGeAAN'],
  ] as const) {
    const match = find(product, role).priority.find((m) => m.company.id === id);
    assert.ok(match);
    assert.equal(match.capability.evidence.source, match.company.directory);
    assert.equal(match.capability.evidence.checked, '2026-12-07');
    assert.equal(match.company.meeting, null);
    assert.equal(match.company.participation, null);
  }
  const component = find('차량용 센서', 'validation-partner');
  assert.deepEqual(
    component.priority.map((m) => m.company.name),
    ['dSPACE'],
  );
  assert.ok(component.conditional.some((m) => m.company.name === 'Element' && m.missing.length));
  const sales = find('휴대폰 액세서리', 'distributor');
  assert.ok(sales.priority.some(m => m.company.id === '0013000000ii4tUAAQ'));
  assert.ok(sales.priority.every(m => m.company.name !== 'Libratel Inc.'));
  assert.ok(
    sales.conditional.some(
      (m) => m.company.name === 'Libratel Inc.' && m.missing.some((text) => text.includes('직접 유통')),
    ),
  );
  assert.ok(!visitChoices('0013000001KaMvDAAV').some((v) => v.activityId));
  assert.deepEqual(find('휴대폰 액세서리', 'buyer').priority, []);
});
