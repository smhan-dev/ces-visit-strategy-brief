// Antigravity F-01~F-10, Codex C-01~C-06 재현 입력을 현재 코드에서 실행한다.
import { EXAMPLE_HANBIT } from '../src/data/examples.js';
import type { Brief, Target } from '../src/engine/types.js';
import { CES_DATASET as ds } from '../src/events/ces2027/program.js';
import { planCesVisit } from '../src/events/ces2027/plan.js';
import { routeBooths, cesMovement } from '../src/events/ces2027/movement.js';
import { visitChoices, shuttleLeg } from '../src/events/ces2027/visits.js';
import { shortVerdict } from '../src/engine/verdict.js';
import { parseUsd } from '../src/engine/validate.js';

const show = (t: string, v: unknown) => console.log('\n### ' + t + '\n' + JSON.stringify(v));
const S = (refId: string, priority: 'must' | 'nice' = 'must'): Target => ({ kind: 'session', refId, priority });
const B = (refId: string, priority: 'must' | 'nice' = 'must'): Target => ({ kind: 'booth', refId, priority });
const base = (o: Partial<Brief>): Brief => ({ ...EXAMPLE_HANBIT, interests: [], interestCompanies: [], targets: [], date: '2027-01-07', availStart: '09:00', availEnd: '18:00',
  registrationDate: '2026-12-08', budgetUsd: null, heldPass: 'none', ...o });
const g = (p: ReturnType<typeof planCesVisit>) => p.requestedPasses.groups.map((x) => ({ t: x.title, state: x.state, lower: x.lower, ext: x.externalSubtotal, tracks: x.pass?.trackIds, mode: x.pass?.mode, blocked: x.timeBlocked.map((b) => b.item.key) }));
const stops = (p: ReturnType<typeof planCesVisit>) => p.rec.options[0]?.stops.map((s) => s.activityId) ?? [];

