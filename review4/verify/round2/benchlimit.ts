// 부스 10곳 + 발표 2회 입력으로 planCesVisit 실행 시간과 이동 판정 호출 수를 측정한다.
// 같은 파일을 수정 전(a0ee6a0)과 수정 후 복사본에서 그대로 실행한다.
import { EXAMPLE_HANBIT } from '../src/data/examples.js';
import type { Brief } from '../src/engine/types.js';
import { CES_DATASET } from '../src/events/ces2027/program.js';
import { planCesVisit } from '../src/events/ces2027/plan.js';
import { visitChoices } from '../src/events/ces2027/visits.js';
import { matchCompanies } from '../src/engine/companyMatch.js';
import { CES_COMPANY_CATALOG, cesCompanyRequest } from '../src/events/ces2027/companyCatalog.js';

const argv: string[] = (globalThis as any).process.argv;
const RUNS = Number(argv[2] ?? 7);
const HELD = (argv[3] ?? 'none') as Brief['heldPass'];
const base: Brief = { ...EXAMPLE_HANBIT, productCategory: 'other', productName: '병원 급식용 식품 검사기', counterpart: 'product-provider',
  interests: [], interestCompanies: [], targets: [], date: '2027-01-07', availStart: '09:00', availEnd: '17:00',
  registrationDate: '2026-12-08', budgetUsd: 300, budgetPolicy: 'limit', heldPass: HELD };
const m = matchCompanies(CES_COMPANY_CATALOG, cesCompanyRequest(base));
const seen = new Set<string>();
const companyVisits: string[] = [];
for (const c of [...m.priority, ...m.conditional]) for (const v of visitChoices(c.company.id)) {
  if (v.activityId && !seen.has(v.activityId) && seen.size < 10) { seen.add(v.activityId); companyVisits.push(v.id); }
}
const sessions = ['CES27-0fb7254414b69233' /* 1/7 11:00 Venetian Standard */, 'CES27-8e2bc83576d41861' /* 1/7 15:00 Venetian Health */];
const brief: Brief = { ...base, companyVisits, optionalCompanyVisits: companyVisits.slice(5),
  targets: sessions.map((refId, i) => ({ kind: 'session', refId, priority: i === 0 ? 'must' : 'nice' })) };

const original = CES_DATASET.movement!;
let calls = 0;
CES_DATASET.movement = (...args) => { calls++; return original(...args); };
const now = () => (globalThis as any).performance.now() as number;
const times: number[] = [];
let callsPerRun = 0;
let result: ReturnType<typeof planCesVisit> | null = null;
for (let i = 0; i < RUNS + 2; i++) {
  calls = 0;
  const t0 = now();
  result = planCesVisit(brief);
  const dt = now() - t0;
  if (i >= 2) { times.push(dt); callsPerRun = calls; }
}
times.sort((a, b) => a - b);
const o = result!.rec.options[0];
const plans = (result as any).passPlans?.plans as any[] | undefined;
console.log(JSON.stringify({
  heldPass: HELD, booths: seen.size, sessions: sessions.length, runs: RUNS,
  medianMs: Math.round(times[Math.floor(times.length / 2)]! * 10) / 10,
  minMs: Math.round(times[0]! * 10) / 10, maxMs: Math.round(times.at(-1)! * 10) / 10,
  movementCallsPerRun: callsPerRun,
  primaryStops: o?.stops.map((s) => s.activityId),
  plans: plans?.map((p) => ({ id: p.id, stops: p.option?.stops.map((s: any) => s.activityId), budget: p.price.state })),
  stats: (result as any).passPlans?.stats,
}));

// 수정 후 코드에서만: 구매안마다 일정 배치 결과를 공유하지 않았을 때와 비교한다.
if ((result as any).passPlans && argv[4] === 'compare') {
  const pp = await import('../src/engine/passPlans.js' as string);
  const rc = await import('../src/engine/recommend.js' as string);
  const cp = await import('../src/events/ces2027/purchasePlans.js' as string);
  const { PRICING } = await import('../src/data/pricing.js');
  const { PLAN_CONFIG } = await import('../src/config.js');
  const sel = result!.selection.brief;
  const specs = cp.cesPurchasePlans(sel, CES_DATASET);
  const opts = { dataset: CES_DATASET, pricing: PRICING, config: PLAN_CONFIG };
  const run = (shareAll: boolean) => {
    calls = 0; let runs = 0; const t0 = now();
    const sharedAll = rc.createShared();
    rc.recommend(sel, { ...opts, shared: sharedAll });
    if (shareAll) { pp.comparePassPlans(sel, specs, { ...opts, shared: sharedAll }); runs = sharedAll.stats.scheduleRuns; }
    else { runs = sharedAll.stats.scheduleRuns; for (const s of specs) { const sh = rc.createShared(); pp.comparePassPlans(sel, [s], { ...opts, shared: sh }); runs += sh.stats.scheduleRuns; } }
    return { ms: Math.round((now() - t0) * 10) / 10, scheduleRuns: runs, movementCalls: calls };
  };
  const pick = (f: () => any) => { const xs = [f(), f(), f(), f(), f()]; xs.sort((a, b) => a.ms - b.ms); return xs[2]; };
  console.log(JSON.stringify({ heldPass: HELD, specs: specs.map((s: any) => s.id), shared: pick(() => run(true)), separate: pick(() => run(false)) }));
}
