import type { PlanConfig } from '../config.js';
import type { Activity, Brief, LunchSlot, ZoneId } from './types.js';
import { boothWindow } from './eligibility.js';
import { toMin } from './time.js';

export interface Placed {
  activity: Activity;
  start: number;
  end: number;
  zone: ZoneId;
  fixed: boolean;
}

export interface ScheduleResult {
  placed: Placed[];
  lunch: LunchSlot | null;
  lunchRequired: boolean;
  moves: number;
  sameZoneMoves: number;
}

/** 계획용 최소 여유. 실제 이동 소요 시간이 아니다. */
export function bufferBetween(a: ZoneId, b: ZoneId, cfg: PlanConfig): number {
  return a === b ? cfg.bufferSameZoneMin : cfg.bufferCrossZoneMin;
}

/** 두 활동을 한 사람이 계획용 여유를 지키며 모두 소화할 수 있는가 */
export function compatible(x: Placed, y: Placed, cfg: PlanConfig): boolean {
  if (x.start <= y.start) return x.end + bufferBetween(x.zone, y.zone, cfg) <= y.start;
  return y.end + bufferBetween(y.zone, x.zone, cfg) <= x.start;
}

function lunchSlot(placed: Placed[], brief: Brief, cfg: PlanConfig): LunchSlot | null {
  const availS = toMin(brief.availStart);
  const availE = toMin(brief.availEnd);
  const lwS = toMin(cfg.lunchWindow.start);
  const lwE = toMin(cfg.lunchWindow.end);
  for (let i = 0; i <= placed.length; i++) {
    const prev = placed[i - 1];
    const next = placed[i];
    // 이동 여유를 먼저 쓰고 다음 장소 근처에서 쉰다고 가정한다.
    const gapStart = prev ? prev.end + (next ? bufferBetween(prev.zone, next.zone, cfg) : 0) : availS;
    const gapEnd = next ? next.start : availE;
    const s = Math.max(gapStart, lwS);
    const e = s + cfg.lunchMin;
    if (e <= Math.min(gapEnd, lwE)) return { start: s, end: e };
  }
  return null;
}

export function lunchRequired(brief: Brief, cfg: PlanConfig): boolean {
  const availS = toMin(brief.availStart);
  const availE = toMin(brief.availEnd);
  const overlap = Math.min(availE, toMin(cfg.lunchWindow.end)) - Math.max(availS, toMin(cfg.lunchWindow.start));
  return availE - availS >= cfg.lunchRequiredWhenSpanMin && overlap >= cfg.lunchMin;
}

function countMoves(placed: Placed[]): { moves: number; same: number } {
  let moves = 0;
  let same = 0;
  for (let i = 1; i < placed.length; i++) {
    if (placed[i]!.zone !== placed[i - 1]!.zone) moves++;
    else same++;
  }
  return { moves, same };
}

/**
 * 고정 세션을 먼저 놓고, 그 사이에 부스(유연 방문)를 배치한다.
 * 같은 활동 집합에 대해서는 (점심 여유 확보 → 장소 이동 최소 → 이른 시각) 순으로 가장 좋은 배치 하나만 돌려준다.
 * 배치할 수 없으면 null.
 */
export function scheduleSet(acts: Activity[], brief: Brief, cfg: PlanConfig): ScheduleResult | null {
  const fixed: Placed[] = [];
  const flex: Activity[] = [];
  for (const a of acts) {
    const t = a.facts.timing;
    const zone = a.facts.venue.zone;
    if (!zone) return null;
    if (t.kind === 'fixed') fixed.push({ activity: a, start: toMin(t.start), end: toMin(t.end), zone, fixed: true });
    else flex.push(a);
  }
  for (let i = 0; i < fixed.length; i++) {
    for (let j = i + 1; j < fixed.length; j++) {
      if (!compatible(fixed[i]!, fixed[j]!, cfg)) return null;
    }
  }
  flex.sort((a, b) => a.id.localeCompare(b.id));

  const needLunch = lunchRequired(brief, cfg);
  const w = boothWindow(brief, cfg);
  const step = cfg.slotStepMin;
  const firstSlot = Math.ceil(w.start / step) * step;
  const dur = cfg.boothVisitMin;

  let best: { result: ScheduleResult; key: [number, number, number] } | null = null;
  const current: Placed[] = [...fixed];

  const evaluate = () => {
    const placed = [...current].sort((a, b) => a.start - b.start || a.activity.id.localeCompare(b.activity.id));
    const lunch = needLunch ? lunchSlot(placed, brief, cfg) : null;
    const { moves, same } = countMoves(placed);
    const sumStarts = placed.reduce((s, p) => s + (p.fixed ? 0 : p.start), 0);
    const key: [number, number, number] = [needLunch && !lunch ? 1 : 0, moves, sumStarts];
    if (!best || compareKey(key, best.key) < 0) {
      best = { result: { placed, lunch, lunchRequired: needLunch, moves, sameZoneMoves: same }, key };
    }
  };

  const place = (idx: number) => {
    if (idx === flex.length) {
      evaluate();
      return;
    }
    const a = flex[idx]!;
    const zone = a.facts.venue.zone as ZoneId;
    for (let s = firstSlot; s + dur <= w.end; s += step) {
      const cand: Placed = { activity: a, start: s, end: s + dur, zone, fixed: false };
      if (current.every((p) => compatible(p, cand, cfg))) {
        current.push(cand);
        place(idx + 1);
        current.pop();
      }
    }
  };
  place(0);
  return best ? (best as { result: ScheduleResult }).result : null;
}

function compareKey(a: number[], b: number[]): number {
  for (let i = 0; i < a.length; i++) {
    if (a[i]! !== b[i]!) return a[i]! - b[i]!;
  }
  return 0;
}
