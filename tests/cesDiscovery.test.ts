import { it } from 'node:test';
import assert from 'node:assert/strict';
import { cesVersion, planCesRequest, type CesRequest } from '../src/events/ces2027/headless.js';
import { visitChoices } from '../src/events/ces2027/visits.js';
import { CES_COMPANY_CATALOG } from '../src/events/ces2027/companyCatalog.js';

const request: CesRequest = {
  version: cesVersion, requestId: 'discovery', registrationDate: '2026-12-15', heldPass: 'none',
  visitDays: [{date: '2027-01-07', availStart: '10:15', availEnd: '12:00'}],
  primary: {goal: 'buy', products: ['audio'], markets: ['미국']},
};
const run = (options: Partial<CesRequest> = {}) => planCesRequest({...request, ...options});

it('구매 의사와 제품 탐색을 분리하고, 직접 담아도 구매 권고로 바꾸지 않습니다', () => {
  const result = run();
  assert.equal(result.primaryStatus, 'unmet');
  assert.equal(result.recommendedPlanId, null);
  assert.equal(result.plans.length, 0);
  const {picks, price} = result.discovery!;
  assert.equal(price.confirmedUpper, 350);
  assert.equal(picks.length, 3);
  assert.equal(new Set(picks.map(c => c.activityId)).size, picks.length);
  for (const c of picks) {
    assert.equal(c.tier, 0);
    assert.ok(c.product.text && c.product.section && c.product.source.startsWith('https://'));
    assert.ok(visitChoices(c.companyId).some(v => v.id === c.visitId && v.activityId === c.activityId));
    assert.ok(c.map.startsWith('https://'));
    assert.deepEqual(c.slots, [{date:'2027-01-07', start:'10:15', end:'12:00'}]);
  }
  const first = picks[0]!;
  const added = run({targets:[{kind:'booth',refId:first.visitId,priority:'nice'}]});
  assert.equal(added.primaryStatus, 'unmet');
  assert.equal(added.recommendedPlanId, null);
  const p = added.plans[0]!;
  assert.equal(p.selectable,false);
  assert.equal(p.price.confirmedUpper,350);
  assert.deepEqual(p.days[0]!.stops[0]!.companyIds,[first.companyId]);
  assert.ok(!added.discovery?.picks.some(c => c.activityId === first.activityId));
});

it('탐색에도 기업 제외, 부스 제외, 입장 거절과 보유권, 절대 예산을 적용합니다', () => {
  const [a,b,c] = run().discovery!.picks;
  const result = run({excludedCompanies:[cesVersion.editionId+'/'+a!.companyId],
    excludedActivities:[b!.activityId], deniedAccess:[c!.activityId], heldPass:'premium'});
  assert.equal(result.discovery!.price.confirmedUpper,0);
  for (const p of result.discovery!.picks) {
    assert.ok(p.companyId !== a!.companyId && p.activityId !== b!.activityId && p.activityId !== c!.activityId);
  }
  assert.equal(run({budgetPolicy:'limit',budgetUsd:349}).discovery!.price.state,'over-limit');
  assert.equal(run({excludedCompanies:CES_COMPANY_CATALOG.registrations.map(c=>c.id)}).discovery,null);
});

it('가용 시간이 짧거나 개장 전이면 다른 운영 시간을 명시하고 날짜를 바꾸지 않습니다', () => {
  for (const visitDays of [[{date:'2027-01-04' as const}], [{date:'2027-01-07' as const,availStart:'09:00',availEnd:'09:20'}]]) {
    const t=run({visitDays});
    assert.equal(t.discovery!.outside,true);
    assert.equal(t.recommendedPlanId,null);
    assert.ok(t.discovery!.picks.every(c=>c.slots.every(s=>s.date>='2027-01-06')));
  }
  assert.equal(run({visitDays:undefined,desiredDays:1}).discovery!.datesFixed,false);
});

it('일반 탐색, 사업 분야, 주목적을 충족하는 추천을 구분합니다', () => {
  const t=run({primary:{goal:'other'}});
  assert.equal(t.discovery!.general,true);
  assert.equal(new Set(t.discovery!.picks.map(c=>c.field)).size,3);
  const sector=run({primary:{goal:'meeting'},business:{sector:'S02',item:'P023',roles:['R01']}});
  assert.ok(sector.discovery!.picks.every(c=>c.tier===2 || c.tier===3));
  const direct=run({primary:{goal:'validate',products:['vehicle-sensor']}});
  assert.equal(direct.discovery,null);
  assert.ok(direct.recommendedPlanId);
});

it('추가 목적만 일정에 들어가도 주목적의 탐색 후보를 유지합니다', () => {
  const t = run({additional:[{goal:'validate',products:['vehicle-sensor']}]});
  assert.ok(t.additionalOnly && t.plans.length && t.discovery?.picks.length);
  assert.equal(t.recommendedPlanId,null);
});
