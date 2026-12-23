import type { PlanConfig } from '../config.js';
import type { Activity, Brief, LunchSlot, ZoneId } from './types.js';
import {assessMovement, memoMovement, type ResolveMovement} from './movement.js';
import { boothWindow } from './eligibility.js';
import { freeTimeWindows, overlappingTime, toMin } from './time.js';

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
  if (a === b) return cfg.bufferSameZoneMin;
  const sameCampus = cfg.campuses.some((campus) => campus.test(a) && campus.test(b));
  return sameCampus ? cfg.bufferCrossZoneMin : cfg.bufferCrossCampusMin;
}

/** 두 활동을 한 사람이 계획용 여유를 지키며 모두 소화할 수 있는가 */
export function transfer(previous: Placed, activity: Activity, start: number, cfg: PlanConfig, day: string, resolve?: ResolveMovement) {
  const fallback = bufferBetween(previous.zone, activity.facts.venue.zone!, cfg);
  return assessMovement(start - previous.end, fallback, resolve?.(previous.activity, activity, day, previous.end, start), cfg.bufferCrossZoneMin);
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
    const slot = freeTimeWindows(Math.max(gapStart, lwS), Math.min(gapEnd, lwE), brief.blockedTimes)
      .find(window => window.end - window.start >= cfg.lunchMin);
    if (slot) return { start: slot.start, end: slot.start + cfg.lunchMin };
  }
  return null;
}

