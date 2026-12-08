// 방향 2·5: 일정 배치를 엔진과 독립적으로 전수 탐색해 비교한다.
// 오라클은 엔진 함수(scheduleSet, transfer, boothWindow, lunchSlot)를 쓰지 않는다.
import { CES_DATASET } from '../src/events/ces2027/program.js';
import { scheduleSet } from '../src/engine/schedule.js';
import { evaluateEligibility } from '../src/engine/eligibility.js';
import { PLAN_CONFIG } from '../src/config.js';
import { base } from './h.js';
import type { Activity, Brief } from '../src/engine/types.js';

const argv: string[] = (globalThis as any).process.argv;
const SEED = Number(argv[2] ?? 20261208);
const N = Number(argv[3] ?? 1500);
const GRID = Number(argv[4] ?? 5); // 오라클의 부스 시작 격자(분). 1이면 분 단위

function mulberry32(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(SEED);
const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;
const m = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
const hhmm = (x: number) => `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;

// 독립 규칙(설정 문서와 config 주석에서 읽은 값)
const SAME = 10, CROSS = 30, DUR = 25, LUNCH = 40, LW_S = m('11:30'), LW_E = m('14:00'), BW_S = m('10:30'), BW_E = m('16:30'), SPAN = 300, MAXSTOPS = 5;
const HOURS: Record<string, [number, number]> = { '2027-01-06': [m('10:00'), m('18:00')], '2027-01-07': [m('09:00'), m('18:00')], '2027-01-08': [m('09:00'), m('18:00')], '2027-01-09': [m('09:00'), m('16:00')] };
const buf = (a: string, b: string) => (a === b ? SAME : CROSS);

interface Slot { id: string; zone: string; s: number; e: number; fixed: boolean }

function oracle(acts: Activity[], brief: Brief) {
  const aS = m(brief.availStart), aE = m(brief.availEnd);
  const needLunch = aE - aS >= SPAN && Math.min(aE, LW_E) - Math.max(aS, LW_S) >= LUNCH;
  const hours = HOURS[brief.date];
  const win = { s: Math.max(aS, BW_S, hours ? hours[0] : 0), e: Math.min(aE, BW_E, hours ? hours[1] : 1440) };
  let feasible = false, lunchFeasible = false;
  let minMovesAll = Infinity, minMovesLunch = Infinity;
  const n = acts.length;
  const used = new Array(n).fill(false);
  const seq: Slot[] = [];
  const lunchOk = () => {
    // 간격마다 이동 여유를 먼저 쓰고 남는 시간에 40분(11:30–14:00 안)
    for (let i = 0; i <= seq.length; i++) {
      const prev = seq[i - 1], next = seq[i];
      const gs = prev ? prev.e + (next ? buf(prev.zone, next.zone) : 0) : aS;
      const ge = next ? next.s : aE;
      const s = Math.max(gs, LW_S);
      if (s + LUNCH <= Math.min(ge, LW_E)) return true;
    }
    return false;
  };
  const moves = () => seq.slice(1).filter((x, i) => x.zone !== seq[i]!.zone).length;
  const dfs = () => {
    if (seq.length === n) {
      feasible = true;
      const mv = moves();
      minMovesAll = Math.min(minMovesAll, mv);
      if (!needLunch || lunchOk()) { lunchFeasible = true; minMovesLunch = Math.min(minMovesLunch, mv); }
      return;
    }
    const prev = seq.at(-1);
    for (let i = 0; i < n; i++) {
      if (used[i]) continue;
      const a = acts[i]!; const zone = a.facts.venue.zone!;
      const t = a.facts.timing;
      const earliest = prev ? prev.e + buf(prev.zone, zone) : aS;
      used[i] = true;
      if (t.kind === 'fixed') {
        const s = m(t.start), e = m(t.end);
        if (s >= earliest && s >= aS && e <= aE) { seq.push({ id: a.id, zone, s, e, fixed: true }); dfs(); seq.pop(); }
      } else {
        const first = Math.ceil(Math.max(earliest, win.s) / GRID) * GRID;
        for (let s = first; s + DUR <= win.e; s += GRID) { seq.push({ id: a.id, zone, s, e: s + DUR, fixed: false }); dfs(); seq.pop(); }
      }
      used[i] = false;
    }
  };
  dfs();
  return { needLunch, feasible, lunchFeasible, minMovesAll, minMovesLunch };
}

// 엔진 결과 자체의 유효성(독립 규칙으로 검사)
function validPlacement(r: NonNullable<ReturnType<typeof scheduleSet>>, brief: Brief) {
  const errs: string[] = [];
  const p = r.placed;
  const aS = m(brief.availStart), aE = m(brief.availEnd);
  const hours = HOURS[brief.date];
  for (let i = 0; i < p.length; i++) {
    const x = p[i]!;
    if (x.start < aS || x.end > aE) errs.push('가용 시간 밖 ' + x.activity.id);
    if (!x.fixed && (x.start < Math.max(BW_S, hours?.[0] ?? 0) || x.end > Math.min(BW_E, hours?.[1] ?? 1440))) errs.push('부스 창 밖 ' + x.activity.id);
    if (i > 0 && x.start - p[i - 1]!.end < buf(p[i - 1]!.zone, x.zone)) errs.push('여유 부족 ' + p[i - 1]!.activity.id + '→' + x.activity.id);
  }
  if (r.lunch) {
    if (r.lunch.start < LW_S || r.lunch.end > LW_E || r.lunch.end - r.lunch.start !== LUNCH) errs.push('점심 창 위반');
    for (const x of p) if (x.start < r.lunch.end && r.lunch.start < x.end) errs.push('점심과 겹침 ' + x.activity.id);
  }
  return errs;
}

const ds = CES_DATASET;
const booths = ds.activities.filter((a) => a.type === 'booth' && a.facts.venue.zone);
const dates = ['2027-01-06', '2027-01-07', '2027-01-08'] as const;
const stats = { cases: 0, feasMismatch: 0, lunchMismatch: 0, movesMismatch: 0, invalid: 0, skippedEligibility: 0 };
const examples: any[] = [];
for (let k = 0; k < N; k++) {
  const date = pick(dates);
  const st = m('09:00') + Math.floor(rnd() * 37) * 5 + (rnd() < 0.15 ? Math.floor(rnd() * 5) : 0);
  const en = Math.min(m('18:30'), st + 90 + Math.floor(rnd() * 60) * 5 + (rnd() < 0.15 ? Math.floor(rnd() * 5) : 0));
  const brief = base({ date, availStart: hhmm(st), availEnd: hhmm(en) });
  const fixedPool = ds.activities.filter((a) => a.facts.timing.kind === 'fixed' && a.facts.timing.date === date && a.facts.venue.zone && evaluateEligibility(a, brief, PLAN_CONFIG).eligible);
  const nf = Math.floor(rnd() * 4), nb = Math.floor(rnd() * 3) + (rnd() < 0.2 ? 1 : 0);
  const set = new Map<string, Activity>();
  // 점심 창 근처를 자주 고르도록 앞쪽 후보를 섞는다
  const nearLunch = fixedPool.filter((a) => { const t = a.facts.timing as any; return m(t.end) >= LW_S - 30 && m(t.start) <= LW_E + 30; });
  for (let i = 0; i < nf && fixedPool.length; i++) { const a = pick(rnd() < 0.6 && nearLunch.length ? nearLunch : fixedPool); set.set(a.id, a); }
  for (let i = 0; i < nb; i++) { const a = pick(booths); if (evaluateEligibility(a, brief, PLAN_CONFIG).eligible) set.set(a.id, a); else stats.skippedEligibility++; }
  const acts = [...set.values()];
  if (!acts.length || acts.length > MAXSTOPS) continue;
  stats.cases++;
  const eng = scheduleSet(acts, brief, PLAN_CONFIG, ds.movement);
  const o = oracle(acts, brief);
  const rec = { seed: SEED, k, date, avail: brief.availStart + '-' + brief.availEnd, acts: acts.map((a) => `${a.id}[${a.facts.venue.zone}${a.facts.timing.kind === 'fixed' ? ' ' + (a.facts.timing as any).start + '-' + (a.facts.timing as any).end : ''}]`), engine: eng ? { lunch: eng.lunch, moves: eng.moves, placed: eng.placed.map((p) => `${p.activity.id}@${hhmm(p.start)}`) } : null, oracle: o };
  (stats as any).feasible = ((stats as any).feasible ?? 0) + Number(o.feasible);
  (stats as any).needLunchFeasible = ((stats as any).needLunchFeasible ?? 0) + Number(o.feasible && o.needLunch);
  (stats as any).lunchFeasible = ((stats as any).lunchFeasible ?? 0) + Number(o.needLunch && o.lunchFeasible);
  (stats as any).feasibleNoLunch = ((stats as any).feasibleNoLunch ?? 0) + Number(o.needLunch && o.feasible && !o.lunchFeasible);
  (stats as any).multiFlexFeasible = ((stats as any).multiFlexFeasible ?? 0) + Number(o.feasible && acts.filter((a) => a.facts.timing.kind !== 'fixed').length >= 2);
  (stats as any).movesPositive = ((stats as any).movesPositive ?? 0) + Number(o.feasible && o.minMovesAll > 0);
  if (!!eng !== o.feasible) { stats.feasMismatch++; examples.push({ kind: 'feasibility', ...rec }); continue; }
  if (!eng) continue;
  const errs = validPlacement(eng, brief);
  if (errs.length) { stats.invalid++; examples.push({ kind: 'invalid', errs, ...rec }); }
  if (o.needLunch && !!eng.lunch !== o.lunchFeasible) { stats.lunchMismatch++; examples.push({ kind: 'lunch', ...rec }); }
  const target = o.lunchFeasible ? o.minMovesLunch : o.minMovesAll;
  if (eng.moves !== target && (!o.needLunch || !!eng.lunch === o.lunchFeasible)) { stats.movesMismatch++; examples.push({ kind: 'moves', target, ...rec }); }
}
console.log(JSON.stringify({ seed: SEED, n: N, grid: GRID, stats }, null, 1));
const byKind: Record<string, any[]> = {};
for (const e of examples) (byKind[e.kind] ??= []).push(e);
for (const [kind, xs] of Object.entries(byKind)) {
  // 활동 수가 적은 예부터
  xs.sort((a, b) => a.acts.length - b.acts.length);
  console.log('\n## ' + kind + ' ' + xs.length);
  for (const x of xs.slice(0, 4)) console.log(JSON.stringify(x));
}
