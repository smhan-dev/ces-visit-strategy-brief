// 1·2차 잔여 항목의 검수 사례를 그대로 실행해 반환값을 출력한다.
import { EXAMPLE_HANBIT } from '../src/data/examples.js';
import type { Brief } from '../src/engine/types.js';
import { CES_DATASET as ds } from '../src/events/ces2027/program.js';
import { planCesVisit } from '../src/events/ces2027/plan.js';
import { routeBooths } from '../src/events/ces2027/movement.js';
import { visitChoices } from '../src/events/ces2027/visits.js';

const insta = routeBooths.find((b) => b.facts.venue.booth === '20154')!.id;
const health = 'CES27-8e2bc83576d41861';
const show = (t: string, v: unknown) => console.log('\n### ' + t + '\n' + JSON.stringify(v, null, 1));
const plansOf = (p: ReturnType<typeof planCesVisit>) => p.passPlans.plans.map((x) => ({ id: x.id, label: x.label, stops: x.activityIds, mustMissed: x.mustMissed,
  price: x.price, sameStopsAs: x.sameStopsAs, purchases: x.purchases.map((o) => `${o.id}:${o.spend.known}+[${o.spend.unknown.map((u) => u.label).join(',')}]`),
  skipped: x.skipped.map((s) => `${s.activityId}: ${s.reason}`) }));
const caseR: Brief = { ...EXAMPLE_HANBIT, date: '2027-01-07', interests: [], interestCompanies: [], registrationDate: '2026-12-08',
  targets: [{ kind: 'booth', refId: insta, priority: 'must' }, { kind: 'session', refId: health, priority: 'nice' }] };

