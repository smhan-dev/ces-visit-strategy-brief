// 기업 매칭·방문 선택 경로: 설명 문구의 부수 단어, 의뢰 변경 후 사라지는 방문, 거부한 선택 항목
import { base, S, show, planCesVisit } from './h.js';
import { matchCompanies } from '../src/engine/companyMatch.js';
import { CES_COMPANY_CATALOG, cesCompanyRequest } from '../src/events/ces2027/companyCatalog.js';
import { visitChoices } from '../src/events/ces2027/visits.js';
import { CES_DATASET } from '../src/events/ces2027/program.js';

const name = (m: ReturnType<typeof matchCompanies>) => ({ priority: m.priority.map((x) => x.company.name), conditional: m.conditional.map((x) => x.company.name + ' (' + x.missing.join(' / ') + ')') });
// C1 기타 제품 + 설명 문구 변화
for (const productName of ['식품 검사기', '식품 검사 키트(양성·음성 판정)', '병원 급식용 식품 검사기', '충전식 식품 검사기', '식품 품질 검사용 로봇']) {
  for (const counterpart of ['integration-partner', 'product-provider'] as const) {
    const b = base({ productCategory: 'other', productName, counterpart });
    show(`C1 other / ${counterpart} / ${productName}`, name(matchCompanies(CES_COMPANY_CATALOG, cesCompanyRequest(b))));
  }
}
// C2 같은 의뢰에서 상대 유형만 바꾸면 이미 담은 필수 기업 방문이 설명 없이 사라지는가
{
  const manti = visitChoices('0014V00001gaXFvQAM').find((v) => v.activityId)!;
  const food = base({ productCategory: 'food-analysis', productName: '식품 검사기', heldPass: 'standard', companyVisits: [manti.id] });
  for (const counterpart of ['integration-partner', 'distributor'] as const) {
    const p = planCesVisit({ ...food, counterpart });
    show('C2 ' + counterpart, { visits: p.visits.map((v) => v.id), dropped: p.selection.dropped, stops: p.rec.options[0]?.stops.map((s) => s.activityId) ?? [], mustTotal: p.rec.options[0]?.mustTotal, headline: p.rec.headline, reqItems: p.requestedPasses.items.map((i) => i.key), needsCheck: p.rec.needsCheck.map((n) => n.label) });
  }
}
// C3 선택 항목 하나를 입장 불가로 입력하면 '필수와 선택 전체' 견적이 전체 입장 불가가 되는가
{
  const invite = CES_DATASET.activities.find((a) => a.facts.access.kind === 'invite-only' && a.facts.timing.kind === 'fixed' && a.facts.timing.date === '2027-01-07')!;
  const p = planCesVisit(base({ heldPass: 'none', targets: [S('CES27-3f5258f49d1b02b4'), S(invite.id, 'nice')], deniedAccess: [invite.id] }));
  show('C3 선택 초청 행사 거부 입력', { invite: invite.facts.title, groups: p.requestedPasses.groups.map((g) => [g.title, g.state, g.lower]), route: p.rec.status });
}
