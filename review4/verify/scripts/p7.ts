// 테스트 사각지대 확인용: 보조 역할 확인, 교육 추가 가능 표시
import { base, B, show, planCesVisit } from './h.js';
import { matchCompanies } from '../src/engine/companyMatch.js';
import { CES_COMPANY_CATALOG, cesCompanyRequest } from '../src/events/ces2027/companyCatalog.js';

for (const salesMarket of [undefined, '', '미국']) {
  const b = base({ productCategory: 'food-analysis', productName: '식품 검사기', counterpart: 'distributor', ...(salesMarket === undefined ? {} : { salesMarket }) });
  const m = matchCompanies(CES_COMPANY_CATALOG, cesCompanyRequest(b));
  show(`D1 유통 상대, 판매 시장=${JSON.stringify(salesMarket)}`, { priority: m.priority.map((x) => x.company.name), conditional: m.conditional.map((x) => [x.company.name, x.missing]) });
}
{
  const p = planCesVisit(base({ date: '2027-01-09', availStart: '09:00', availEnd: '16:00', heldPass: 'premium', budgetUsd: 100, targets: [B('booth-sonatus')] }));
  const o = p.rec.options[0]!;
  show('D2 Premium 보유 + 1/9 부스 일정의 추가 가능 활동', { stops: o.stops.map((s) => [s.activityId, s.start]), extras: o.extras.map((e) => [e.label, e.status, e.note]), budget: o.pass.options.map((x) => x.budget.status) });
}