export function lunchRequired(brief: Brief, cfg: PlanConfig): boolean {
  const availS = toMin(brief.availStart);
  const availE = toMin(brief.availEnd);
  return availE - availS >= cfg.lunchRequiredWhenSpanMin &&
    freeTimeWindows(Math.max(availS, toMin(cfg.lunchWindow.start)),
      Math.min(availE, toMin(cfg.lunchWindow.end)), brief.blockedTimes)
      .some(window => window.end - window.start >= cfg.lunchMin);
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
 * 방문 사이에 이유 없이 길게 비는 시간(시간 단위 올림). 이동 여유·점심·기존 일정은 빈 시간으로 세지 않는다.
 * 분 단위로 비교하면 몇 분을 줄이려고 건물을 오가게 되므로 한 시간 단위로 묶는다.
 */
function idleHours(placed: Placed[], lunch: LunchSlot | null, required: number[], brief: Brief, cfg: PlanConfig): number {
  let excess = 0;
  for (let i = 1; i < placed.length; i++) {
    const from = placed[i - 1]!.end, to = placed[i]!.start;
    const open = freeTimeWindows(from + required[i - 1]!, to, brief.blockedTimes).reduce((sum, w) => sum + w.end - w.start, 0);
    const rest = lunch && lunch.start >= from && lunch.end <= to ? cfg.lunchMin : 0;
    excess += Math.max(0, open - rest - cfg.idleToleranceMin);
  }
  return Math.ceil(excess / 60);
}

/**
 * 고정 세션을 먼저 놓고, 그 사이에 부스(유연 방문)를 배치한다.
 * 같은 활동 집합에 대해서는 (점심 여유 확보 → 긴 공백 최소 → 장소 이동 최소 → 이른 시각) 순으로 가장 좋은 배치 하나만 돌려준다.
 * 배치할 수 없으면 null.
 */
export function scheduleSet(acts: Activity[], brief: Brief, cfg: PlanConfig, resolve?: ResolveMovement, balanceDay = false): ScheduleResult | null {
  const fixed: Placed[] = [];
  const flex: Activity[] = [];
  for (const a of acts) {
    const t = a.facts.timing;
    const zone = a.facts.venue.zone;
    if (!zone) return null;
    if (t.kind === 'fixed') {
      const start = toMin(t.start);
      const end = toMin(t.end);
      if (overlappingTime(brief.blockedTimes, start, end)) return null;
      fixed.push({ activity: a, start, end, zone, fixed: true });
    } else flex.push(a);
  }
  for (let i = 0; i < fixed.length; i++) {
    for (let j = i + 1; j < fixed.length; j++) {
      if (fixed[i]!.start < fixed[j]!.end && fixed[j]!.start < fixed[i]!.end) return null;
    }
  }
  flex.sort((a, b) => a.id.localeCompare(b.id));

  const needLunch = lunchRequired(brief, cfg);
  const mustArrive = new Set(brief.targets.filter(t=>t.kind!=='meeting'&&t.priority==='must').map(t=>t.refId));
  const chosen = new Set(brief.targets.filter(t=>t.kind!=='meeting').map(t=>t.refId));
  // 먼저 계획용 여유를 모두 지켜 본다. 그렇게 담을 수 없을 때만 고객이 고른 방문끼리 최소 간격까지 허용하고 도착 미확인으로 남긴다.
  let relaxed = false;
  let paced = false;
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
    // A later booth can remove an unverified transfer before a required appointment.
    const riskyArrivals = transitions.filter((m,i)=>m.status==='unknown' && mustArrive.has(placed[i+1]!.activity.id)).length;
    const idle = flex.length ? idleHours(placed, lunch, transitions.map((m) => m.required), brief, cfg) : 0;
    const tight = transitions.filter((m) => m.gap < m.required).length;
    // A full-day visitor can make productive use of both sides of lunch.
    // Never gain a later stop at the expense of lunch, travel or a long idle gap.
    const am = balanceDay ? placed.filter(p => p.start < 12 * 60).length : 0;
    const pm = balanceDay ? placed.filter(p => p.start >= 13 * 60).length : 0;
    const key = [needLunch && !lunch ? 1 : 0, riskyArrivals, tight, idle, moves, transitions.filter((m) => m.status === 'unknown').length,
      transitions.filter((m) => !m.steps.length).length, offGrid, -Math.min(am, pm), Number(!paced), sumStarts];
    if (!best || compareKey(key, best.key) < 0) {
      best = { result: { placed, lunch, lunchRequired: needLunch, moves, sameZoneMoves: same }, key };
    }
  };

  // For each visit order, the earliest placement leaves the most time for later stops.
  // Try reserving lunch in each gap once, instead of enumerating every five-minute slot.
  const place = (fixedIndex: number, remaining: Activity[], reservedLunch: boolean) => {
    if (fixedIndex === fixed.length && !remaining.length) { evaluate(); return; }
    if (best && best.key.slice(0, 4).every((n) => n === 0)) {
      const { moves: movesSoFar } = countMoves(current);
      const remZones = new Set<ZoneId>();
      for (const r of remaining) remZones.add(r.facts.venue.zone!);
      for (let i = fixedIndex; i < fixed.length; i++) remZones.add(fixed[i]!.zone);
      const lastZone = current.at(-1)?.zone;
      const minExtra = remZones.size === 0 ? 0 : lastZone === undefined ? remZones.size - 1 : remZones.has(lastZone) ? remZones.size - 1 : remZones.size;
      if (movesSoFar + minExtra > best.key[4]!) return;
    }
    const previous = current.at(-1);
    const insert = (a: Activity, fixedStop: Placed | undefined, rest: Activity[]) => {
      const zone = a.facts.venue.zone!;
      const pinned = relaxed && !!previous && chosen.has(previous.activity.id) && chosen.has(a.id);
      const approach = previous && transfer(previous,a,fixedStop?.start ?? previous.end,cfg,brief.date,resolve);
      const arrival = previous && approach ? previous.end + approach.required : toMin(brief.availStart);
      const window = windows.get(a.id);
      const earliest = Math.max(arrival, window?.start ?? 0,
        paced && previous ? previous.start + 60 : 0);
      const lunchStart = Math.max(arrival, toMin(cfg.lunchWindow.start));
      const reservedLunchStart = needLunch && !reservedLunch && !fixedStop
        ? freeTimeWindows(lunchStart, Math.min(toMin(cfg.lunchWindow.end), toMin(brief.availEnd)), brief.blockedTimes)
          .find(slot => slot.end - slot.start >= cfg.lunchMin)?.start
        : undefined;
      // 부스 시작은 5분 단위로 먼저 맞추고, 가용 시간이나 이동 여유가 5분 단위가 아니면 정확한 시각도 함께 검토한다
      // (올림한 시각으로는 뒤 고정 일정·가용 시간 안에 들어가지 않아도 정확한 시각으로는 들어갈 수 있다).
      const tryStart = (initial: number, after: number, lunch: boolean, snap: boolean): boolean => {
        let start = initial;
        let sawOffGridNeed = false;
        if (start < after || (!fixedStop && start + dur > window!.end)) return false;
        while (true) {
          const personal = overlappingTime(brief.blockedTimes, start, fixedStop?.end ?? start + dur);
          const move = previous && resolve ? transfer(previous,a,start,cfg,brief.date,resolve) : null;
          const needsMovement = !!move && move.gap < move.required && !(pinned && move.status === 'unknown');
          if (!personal && !needsMovement) break;
          if (fixedStop) return sawOffGridNeed;
          const need = Math.max(personal?.end ?? 0, needsMovement ? previous!.end + move.required : 0);
          if (need % step !== 0) sawOffGridNeed = true;
          start = snap ? Math.ceil(need / step) * step : need;
          if (start + dur > window!.end) return sawOffGridNeed;
        }
        const stop = fixedStop ?? {activity:a, start, end:start + dur, zone, fixed:false};
        current.push(stop);
        place(fixedIndex + Number(!!fixedStop), rest, lunch);
        current.pop();
        return sawOffGridNeed;
      };
      const tryAt = (after: number, lunch: boolean) => {
        if (fixedStop) { tryStart(fixedStop.start, after, lunch, false); return; }
        const rounded = Math.ceil(after / step) * step;
        // 직전 유연 부스가 5분 격자에 들어갈 수 있었는데도 비격자 시각을 택한 경로에서는,
        // 이번 부스를 다시 5분 격자로 올리는 배치가 직전 부스부터 격자에 맞춘 배치에 지배되므로 중복 분기(2^k)를 생략한다.
        const prevVoluntaryOffGrid = !brief.blockedTimes?.length && !!previous && !previous.fixed && previous.start % step !== 0 &&
          dur % step === 0 && (after - previous.end) % step === 0 &&
          Math.ceil(previous.start / step) * step + dur <= (windows.get(previous.activity.id)?.end ?? 0);
        const sawOffGridNeed = prevVoluntaryOffGrid ? false : tryStart(rounded, after, lunch, true);
        if (rounded !== after || sawOffGridNeed) tryStart(after, after, lunch, false);
      };
      const least = pinned && approach!.minutes === null ? Math.min(cfg.bufferCrossZoneMin, approach!.required) : null;
      if (least !== null && previous && least < approach!.required) {
        tryAt(Math.max(previous.end + least, window?.start ?? 0), reservedLunch);
        // The same fixed time would otherwise be explored twice.
        if (fixedStop) return;
      }
      tryAt(earliest, reservedLunch);
      if (reservedLunchStart !== undefined && earliest < reservedLunchStart + cfg.lunchMin) {
        const afterLunch = reservedLunchStart + cfg.lunchMin;
        tryAt(afterLunch, true);
        // A single additional start, only for automatic booths. Never slide a fixed session.
        if (balanceDay && previous && afterLunch < 13 * 60 && !chosen.has(a.id)) tryAt(13 * 60, true);
      }
    };
    const next = fixed[fixedIndex];
    if (next) insert(next.activity, next, remaining);
    // 같은 구역 부스를 먼저 이어 배치해 최소 이동 상한을 일찍 찾고 불필요한 왕복 순열을 가지치기한다.
    const ordered = previous
      ? [...remaining.filter((r) => r.facts.venue.zone === previous.zone), ...remaining.filter((r) => r.facts.venue.zone !== previous.zone)]
      : remaining;
    for (const a of ordered) insert(a, undefined, remaining.filter((r) => r !== a));
  };
  place(0, flex, false);
  // On a booth-only automatic day, also try one stop per hour, leaving
  // time to explore nearby exhibits. The compact placement stays available.
  if (balanceDay && !fixed.length && !chosen.size) {
    paced = true;
    place(0, flex, false);
    paced = false;
  }
  const strict = best as { key: number[] } | null;
  const picked = acts.filter((a) => chosen.has(a.id));
  const apart = picked.some((a, i) => picked.slice(i + 1).some((b) =>
    bufferBetween(a.facts.venue.zone!, b.facts.venue.zone!, cfg) > cfg.bufferCrossZoneMin));
  if (strict?.key[0] !== 0 && apart) {
    relaxed = true;
    place(0, flex, false);
  }
  return best ? (best as { result: ScheduleResult }).result : null;
}