// F-01
show('F-01a 1/8 방문 + 1/7 Health 선택', g(planCesVisit(base({ date: '2027-01-08', heldPass: 'standard', targets: [S('CES27-8e2bc83576d41861', 'nice')] }))));
show('F-01a 1/8 방문 + 1/7 Health 필수', g(planCesVisit(base({ date: '2027-01-08', heldPass: 'standard', targets: [S('CES27-8e2bc83576d41861')] }))));
{
  const three = ['CES27-4f5a06e0bfb089cb', 'CES27-bcb79e68cbd75fbc', 'CES27-0397740295b3c6c1'];
  for (const pr of ['nice', 'must'] as const) { const p = planCesVisit(base({ targets: three.map((id) => S(id, pr)) })); show(`F-01b 09:00 동시 트랙 3개(${pr})`, { rec: stops(p), recMode: p.rec.options[0]?.pass.mode, req: g(p) }); }
}
show('F-01c 외부 행사 입장 불가 입력', g(planCesVisit(base({ targets: [S('CES27-2365a195cf12e640')], deniedAccess: ['CES27-2365a195cf12e640'] }))));
// F-02
{
  const manti = visitChoices('0014V00001gaXFvQAM').find((v) => v.activityId)!.id;
  const meet = visitChoices('001Pp00001Q9KMmIAN').find((v) => v.id.endsWith('/meeting'))!.id;
  const p = planCesVisit(base({ productCategory: 'food-analysis', productName: '식품 검사기', counterpart: 'integration-partner', heldPass: 'standard', companyVisits: [manti, meet] }));
  show('F-02 미팅 준비', g(p));
}
// F-04
{
  const p = planCesVisit(base({ budgetPolicy: 'target', targets: ['CES27-bcb79e68cbd75fbc', 'session-vehicle-data-value', 'CES27-8e2bc83576d41861'].map((id) => S(id, 'nice')) }));
  show('F-04 비용 관점', p.rec.options.map((o) => ({ p: o.perspectives, stops: o.stops.map((s) => s.activityId), pass: o.pass.options.map((x) => `${x.id}:${x.spend.known}+${x.spend.unknown.length}`) })));
}
// F-05
{
  const paid = ds.activities.filter((a) => a.facts.timing.kind === 'fixed' && a.facts.timing.date === '2027-01-07' && a.facts.access.kind === 'track' && a.facts.venue.zone)
    .map((a) => a.id).sort().slice(0, 12);
  const free = 'CES27-fee0e5caee7e18c7';
  const p = planCesVisit(base({ heldPass: 'standard', budgetPolicy: 'limit', budgetUsd: 0, targets: [...paid, free].map((id) => S(id, 'nice')) }));
  show('F-05 유료 12개 + 무료 1개, 절대 $0', { status: p.rec.status, stops: stops(p), freeSkipped: p.rec.options[0]?.skipped.find((s) => s.activityId === free)?.reason, paidReason: p.rec.options[0]?.skipped.find((s) => s.activityId === paid[0])?.reason });
}
// F-07
{
  const hallG = 'ces27-exhibit-M-1-62100';
  const expoSession = ds.activities.find((a) => a.facts.venue.zone === 'Venetian Expo' && a.facts.timing.kind === 'fixed' && a.facts.timing.date === '2027-01-07' && a.facts.access.kind === 'standard')!;
  const t = expoSession.facts.timing as { start: string };
  const toM = (x: string) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3));
  const hh = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const st = toM(t.start);
  const p = planCesVisit(base({ heldPass: 'standard', availStart: hh(st - 40), targets: [B(hallG), S(expoSession.id)],
    productCategory: 'food-analysis', productName: '식품 검사기', counterpart: 'integration-partner', companyVisits: [visitChoices('0014V00001gaXFvQAM').find((v) => v.activityId)!.id] }));
  show('F-07 Hall G 부스 → 같은 건물 Venetian Expo 회차(15분 간격)', { session: [expoSession.id, t.start], status: p.rec.status, stops: p.rec.options[0]?.stops.map((s) => [s.activityId, s.start, s.end, s.transition, s.movement?.required]) });
  const zones = [...new Set(ds.activities.map((a) => a.facts.venue.zone).filter((z) => z && /Venetian Expo|Mandalay/.test(z)))];
  show('F-07 구역 이름', zones);
  const lv = routeBooths.find((b) => b.facts.venue.booth === '3061')!; const ve = ds.activities.find((a) => a.id === 'CES27-8e2bc83576d41861')!;
  show('F-07 셔틀 경계 1/9', { '07:00→07:35': !!shuttleLeg(lv, ve, '2027-01-09', 420, 455), '07:20→07:45': !!shuttleLeg(lv, ve, '2027-01-09', 440, 465), '16:25→17:00': !!shuttleLeg(lv, ve, '2027-01-09', 985, 1020), '16:15→17:00': !!shuttleLeg(lv, ve, '2027-01-09', 975, 1020) });
  show('F-07 West Hall 출발/역방향 문구', { forward: shuttleLeg(lv, ve, '2027-01-07', 700, 780)?.text, reverse: shuttleLeg(ve, lv, '2027-01-07', 700, 780)?.text });
}
// F-08
{
  const manti = visitChoices('0014V00001gaXFvQAM').find((v) => v.activityId)!;
  const p = planCesVisit(base({ productCategory: 'food-analysis', productName: '식품 검사기', counterpart: 'integration-partner', heldPass: 'standard',
    companyVisits: [manti.id], optionalCompanyVisits: [manti.id], targets: [B(manti.activityId!)] }));
  show('F-08 같은 부스 must 목표 + 선택 기업 방문', { rec: p.rec.options[0]?.stops.map((s) => [s.activityId, s.isMust]), req: p.requestedPasses.items.map((i) => [i.key, i.priority]) });
}
// F-09
{
  const p = planCesVisit(base({ heldPass: 'standard', ownedTracks: ['vehicle-tech', 'connect2car'], targets: [S('CES27-3f5258f49d1b02b4')] }));
  show('F-09a 보유 2트랙 + Health 추가 가능 표시', p.rec.options[0]!.extras.filter((e) => /Health/.test(ds.activities.find((a) => a.id === e.activityId)!.facts.access.kind === 'track' ? (ds.activities.find((a) => a.id === e.activityId)!.facts.access as any).trackId : '')).map((e) => [e.status, e.note]).slice(0, 2));
  const course = ds.activities.find((a) => a.facts.access.kind === 'separate-ticket')!.id;
  const q = planCesVisit(base({ date: '2027-01-09', availStart: '08:00', availEnd: '16:00', targets: [S(course)] }));
  show('F-09c / C-04 교육만', { verdict: shortVerdict(q.rec, ds) });
  const r = planCesVisit(base({ date: '2027-01-09', availStart: '08:00', availEnd: '16:00', delegation: 'secured', budgetPolicy: 'limit', budgetUsd: 844, targets: [S(course)] }));
  show('C-04 대표단 확보 + 절대 $844', { verdict: shortVerdict(r.rec, ds), opts: r.rec.options[0]?.pass.options.map((o) => `${o.id}:${o.spend.known}:${o.conditional ? 'cond' : ''}`) });
}
// C-01
{
  const swift = routeBooths.find((b) => b.facts.venue.booth === '3061')!.id, uber = routeBooths.find((b) => b.facts.venue.booth === '3067')!.id;
  const out: Record<string, unknown> = {};
  for (const [s, e] of [['10:31', '11:31'], ['10:32', '11:32'], ['10:30', '11:30'], ['10:31', '11:30']]) {
    const p = planCesVisit(base({ heldPass: 'standard', availStart: s, availEnd: e, targets: [B(swift), B(uber)] }));
    out[`${s}-${e}`] = { status: p.rec.status, stops: p.rec.options[0]?.stops.map((x) => [x.start, x.end]) };
  }
  show('C-01 두 부스 분 단위 가용 시간', out);
}
// C-02
show('C-02 예산 입력', Object.fromEntries(['$', ',', '100,00', '1,,000', '0', '300', '$300', '1,000', '12,500.50', '$ 1,000', '1000.5'].map((t) => [t, parseUsd(t)])));
// C-03
{
  const p = planCesVisit(base({ budgetPolicy: 'limit', budgetUsd: 400, confirmedAccess: ['CES27-2365a195cf12e640'], availEnd: '23:00', targets: [S('CES27-3f5258f49d1b02b4'), S('CES27-2365a195cf12e640')] }));
  const d = p.requestedPasses.groups[0]!.decision!;
  show('C-03 $349 + 외부 $100, 절대 $400', { state: p.requestedPasses.groups[0]!.state, best: d.best && { known: d.best.spend.known, budget: d.best.budget }, lower: d.lower });
}
// C-05
{
  const p = planCesVisit(base({ heldPass: 'standard', ownedTracks: ['vehicle-tech'], targets: [S('session-vehicle-data-value'), S('CES27-8e2bc83576d41861')] }));
  show('C-05 보유 차량 트랙 + Health', { stops: stops(p), tracks: p.rec.options[0]?.pass.trackIds, reason: p.rec.reasonPoints.filter((x) => x.kind === 'access').map((x) => x.text), verdict: shortVerdict(p.rec, ds) });
}
// C-06
{
  const p = planCesVisit(base({ heldPass: 'none', targets: [S('CES27-3f5258f49d1b02b4')], unlisted: [{ name: '목록 밖 발표', kind: 'session', priority: 'must' }] }));
  show('C-06 목록 밖 필수', { status: p.rec.status, judgment: p.rec.options[0]?.judgment, verdict: shortVerdict(p.rec, ds), req: g(p) });
}
// F-10 (합성: 시간 의존 이동 근거 + 분 단위 가용 시간)
void cesMovement;
