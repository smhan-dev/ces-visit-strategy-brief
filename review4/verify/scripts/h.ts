// 공용 도우미: 기본 의뢰, 활동 조회, 결과 요약
import { EXAMPLE_HANBIT } from '../src/data/examples.js';
import type { Activity, Brief, Target } from '../src/engine/types.js';
import { CES_DATASET } from '../src/events/ces2027/program.js';
import { planCesVisit } from '../src/events/ces2027/plan.js';

export const ds = CES_DATASET;
export const A = (id: string): Activity => {
  const a = ds.activities.find((x) => x.id === id);
  if (!a) throw new Error('no activity ' + id);
  return a;
};
export const base = (over: Partial<Brief> = {}): Brief => ({
  ...EXAMPLE_HANBIT,
  interests: [],
  interestCompanies: [],
  targets: [],
  date: '2027-01-07',
  availStart: '09:00',
  availEnd: '18:00',
  registrationDate: '2026-12-07',
  budgetUsd: null,
  heldPass: 'premium',
  ...over,
});
export const S = (refId: string, priority: 'must' | 'nice' = 'must'): Target => ({ kind: 'session', refId, priority });
export const B = (refId: string, priority: 'must' | 'nice' = 'must'): Target => ({ kind: 'booth', refId, priority });

export function summary(p: ReturnType<typeof planCesVisit>) {
  const r = p.rec;
  return {
    status: r.status,
    headline: r.headline,
    budgetIssue: r.budgetIssue,
    conflicts: r.conflicts.map((c) => c.text),
    options: r.options.map((o) => ({
      id: o.id,
      title: o.title,
      stops: o.stops.map((s) => `${s.activityId}@${s.start}-${s.end}${s.isMust ? '!' : ''}`),
      mustMet: o.mustMet.length,
      mustTotal: o.mustTotal,
      mustMissed: o.mustMissed,
      judgment: o.judgment,
      pass: o.pass.options.map((x) => `${x.id}:${x.spend.known}${x.spend.unknown.length ? '+?' : ''}:${x.budget.status}`),
      skipped: o.skipped.map((s) => `${s.label} => ${s.reason}`),
      extras: o.extras.length,
    })),
    requested: p.requestedPasses.groups.map((g) => ({ title: g.title, state: g.state, lower: g.lower, pass: g.pass?.options.map((x) => `${x.id}:${x.spend.known}${x.spend.unknown.length ? '+?' : ''}`) })),
  };
}
export function show(label: string, v: unknown) {
  console.log('\n### ' + label);
  console.log(JSON.stringify(v, null, 1));
}
export { planCesVisit };