for (const start of ['14:15', '13:45']) {
  const p = planCesVisit({ ...caseR, heldPass: 'standard', availStart: start, availEnd: '15:40', budgetUsd: null });
  const o = p.rec.options[0]!;
  show(`R2 ${start} Standard 보유`, {
    status: p.rec.status, stops: o.stops.map((s) => s.activityId), pass: o.pass.options.map((x) => `${x.id}:${x.spend.known}+${x.spend.unknown.length}`),
    movement: o.stops[1]?.movement ? { gap: o.stops[1].movement.gap, status: o.stops[1].movement.status, minutes: o.stops[1].movement.minutes, steps: o.stops[1].movement.steps.map((s) => s.text) } : null,
    skipped: o.skipped.map((s) => `${s.activityId}: ${s.reason}`),
    trackExtras: o.extras.filter((e) => ds.activities.find((a) => a.id === e.activityId)!.facts.access.kind === 'track').map((e) => `${e.status}: ${e.note}`).slice(0, 4),
    requested: p.requestedPasses.groups.map((g) => ({ t: g.title, state: g.state, lower: g.lower, tracks: g.pass?.trackIds, blocked: g.timeBlocked.map((b) => b.item.key + ': ' + b.reason) })),
    plans: plansOf(p),
  });
}
for (const heldPass of ['standard', 'none'] as const) {
  const p = planCesVisit({ ...caseR, heldPass, availStart: '13:45', availEnd: '15:40', budgetUsd: 300, budgetPolicy: 'limit' });
  show(`R3 13:45 ${heldPass} · 절대 상한 $300`, { rec: p.rec.status, budgetIssue: p.rec.budgetIssue, plans: plansOf(p) });
}
{
  const manti = visitChoices('0014V00001gaXFvQAM').find((v) => v.activityId)!.id;
  const tunoptixMeeting = visitChoices('001Pp00001Q9KMmIAN').find((v) => v.id.endsWith('/meeting'))!.id;
  const invite = ds.activities.find((a) => a.facts.access.kind === 'invite-only' && a.facts.timing.kind === 'fixed' && a.facts.timing.date === '2027-01-07')!.id;
  for (const heldPass of ['standard', 'premium'] as const) {
    const p = planCesVisit({ ...EXAMPLE_HANBIT, productCategory: 'food-analysis', productName: '식품 검사기', counterpart: 'integration-partner', date: '2027-01-07',
      availStart: '09:00', availEnd: '17:00', interests: [], heldPass, budgetUsd: null, companyVisits: [manti, tunoptixMeeting],
      targets: [{ kind: 'session', refId: invite, priority: 'nice' }] });
    const o = p.rec.options[0]!;
    show(`R4 미팅 · ${heldPass}`, { stops: o.stops.map((s) => s.activityId), known: o.pass.options.map((x) => x.spend.known), unknown: o.pass.options.map((x) => x.spend.unknown.length),
      requested: p.requestedPasses.groups.map((g) => ({ t: g.title, state: g.state, lower: g.lower, pending: g.pending.map((i) => i.key), followUps: g.followUps.map((i) => i.key) })) });
  }
}
{
  const course = ds.activities.find((a) => a.facts.access.kind === 'separate-ticket')!.id;
  const b: Brief = { ...EXAMPLE_HANBIT, date: '2027-01-09', availStart: '08:00', availEnd: '16:00', interests: [], heldPass: 'premium', budgetUsd: 300, registrationDate: '2026-12-08' };
  const out: Record<string, unknown> = {};
  for (const pr of ['must', 'nice'] as const) for (const policy of ['target', 'limit'] as const) for (const owned of [false, true]) {
    const p = planCesVisit({ ...b, budgetPolicy: policy, targets: [{ kind: 'session', refId: course, priority: pr }], ...(owned ? { ownedTickets: [course] } : {}) });
    const o = p.rec.options[0];
    out[`${pr}/${policy}/${owned ? '구매함' : '미구매'}`] = { status: p.rec.status, issue: p.rec.budgetIssue?.text, optBudget: o?.pass.options[0]?.budget.text, known: o?.pass.options[0]?.spend.known,
      req: p.requestedPasses.groups.map((g) => `${g.state}:${g.lower}`) };
  }
  show('R4 별도 교육', out);
}
{
  const fest = 'CES27-2365a195cf12e640';
  const b: Brief = { ...EXAMPLE_HANBIT, date: '2027-01-07', availStart: '09:00', availEnd: '23:00', interests: [], heldPass: 'none', budgetUsd: null, registrationDate: '2026-12-08',
    targets: [{ kind: 'session', refId: fest, priority: 'must' }] };
  for (const [k, extra] of [['확보 전', {}], ['자격 확보', { confirmedAccess: [fest] }], ['자격+티켓 구매', { confirmedAccess: [fest], ownedTickets: [fest] }]] as const) {
    const p = planCesVisit({ ...b, ...(extra as Partial<Brief>) });
    show('R4 외부 행사 · ' + k, { status: p.rec.status, conflicts: p.rec.conflicts.map((c) => c.text + ' / ' + c.relax),
      req: p.requestedPasses.groups.map((g) => ({ state: g.state, lower: g.lower, external: g.externalSubtotal, pass: g.pass?.options.map((o) => o.id), pending: g.pending.map((i) => i.check) })) });
  }
}
{
  for (const heldPass of ['none', 'standard'] as const) {
    const p = planCesVisit({ ...EXAMPLE_HANBIT, date: '2027-01-07', availStart: '09:00', availEnd: '17:00', interests: ['mobility-business'], targets: [], heldPass, budgetUsd: null, registrationDate: '2026-12-08' });
    const tracks = (ids: string[]) => ids.filter((id) => ds.activities.find((a) => a.id === id)!.facts.access.kind === 'track');
    show(`R5 모빌리티 사업모델 관심 · ${heldPass}`, { recStops: p.rec.options[0]?.stops.map((s) => s.activityId), recTracks: tracks(p.rec.options[0]?.stops.map((s) => s.activityId) ?? []),
      plans: p.passPlans.plans.map((x) => ({ id: x.id, tracks: tracks(x.activityIds), trackIds: x.option?.pass.trackIds, price: x.price })), stats: p.passPlans.stats });
  }
}
