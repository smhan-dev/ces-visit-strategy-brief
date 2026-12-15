import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  matchCompanies,
  type CompanyCatalog,
  type CompanyRegistration,
  type CompanyRequest,
} from '../src/engine/companyMatch.js';
import { CES_COMPANY_CATALOG } from '../src/events/ces2027/companyCatalog.js';
import { planCesVisit } from '../src/events/ces2027/plan.js';
import { emptyDraft, validateAll, briefToDraft } from '../src/engine/validate.js';
import { sanitizeDraft } from '../src/store.js';

function briefFor(counterpart: 'distributor' | 'integration-partner') {
  const { brief, errors } = validateAll({
    ...emptyDraft(),
    productCategory: 'food-analysis',
    productName: '식품 품질 검사기',
    counterpart,
    salesMarket: '미국',
    nextStep: 'demo',
    role: 'bizdev',
    outcome: 'partner',
    date: '2027-01-07',
    availStart: '10:00',
    availEnd: '16:00',
    registrationDate: '2026-12-07',
    heldPass: 'standard',
    budgetText: '300',
  });
  assert.ok(brief, JSON.stringify(errors));
  return brief;
}

describe('행사 자료를 사용하는 기업 추천', () => {
  it('CES의 같은 검사기 의뢰에서 필요한 상대만 바꾸면 서로 다른 근거를 반환한다', () => {
    const technical = planCesVisit(briefFor('integration-partner')).companyMatches;
    const sales = planCesVisit(briefFor('distributor')).companyMatches;
    assert.equal(technical.reviewed, CES_COMPANY_CATALOG.registrations.length);
    assert.ok(technical.reviewed >= 180);
    assert.deepEqual(
      technical.priority.map((m) => m.company.name),
      ['MantiSpectra BV'],
    );
    assert.deepEqual(
      technical.conditional.map((m) => m.company.name),
      ['Tunoptix, Inc.', 'Hypergram Inc.'],
    );
    // With one unresolved condition each, the demonstrated integration role
    // ranks ahead of a related project that does not establish the role.
    assert.ok(!technical.conditional[0]!.capability.supportingRole);
    assert.ok(technical.conditional[1]!.capability.supportingRole);
    assert.ok(technical.conditional.every(m => m.missing.length === 1));
    assert.equal(technical.priority[0]!.company.meeting, null);
    assert.deepEqual(sales.priority, []);
    assert.deepEqual(
      sales.conditional.map((m) => m.company.name),
      ['Exertis Supply Chain Services Limited'],
    );
    assert.ok(sales.conditional[0]!.missing.some((m) => m.includes('미국')));
    assert.ok(technical.priority[0]!.capability.evidence.source.includes('mantispectra.com'));
  });

  it('고객 제외를 보존하고 기타 제품의 자유 입력에도 같은 어휘를 적용한다', () => {
    const b = briefFor('integration-partner');
    const other = planCesVisit({ ...b, productCategory: 'other' }).companyMatches;
    assert.equal(other.priority.length, 1);
    const multi = planCesVisit({
      ...b,
      productCategory: 'other',
      productName: '식품 품질 검사기용 분광 센서',
    }).companyMatches;
    assert.deepEqual(
      multi.priority.map((m) => m.company.name),
      ['MantiSpectra BV'],
    );
    assert.deepEqual(
      multi.conditional.map((m) => m.company.name),
      ['e-con Systems', 'eYs3D Microelectronics, Co.', 'Tunoptix, Inc.', 'Hypergram Inc.'],
    );
    const exclude = { ...b, excludedBooths: [other.priority[0]!.key] };
    const restored = validateAll(sanitizeDraft(briefToDraft(exclude))).brief!;
    assert.equal(restored.salesMarket, '미국');
    assert.deepEqual(planCesVisit(restored).companyMatches.priority, []);
    assert.deepEqual(
      planCesVisit({ ...b, productCategory: 'other', productName: '미분류 실험제품' }).companyMatches.priority,
      [],
    );
  });

  it('휴대전화 액세서리의 자사 제품 판매를 미국 내 타사 제품 판매 대행과 구분합니다', () => {
    const request = {
      edition: CES_COMPANY_CATALOG.edition,
      product: 'phone-accessory',
      description: '휴대전화 액세서리',
    };
    const gopod = '0013000001KYVJRAA5';
    const makers = matchCompanies(CES_COMPANY_CATALOG, {...request, goal:'explore'});
    assert.ok(makers.priority.some(m => m.company.id === gopod));
    for (const goal of ['buy','distribute'] as const) {
      const sales = matchCompanies(CES_COMPANY_CATALOG, {...request, goal, requiredMarket:'미국'});
      assert.ok(!sales.priority.some(m => m.company.id === gopod));
    }
  });

  it('각 등록의 출처·확인일과 고유 식별자를 갖는다', () => {
    const catalog = CES_COMPANY_CATALOG;
    assert.equal(new Set(catalog.registrations.map((r) => r.id)).size, catalog.registrations.length);
    for (const r of catalog.registrations) {
      assert.ok(r.directory.startsWith('https://') && r.checked && (r.directoryOnly ? r.categories?.length : r.capabilities.length));
      if (r.directoryOnly) {
        assert.deepEqual(r.capabilities, []);
        assert.equal(r.product.source, r.directory);
        assert.ok(!r.meeting && !r.participation && !r.business);
      }
      for (const c of r.capabilities) {
        assert.ok(c.evidence.section && c.evidence.source.startsWith('https://'));
        assert.ok(
          [...c.products, ...(c.relatedProducts ?? [])].every((key) => Object.hasOwn(catalog.vocabulary, key)),
        );
      }
    }
  });

  it('다른 회차의 ID·부스가 같아도 그 회차의 거래 역할, 시장, 제외 여부로만 판단한다', () => {
    const evidence = {
      text: '제3자 검사 장비를 미국에서 판매합니다.',
      source: 'https://example.org/representation',
      section: '검수용 거래 범위',
    };
    const company: CompanyRegistration = {
      id: '0014V00001gaXFvQAM',
      name: '검수용 사업자',
      directory: 'https://example.org/entry',
      product: evidence,
      participation: null,
      meeting: null,
      checked: '2027-04-01',
      locations: ['62100'],
      capabilities: [
        {
          goal: 'distribute',
          products: ['test-device'],
          markets: ['미국'],
          evidence,
          question: '판매 대행 조건은 무엇입니까?',
        },
      ],
    };
    const integrationFact = {
      text: '검사기 센서 통합을 지원합니다.',
      source: 'https://example.org/integration',
      section: '검수용 제공 역량',
    };
    const supplier: CompanyRegistration = {
      ...company,
      id: 'fixture-supplier',
      name: '검수용 공급사',
      product: integrationFact,
      capabilities: [
        {
          goal: 'integrate',
          products: ['test-device'],
          evidence: integrationFact,
          question: '연동 사양은 무엇입니까?',
        },
      ],
    };
    const event: CompanyCatalog = {
      edition: 'fixture-2',
      version: 'r1',
      registrations: [company, supplier],
      vocabulary: { 'test-device': ['검사기'] },
    };
    const request: CompanyRequest = {
      edition: event.edition,
      product: 'test-device',
      description: '',
      goal: 'distribute',
      requiredMarket: '미국',
      excluded: ['ces-2027/' + company.id],
    };
    const result = matchCompanies(event, request);
    assert.equal(result.edition, event.edition);
    assert.equal(result.version, event.version);
    assert.equal(result.priority[0]!.key, event.edition + '/' + company.id);
    assert.equal(result.priority[0]!.capability.evidence.source, evidence.source);
    assert.deepEqual(
      matchCompanies(event, { ...request, goal: 'integrate', requiredMarket: undefined }).priority.map(
        (m) => m.company.id,
      ),
      [supplier.id],
    );
    assert.throws(() => matchCompanies({ ...event, registrations: [supplier, supplier] }, request));
    assert.equal(matchCompanies(event, { ...request, requiredMarket: '한국' }).conditional.length, 1);
    assert.deepEqual(matchCompanies(event, { ...request, excluded: [result.priority[0]!.key] }).priority, []);
    assert.throws(() => matchCompanies(event, { ...request, edition: 'ces-2027' }));
    assert.equal(matchCompanies({ ...event, registrations: [] }, request).reviewed, 0);
  });
});