function compareKey(a: number[], b: number[]): number {
  for (let i = 0; i < a.length; i++) {
    if (a[i]! !== b[i]!) return a[i]! - b[i]!;
  }
  return 0;
}

/** 같은 의뢰를 여러 구매안으로 계산할 때 일정 배치와 이동 판정 결과를 함께 쓴다. */
export interface RecommendShared {
  schedules: Map<string, ScheduleResult | null>;
  movementSource?: ResolveMovement;
  movement?: ResolveMovement;
  stats: { scheduleRuns: number; scheduleReuses: number };
}

export function createShared(): RecommendShared {
  return { schedules: new Map(), stats: { scheduleRuns: 0, scheduleReuses: 0 } };
}

/** 공유 기억 장치를 쓰는 일정 배치 함수. 같은 날·같은 가용 시간·같은 활동 묶음이면 결과를 다시 쓴다. */
export function sharedScheduler(shared: RecommendShared, brief: Brief, cfg: PlanConfig, resolve?: ResolveMovement) {
  if (shared.movementSource !== resolve || !shared.movement) {
    shared.movementSource = resolve;
    shared.movement = memoMovement(resolve);
  }
  const movement = shared.movement;
  const required = brief.targets.filter(t=>t.kind!=='meeting'&&t.priority==='must').map(t=>t.refId).sort();
  const chosen = brief.targets.filter(t=>t.kind!=='meeting').map(t=>t.refId).sort();
  const prefix = JSON.stringify([brief.date,brief.availStart,brief.availEnd,brief.useExhibitHours,required,chosen,brief.blockedTimes])+'|';
  const schedule = (acts: readonly Activity[]) => {
    const key = prefix + acts.map((a) => a.id).sort().join('|');
    const cached = shared.schedules.get(key);
    if (cached !== undefined) {
      shared.stats.scheduleReuses++;
      return cached;
    }
    shared.stats.scheduleRuns++;
    const result = scheduleSet([...acts], brief, cfg, movement);
    shared.schedules.set(key, result);
    return result;
  };
  return { schedule, movement };
}
