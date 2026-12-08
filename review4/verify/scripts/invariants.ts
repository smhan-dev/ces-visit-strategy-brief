// 방향 4·5: 무작위 의뢰에서 같은 실행의 반환값끼리 대조(시작값 고정)
import { base, A, ds } from './h.js';
import { planCesVisit } from '../src/events/ces2027/plan.js';
import { scheduleSet } from '../src/engine/schedule.js';
import { PLAN_CONFIG } from '../src/config.js';
import { routeBooths } from '../src/events/ces2027/movement.js';
import { visitChoices } from '../src/events/ces2027/visits.js';
import type { Brief, Target } from '../src/engine/types.js';

const argv: string[] = (globalThis as any).process.argv;
const SEED = Number(argv[2] ?? 4242);
const N = Number(argv[3] ?? 400);
function mulberry32(a: number) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const rnd = mulberry32(SEED);
const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;
const hh = (x: number) => `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
const trackOf = (id: string) => { const a = A(id).facts.access; return a.kind === 'track' ? a.trackId : null; };

const violations: Record<string, any[]> = {};
const add = (k: string, v: any) => { (violations[k] ??= []).push(v); };
const legacy = ['booth-sonatus', 'booth-dspace'];
const foodVisits = ['0014V00001gaXFvQAM', '001Pp00001Q9KMmIAN', '001Pp00002HtmPNIAZ'].flatMap((id) => visitChoices(id).map((v) => v.id));

for (let k = 0; k < N; k++) {
  const date = pick(['2027-01-06', '2027-01-07', '2027-01-08'] as const);
  const st = 540 + Math.floor(rnd() * 24) * 10, en = Math.min(1140, st + 120 + Math.floor(rnd() * 40) * 10);
  const heldPass = pick(['none', 'standard', 'premium'] as const);
  const sessions = ds.activities.filter((a) => a.facts.timing.kind === 'fixed' && a.facts.timing.date === date);
  const targets: Target[] = [];
  const nS = 1 + Math.floor(rnd() * 7);
  for (let i = 0; i < nS; i++) { const a = pick(sessions); if (!targets.some((t) => t.refId === a.id)) targets.push({ kind: 'session', refId: a.id, priority: rnd() < 0.5 ? 'must' : 'nice' }); }
  if (rnd() < 0.5) targets.push({ kind: 'booth', refId: pick([...legacy, ...routeBooths.map((b) => b.id)]), priority: rnd() < 0.6 ? 'must' : 'nice' });
  const tracks = [...new Set(sessions.map((a) => trackOf(a.id)).filter((x): x is string => !!x))];
  const ownedTracks = heldPass === 'standard' && rnd() < 0.5 ? [pick(tracks)] : undefined;
  const budgetUsd = pick([null, 0, 349, 500, 844, 1312.5, 1750, 3000] as const);
  const food = rnd() < 0.3;
  const companyVisits = food ? foodVisits.filter(() => rnd() < 0.4) : undefined;
  const brief: Brief = base({
    date, availStart: hh(st), availEnd: hh(en), heldPass, targets, budgetUsd,
    ...(budgetUsd !== null && rnd() < 0.5 ? { budgetPolicy: 'limit' as const } : {}),
    ...(ownedTracks ? { ownedTracks } : {}),
    delegation: pick(['none', 'none', 'reviewing', 'secured'] as const),
    interests: rnd() < 0.3 ? ['sdv', 'mobility-business'] : [],
    ...(food ? { productCategory: 'food-analysis', counterpart: 'integration-partner', productName: '식품 검사기', companyVisits, optionalCompanyVisits: companyVisits?.filter(() => rnd() < 0.5) } : {}),
  });
  let p;
  try { p = planCesVisit(brief); } catch (e) { add('throws', { k, err: String(e) }); continue; }
  const r = p.rec;
  const hard = brief.budgetPolicy === 'limit' && brief.budgetUsd !== null;
  const owned = (tr: string | null) => !!tr && (brief.heldPass === 'premium' || (brief.heldPass === 'standard' && !!brief.ownedTracks?.includes(tr)));
  const ctx = { seed: SEED, k, date, delegation: brief.delegation, interests: brief.interests, food, avail: `${brief.availStart}-${brief.availEnd}`, heldPass, ownedTracks, budgetUsd, policy: brief.budgetPolicy ?? 'target', targets: targets.map((t) => t.refId + ':' + t.priority) };
  if (r.status === 'ok' && r.options[0]?.mustMissed.length) add('ok-but-missed', ctx);
  for (const o of r.options) {
    const stopIds = new Set(o.stops.map((s) => s.activityId));
    const skippedIds = new Set(o.skipped.map((s) => s.activityId));
    for (const e of o.extras) {
      if (stopIds.has(e.activityId) || skippedIds.has(e.activityId)) add('extra-overlaps-stop-or-skipped', { ...ctx, id: e.activityId });
      if (e.status === 'addable' && o.stops.length >= PLAN_CONFIG.maxStops) add('addable-at-max-stops', { ...ctx, option: o.id, id: e.activityId });
      if (e.status === 'needs-track' && owned(trackOf(e.activityId))) add('needs-track-but-owned', { ...ctx, id: e.activityId });
      if (e.status === 'addable') {
        const acts = [...o.stops.map((s) => A(s.activityId)), A(e.activityId)];
        if (!scheduleSet(acts, brief, PLAN_CONFIG, ds.movement)) add('addable-unschedulable', { ...ctx, id: e.activityId });
      }
    }
    for (const s of o.skipped) {
      if (stopIds.has(s.activityId)) add('skipped-and-stop', { ...ctx, id: s.activityId });
      if (/트랙 비용을 피하려고/.test(s.reason) && owned(trackOf(s.activityId))) add('track-cost-reason-but-owned', { ...ctx, id: s.activityId, reason: s.reason });
      if (/건물 이동을 줄이려고/.test(s.reason) && o.stops.length >= PLAN_CONFIG.maxStops) add('moves-reason-at-max-stops', { ...ctx, id: s.activityId });
      if (/우선순위가 낮아|건물 이동을 줄이려고/.test(s.reason) && s.isMust) add('must-dropped-for-preference', { ...ctx, id: s.activityId, reason: s.reason, stops: o.stops.length });
    }
    const exIds = new Set(r.exclusions.map((x) => x.activityId));
    for (const id of stopIds) if (exIds.has(id)) add('stop-is-excluded', { ...ctx, id });
    for (let i = 1; i < o.stops.length; i++) {
      const m = o.stops[i]!.movement!;
      if (o.stops[i]!.start - o.stops[i - 1]!.end !== m.gap || m.gap < m.required) add('movement-inconsistent', { ...ctx, i });
    }
    const set = new Set(o.mustMet);
    if (o.mustTotal !== o.mustMet.length + o.mustMissed.length) add('must-count', { ...ctx, option: o.id, met: o.mustMet.length, missed: o.mustMissed.length, total: o.mustTotal });
    if (o.mustMissed.some((id) => set.has(id))) add('must-met-and-missed', ctx);
    const transportMeals = (brief.transportUsd ?? 0) + (brief.mealsUsd ?? 0);
    for (const [i, c] of o.costs.entries()) if (!o.pass.options[i]!.unavailable && Math.abs(c.knownSubtotal - transportMeals - o.pass.options[i]!.spend.known) > 0.001) add('cost-subtotal', { ...ctx, c: c.knownSubtotal, known: o.pass.options[i]!.spend.known });
  }
  // 같은 실행의 견적과 경로: 경로가 필수를 모두 담고 절대 상한 안인데 필수 견적이 상한 초과
  const mustGroup = p.requestedPasses.groups.find((g) => g.title === '필수 방문');
  if (hard && r.status === 'ok' && mustGroup && !mustGroup.pending.length && /over/.test(mustGroup.state)) add('route-ok-but-must-quote-over', { ...ctx, state: mustGroup.state, lower: mustGroup.lower });
  // 필수 없음인데 머리말이 '필수 목표'를 말함
  const mustTargets = p.selection.brief.targets.filter((t) => t.priority === 'must').length;
  if (mustTargets === 0 && /필수 목표/.test(r.headline)) add('headline-mentions-must-without-must', { ...ctx, headline: r.headline, budgetIssue: r.budgetIssue?.kind });
  // 절대 상한에서 확인된 정가만으로 초과인데 '미확인'으로 분류
  if (hard && r.budgetIssue?.kind === 'unconfirmed' && mustGroup?.state === 'over-limit') add('budget-unconfirmed-vs-quote-over', { ...ctx, text: r.budgetIssue.text });
}
const summary = Object.fromEntries(Object.entries(violations).map(([k, v]) => [k, v.length]));
console.log(JSON.stringify({ seed: SEED, n: N, summary }, null, 1));
for (const [k, v] of Object.entries(violations)) {
  v.sort((a, b) => (a.targets?.length ?? 0) - (b.targets?.length ?? 0));
  console.log('\n## ' + k);
  for (const x of v.slice(0, 2)) console.log(JSON.stringify(x));
}
