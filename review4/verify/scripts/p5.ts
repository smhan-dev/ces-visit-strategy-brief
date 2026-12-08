// 방향 3: 패스·구매 이력·예산의 판정 전환점과 독립 기대값 비교
import { base, S, A, ds, show, planCesVisit } from './h.js';
import type { Brief } from '../src/engine/types.js';

const STD = 'CES27-3f5258f49d1b02b4'; // 1/7 Standard 포함
const VT = 'session-vehicle-data-value'; // 1/7 vehicle-tech
const TR = ds.activities.filter((a) => a.facts.access.kind === 'separate-ticket').map((a) => a.id);
const T3 = ['CES27-4f5a06e0bfb089cb' /*vehicle-tech 09:00 W*/, 'CES27-611b9ac283c9abac' /*Energy 11:00 N*/, 'CES27-4dfdf1f532a8b118' /*Health 14:00 Venetian*/];

type Case = { name: string; brief: Partial<Brief>; expectFlip: number | null };
// 독립 기대값: 확정 가능한 최소 구매액(공식 정가·교육 정가로 직접 계산)
const cases: Case[] = [
  { name: 'Standard 포함 발표, 보유 없음, 12/7 등록', brief: { heldPass: 'none', targets: [S(STD)] }, expectFlip: 349 },
  { name: 'Standard 포함 발표, 보유 없음, 11/30 등록', brief: { heldPass: 'none', registrationDate: '2026-11-30', targets: [S(STD)] }, expectFlip: 149 },
  { name: '트랙 발표 1개, 보유 없음', brief: { heldPass: 'none', targets: [S(VT)] }, expectFlip: 1750 },
  { name: '트랙 3개, 보유 없음', brief: { heldPass: 'none', targets: T3.map((id) => S(id)) }, expectFlip: 1750 },
  { name: '교육 1개, 보유 없음(1/9)', brief: { heldPass: 'none', date: '2027-01-09', targets: [S(TR[0]!)] }, expectFlip: 844 },
  { name: '교육 1개, Premium 보유', brief: { heldPass: 'premium', date: '2027-01-09', targets: [S(TR[0]!)] }, expectFlip: 495 },
  { name: '교육 1개 구매 완료, 보유 없음', brief: { heldPass: 'none', date: '2027-01-09', ownedTickets: [TR[0]!], targets: [S(TR[0]!)] }, expectFlip: 349 },
  { name: '트랙 발표 1개, Standard 보유(트랙 미보유)', brief: { heldPass: 'standard', targets: [S(VT)] }, expectFlip: null },
  { name: '트랙 발표 1개, Standard+해당 트랙 보유', brief: { heldPass: 'standard', ownedTracks: ['vehicle-tech'], targets: [S(VT)] }, expectFlip: 0 },
  { name: '트랙 3개, Standard+2트랙 보유', brief: { heldPass: 'standard', ownedTracks: ['vehicle-tech', 'Energy Future'], targets: T3.map((id) => S(id)) }, expectFlip: null },
];
const budgets = [0, 0.01, 148.99, 149, 149.01, 348.99, 349, 349.01, 494.99, 495, 495.01, 843.99, 844, 844.01, 1749.99, 1750, 1750.01, 100000];
const rows: any[] = [];
for (const c of cases) {
  const states: string[] = [];
  let firstConfirmed: number | null = null;
  let firstReq: number | null = null;
  for (const b of budgets) {
    const p = planCesVisit(base({ availStart: '08:00', availEnd: '17:00', budgetUsd: b, budgetPolicy: 'limit', ...c.brief }));
    const okRoute = p.rec.status === 'ok';
    const req = p.requestedPasses.groups[0]?.state;
    if (okRoute && firstConfirmed === null) firstConfirmed = b;
    if (req === 'confirmed' && firstReq === null) firstReq = b;
    states.push(`${b}:${p.rec.status}/${p.rec.budgetIssue?.kind ?? '-'}/${req}`);
  }
  rows.push({ case: c.name, expectFlip: c.expectFlip, routeFlip: firstConfirmed, requestedFlip: firstReq, agree: firstConfirmed === c.expectFlip && firstReq === c.expectFlip, states: states.join(' ') });
}
show('R1 절대 상한 전환점(경로/견적/기대값)', rows.map(({ states, ...r }) => r));
for (const r of rows) if (!r.agree) show('R1 상세 ' + r.case, r.states.split(' '));

// R2 예산 없음 vs $0(희망) vs $0(절대)
{
  const out: any = {};
  for (const [k, o] of [['null', { budgetUsd: null }], ['0 희망', { budgetUsd: 0 }], ['0 절대', { budgetUsd: 0, budgetPolicy: 'limit' as const }]] as const) {
    const p = planCesVisit(base({ heldPass: 'none', targets: [S(STD)], ...o }));
    out[k] = { status: p.rec.status, budget: p.rec.options[0]?.pass.options.map((x) => x.budget.status), reasonBudget: p.rec.reasonPoints.find((x) => x.kind === 'budget')?.text, req: p.requestedPasses.groups[0]?.state };
  }
  show('R2 예산 없음/$0 희망/$0 절대', out);
}

// R3 같은 트랙 여러 발표 + 보유 없음 → 트랙 1개로 셈, 2트랙→3트랙 전환
{
  const two = planCesVisit(base({ heldPass: 'none', targets: [S(T3[0]!), S(T3[1]!)], availStart: '08:00', availEnd: '17:00' })).rec.options[0]!;
  const three = planCesVisit(base({ heldPass: 'none', targets: T3.map((id) => S(id)), availStart: '08:00', availEnd: '17:00' })).rec.options[0]!;
  const sameTrack = planCesVisit(base({ heldPass: 'none', targets: [S('CES27-4f5a06e0bfb089cb'), S('CES27-220d0c2ce4b4c964'), S('CES27-b403b96b75eca8f5')], availStart: '08:00', availEnd: '17:00' })).rec.options[0]!;
  show('R3 트랙 수 전환', {
    two: [two.pass.mode, two.pass.options.map((o) => `${o.id}:${o.spend.known}+${o.spend.unknown.length}`)],
    three: [three.pass.mode, three.pass.options.map((o) => `${o.id}:${o.spend.known}+${o.spend.unknown.length}`)],
    sameTrack3: [sameTrack.pass.mode, sameTrack.pass.trackIds, sameTrack.pass.options.map((o) => `${o.id}:${o.spend.known}+${o.spend.unknown.length}`)],
  });
}

// R4 대표단 확보 + 절대 상한: 조건부 금액과 일반 금액
{
  const out: any[] = [];
  for (const b of [0, 348.99, 349, 1312.5, 1749.99, 1750]) {
    for (const t of [[S(STD)], [S(VT)]]) {
      const p = planCesVisit(base({ heldPass: 'none', delegation: 'secured', budgetUsd: b, budgetPolicy: 'limit', targets: t, availStart: '08:00', availEnd: '17:00' }));
      out.push(`${t[0]!.refId.slice(0, 12)} $${b}: ${p.rec.status}/${p.rec.budgetIssue?.kind ?? '-'}/${p.requestedPasses.groups[0]?.state} best=${p.rec.options[0]?.pass.options.map((o) => o.id + ':' + o.spend.known).join(',') ?? '-'}`);
    }
  }
  show('R4 대표단 확보 + 절대 상한', out);
}
