import type { PlanConfig } from '../config.js';
import type { Activity, Brief, LunchSlot, ZoneId } from './types.js';
import {assessMovement, type ResolveMovement} from './movement.js';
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
export function transfer(previous: Placed, activity: Activity, start: number, cfg: PlanConfig, day: string, resolve?: ResolveMovement) {
  const fallback = bufferBetween(previous.zone, activity.facts.venue.zone!, cfg);
  return assessMovement(start - previous.end, fallback, resolve?.(previous.activity, activity, day, previous.end, start));
}

export function compatible(x: Placed, y: Placed, cfg: PlanConfig, day = '', resolve?: ResolveMovement): boolean {
  const [before, after] = x.start <= y.start ? [x,y] : [y,x];
  const m = transfer(before, after.activity, after.start, cfg, day, resolve);
  return m.status === 'unknown' || m.status === 'fits';
}

function lunchSlot(placed: Placed[], brief: Brief, cfg: PlanConfig, resolve?: ResolveMovement): LunchSlot | null {
  const availS = toMin(brief.availStart);
  const availE = toMin(brief.availEnd);
  const lwS = toMin(cfg.lunchWindow.start);
  const lwE = toMin(cfg.lunchWindow.end);
  for (let i = 0; i <= placed.length; i++) {
    const prev = placed[i - 1];
    const next = placed[i];
    // 이동 여유를 먼저 쓰고 다음 장소 근처에서 쉰다고 가정한다.
    const gapStart = prev ? prev.end + (next ? transfer(prev,next.activity,next.start,cfg,brief.date,resolve).required : 0) : availS;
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
export function scheduleSet(acts: Activity[], brief: Brief, cfg: PlanConfig, resolve?: ResolveMovement): ScheduleResult | null {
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
      if (fixed[i]!.start < fixed[j]!.end && fixed[j]!.start < fixed[i]!.end) return null;
    }
  }
  flex.sort((a, b) => a.id.localeCompare(b.id));

  const needLunch = lunchRequired(brief, cfg);
  const windows = new Map(flex.map((a) => [a.id, boothWindow(brief, cfg, a)]));
  const step = cfg.slotStepMin;
  const dur = cfg.boothVisitMin;
  fixed.sort((a, b) => a.start - b.start);
  let best: { result: ScheduleResult; key: number[] } | null = null;
  const current: Placed[] = [];

  const evaluate = () => {
    const placed = [...current].sort((a, b) => a.start - b.start || a.activity.id.localeCompare(b.activity.id));
    const lunch = needLunch ? lunchSlot(placed, brief, cfg, resolve) : null;
    const { moves, same } = countMoves(placed);
    const sumStarts = placed.reduce((s, p) => s + (p.fixed ? 0 : p.start), 0);
    // 5분 단위가 아닌 방문 제안 시각은 그 시각이어야만 일정이 성립할 때만 쓴다.
    const offGrid = placed.filter((p) => !p.fixed && p.start % cfg.slotStepMin !== 0).length;
    const transitions = placed.slice(1).map((p,i) => transfer(placed[i]!,p.activity,p.start,cfg,brief.date,resolve));
    const key = [needLunch && !lunch ? 1 : 0, moves, transitions.filter((m) => m.status === 'unknown').length,
      transitions.filter((m) => !m.steps.length).length, offGrid, sumStarts];
    if (!best || compareKey(key, best.key) < 0) {
      best = { result: { placed, lunch, lunchRequired: needLunch, moves, sameZoneMoves: same }, key };
    }
  };

  // For each visit order, the earliest placement leaves the most time for later stops.
  // Try reserving lunch in each gap once, instead of enumerating every five-minute slot.
  const place = (fixedIndex: number, remaining: Activity[], reservedLunch: boolean) => {
    if (fixedIndex === fixed.length && !remaining.length) { evaluate(); return; }
    const previous = current.at(-1);
    const insert = (a: Activity, fixedStop: Placed | undefined, rest: Activity[]) => {
      const zone = a.facts.venue.zone!;
      const arrival = previous ? previous.end + transfer(previous,a,fixedStop?.start ?? previous.end,cfg,brief.date,resolve).required : toMin(brief.availStart);
      const window = windows.get(a.id);
      const earliest = Math.max(arrival, window?.start ?? 0);
      const lunchStart = Math.max(arrival, toMin(cfg.lunchWindow.start));
      const lunchEnd = lunchStart + cfg.lunchMin;
      // 부스 시작은 5분 단위로 맞춘다. 가용 시간·이동 여유가 5분 단위가 아니면 맞추지 않은 시각도 함께 검토한다
      // (올림한 시각으로는 뒤 일정이 들어가지 않아도 정확한 시각으로는 들어갈 수 있다).
      const fitStart = (need: number) => {
        const rounded = Math.ceil(need / step) * step;
        return rounded + dur <= window!.end ? rounded : need;
      };
      const tryStart = (initial: number, after: number, lunch: boolean) => {
        let start = initial;
        if (start < after || (!fixedStop && start + dur > window!.end)) return;
        if (previous && resolve) {
          let move = transfer(previous,a,start,cfg,brief.date,resolve);
          while (move.gap < move.required) {
            if (fixedStop) return;
            start = fitStart(previous.end + move.required);
            if (start + dur > window!.end) return;
            move = transfer(previous,a,start,cfg,brief.date,resolve);
          }
        }
        const stop = fixedStop ?? {activity:a, start, end:start + dur, zone, fixed:false};
        current.push(stop);
        place(fixedIndex + Number(!!fixedStop), rest, lunch);
        current.pop();
      };
      const tryAt = (after: number, lunch: boolean) => {
        if (fixedStop) { tryStart(fixedStop.start, after, lunch); return; }
        const rounded = Math.ceil(after / step) * step;
        tryStart(rounded, after, lunch);
        if (rounded !== after) tryStart(after, after, lunch);
      };
      tryAt(earliest, reservedLunch);
      if (needLunch && !reservedLunch && !fixedStop && earliest < lunchEnd && lunchEnd <= toMin(cfg.lunchWindow.end))
        tryAt(lunchEnd, true);
    };
    const next = fixed[fixedIndex];
    if (next) insert(next.activity, next, remaining);
    for (const a of remaining) insert(a, undefined, remaining.filter((r) => r !== a));
  };
  place(0, flex, false);
  return best ? (best as { result: ScheduleResult }).result : null;
}

function compareKey(a: number[], b: number[]): number {
  for (let i = 0; i < a.length; i++) {
    if (a[i]! !== b[i]!) return a[i]! - b[i]!;
  }
  return 0;
}
