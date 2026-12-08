// 방향 1·5: 입력 순서 바꾸기·같은 활동 중복 지정(같은 우선순위)에 대한 불변성
import { base, ds } from './h.js';
import { planCesVisit } from '../src/events/ces2027/plan.js';
import { routeBooths } from '../src/events/ces2027/movement.js';
import { visitChoices } from '../src/events/ces2027/visits.js';
import type { Brief, Target } from '../src/engine/types.js';

const argv: string[] = (globalThis as any).process.argv;
const SEED = Number(argv[2] ?? 77);
const N = Number(argv[3] ?? 600);
function mulberry32(a: number) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const rnd = mulberry32(SEED);
const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;
const shuffle = <T,>(xs: T[]) => { const a = [...xs]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!]; } return a; };
const hh = (x: number) => `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
const foodVisits = ['0014V00001gaXFvQAM', '001Pp00001Q9KMmIAN', '001Pp00002HtmPNIAZ'].flatMap((id) => visitChoices(id).map((v) => v.id));

const sig = (p: ReturnType<typeof planCesVisit>) => JSON.stringify({
  status: p.rec.status, headline: p.rec.headline, budgetIssue: p.rec.budgetIssue, conflicts: p.rec.conflicts,
  options: p.rec.options.map((o) => ({ id: o.id, title: o.title, stops: o.stops.map((s) => [s.activityId, s.start, s.isMust, s.isNice]), skipped: [...o.skipped].map((s) => s.activityId + s.reason).sort(), extras: o.extras.map((e) => e.activityId + e.status).sort(), pass: o.pass.options.map((x) => [x.id, x.spend.known, x.spend.unknown.length]) })),
  req: p.requestedPasses.groups.map((g) => [g.title, g.state, g.lower, g.selection.map((i) => i.key + i.priority).sort()]),
  meetings: p.rec.meetings.map((m) => m.companyId + m.priority).sort(),
});
let diffsPerm = 0, diffsDup = 0, cases = 0; const dupKeys: Record<string, number> = {}; let reqEx: any = null;
const ex: any[] = [];
for (let k = 0; k < N; k++) {
  const date = pick(['2027-01-06', '2027-01-07', '2027-01-08'] as const);
  const st = 540 + Math.floor(rnd() * 24) * 10, en = Math.min(1140, st + 120 + Math.floor(rnd() * 40) * 10);
  const sessions = ds.activities.filter((a) => a.facts.timing.kind === 'fixed' && a.facts.timing.date === date);
  const targets: Target[] = [];
  for (let i = 0; i < 1 + Math.floor(rnd() * 6); i++) { const a = pick(sessions); if (!targets.some((t) => t.refId === a.id)) targets.push({ kind: 'session', refId: a.id, priority: rnd() < 0.5 ? 'must' : 'nice' }); }
  if (rnd() < 0.5) targets.push({ kind: 'booth', refId: pick(['booth-sonatus', ...routeBooths.map((b) => b.id)]), priority: rnd() < 0.5 ? 'must' : 'nice' });
  if (rnd() < 0.3) targets.push({ kind: 'meeting', refId: 'sonatus', priority: rnd() < 0.5 ? 'must' : 'nice' });
  const food = rnd() < 0.3;
  const companyVisits = food ? foodVisits.filter(() => rnd() < 0.5) : undefined;
  const brief: Brief = base({ date, availStart: hh(st), availEnd: hh(en), targets, heldPass: pick(['none', 'standard', 'premium'] as const), budgetUsd: pick([null, 0, 349, 1750] as const),
    interests: rnd() < 0.4 ? ['sdv', 'mobility-business'] : [],
    ...(food ? { productCategory: 'food-analysis', counterpart: 'integration-partner', productName: '식품 검사기', companyVisits } : {}) });
  cases++;
  const a = sig(planCesVisit(brief));
  const perm = { ...brief, targets: shuffle(targets), ...(companyVisits ? { companyVisits: shuffle(companyVisits) } : {}) };
  const b = sig(planCesVisit(perm));
  if (a !== b) { diffsPerm++; if (ex.length < 3) ex.push({ kind: 'perm', k, targets: targets.map((t) => t.refId + ':' + t.priority), perm: perm.targets.map((t) => t.refId), a: a.slice(0, 400), b: b.slice(0, 400) }); }
  const dupTargets = [...targets, ...targets.filter(() => rnd() < 0.5).map((t) => ({ ...t }))];
  const c = sig(planCesVisit({ ...brief, targets: dupTargets }));
  if (a !== c) { diffsDup++; const A1 = JSON.parse(a), C1 = JSON.parse(c); const keys = Object.keys(A1).filter((x) => JSON.stringify(A1[x]) !== JSON.stringify(C1[x])); for (const x of keys) dupKeys[x] = (dupKeys[x] ?? 0) + 1;
    if (keys.some((x) => x !== 'req') && ex.length < 6) ex.push({ kind: 'dup-same-priority', k, keys, a: JSON.stringify(A1[keys.find((x) => x !== 'req')!]).slice(0, 600), c: JSON.stringify(C1[keys.find((x) => x !== 'req')!]).slice(0, 600) });
    if (keys.includes('req') && !reqEx) reqEx = { a: A1.req, c: C1.req }; }
}
console.log(JSON.stringify({ seed: SEED, cases, diffsPerm, diffsDup, dupKeys })); console.log('req example', JSON.stringify(reqEx).slice(0, 800));
for (const e of ex) console.log(JSON.stringify(e));