it('배터리 데이터에서 단어가 겹쳐도 더 구체적인 제품을 유지합니다',()=>{
 const t=matchCompanies(CES_COMPANY_CATALOG,{edition:'ces-2027',product:'',description:'배터리 데이터',goal:'integrate'});
 assert.ok(t.priority.some(m=>m.company.name==='Liion Power'));
});

it('공식 홈페이지에 소개한 배터리와 설계 협력 공고는 구매나 현장 상담의 근거가 아닙니다', () => {
  const check = (product: string, goal: CompanyRequest['goal']) =>
    matchCompanies(CES_COMPANY_CATALOG, { edition:'ces-2027', product, description:'', goal });
  const factorial = '001Pp000017KdDzIAK';
  const supplier = check('battery', 'explore').priority.find(m => m.company.id === factorial);
  assert.ok(supplier && supplier.company.product.source.includes('factorialenergy.com'));
  assert.ok(!supplier.company.participation && !supplier.company.meeting);
  const xenra = '001Pp00001G5kv0IAB';
  const design = check('smart-home','co-develop');
  assert.ok(design.conditional.some(m => m.company.id === xenra && m.missing.length));
  assert.ok(!design.priority.some(m => m.company.id === xenra));
  for (const product of ['smart-home', 'battery']) {
    const buyers = check(product,'buy');
    assert.ok(![...buyers.priority,...buyers.conditional].some(m => [xenra,factorial].includes(m.company.id)));
  }
});
