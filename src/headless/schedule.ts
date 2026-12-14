// All minutes are on the same local event day. A place ID denotes one physical visit point.
export interface VisitWindow { start: number; end: number }
export type VisitTiming =
  | (VisitWindow & { kind: 'fixed' })
  | (VisitWindow & { kind: 'flexible'; duration: number });
export interface ScheduleCandidate { id: string; placeId: string; timing: VisitTiming; must: boolean; score: number }
export interface MovementLeg { from: string; to: string; minutes: number; source: string }
export interface VisitStop extends VisitWindow { id: string; placeId: string; movement: MovementLeg | null }
export interface VisitSchedule { stops: VisitStop[]; missedMust: string[]; searchLimited: boolean }

export function assertVisitWindow(w: VisitWindow): void {
  if (!Number.isInteger(w.start) || !Number.isInteger(w.end) || w.start < 0 || w.end > 1440 || w.start >= w.end)
    throw new RangeError('방문 시각은 같은 현지 날짜의 분 단위 범위여야 합니다.');
}

export function assertVisitTiming(t: VisitTiming): void {
  assertVisitWindow(t);
  if (t.kind === 'fixed') return;
  if (t.kind !== 'flexible' || !Number.isInteger(t.duration) || t.duration <= 0 || t.duration > t.end - t.start)
    throw new RangeError('유연 방문에는 운영 시간 안에 배치할 수 있는 양의 체류 시간이 필요합니다.');
}

function startBounds(t: VisitTiming, window: VisitWindow) {
  const duration = t.kind === 'fixed' ? t.end - t.start : t.duration;
  return { duration, earliest: Math.max(t.start, window.start), latest: Math.min(t.end, window.end) - duration };
}

/** Return one insertion's unknown legs, keeping the displayed stops fixed. No arrival time is inferred. */
export function missingMovementForVisit(window: VisitWindow, candidate: ScheduleCandidate, stops: readonly VisitStop[],
  legs: readonly MovementLeg[]): { from: string; to: string }[] {
  const { duration, earliest, latest } = startBounds(candidate.timing, window);
  let best: { from: string; to: string }[] | undefined;
  for (let i = 0; i <= stops.length; i++) {
    const prev = stops[i - 1];
    const next = stops[i];
    const missing: { from: string; to: string }[] = [];
    const requiredMinutes = (from: string, to: string): number => {
      const leg = legs.find(m => m.from === from && m.to === to);
      if (leg) return leg.minutes;
      if (from !== to) missing.push({ from, to });
      return 0; // lower bound only, used to rule out impossible gaps
    };
    const before = prev ? prev.end + requiredMinutes(prev.placeId, candidate.placeId) : window.start;
    const after = next ? next.start - requiredMinutes(candidate.placeId, next.placeId) : window.end;
    if (Math.max(before, earliest) > Math.min(after - duration, latest)) continue;
    if (!missing.length) return [];
    if (!best || missing.length < best.length) best = missing;
  }
  return best ?? [];
}

interface Path {
  stop: VisitStop | null;
  prev: Path | null;
  usedFlex: bigint;
  must: number;
  score: number;
  count: number;
}

const rank = (a: Path, b: Path) => b.must - a.must || b.score - a.score || b.count - a.count;
const MAX_MIXED_PATHS_PER_MINUTE = 64;

/** One outing with no specified starting venue. Travel times must cover the complete, directed leg. */
export function scheduleVisits(window: VisitWindow, candidates: readonly ScheduleCandidate[], legs: readonly MovementLeg[]): VisitSchedule {
  assertVisitWindow(window);
  const moves = new Map<string, Map<string, MovementLeg>>();
  for (const leg of legs) {
    if (!leg.from?.trim() || !leg.to?.trim() || !Number.isInteger(leg.minutes) || leg.minutes < 0 || !leg.source?.trim())
      throw new TypeError('이동 구간에는 출발지·도착지와 출처가 확인된 소요 시간이 필요합니다.');
    const from = moves.get(leg.from) ?? new Map<string, MovementLeg>();
    if (from.has(leg.to)) throw new Error('같은 방향의 이동 구간이 중복됩니다.');
    from.set(leg.to, leg);
    moves.set(leg.from, from);
  }

  const required = new Set<string>();
  const ids = new Set<string>();
  let nextBit = 0n;
  const pool = [...candidates].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0).flatMap((c) => {
    assertVisitTiming(c.timing);
    if (!c.id?.trim() || ids.has(c.id) || !c.placeId?.trim() || !Number.isFinite(c.score) || typeof c.must !== 'boolean')
      throw new TypeError('방문 후보의 고유 ID·장소·필수 여부·점수를 확인하십시오.');
    ids.add(c.id);
    if (c.must) required.add(c.id);
    const t = c.timing;
    const { duration, earliest, latest } = startBounds(t, window);
    if (earliest > latest) return [];
    return [{ c, duration, earliest, latest, bit: t.kind === 'flexible' ? 1n << nextBit++ : 0n }];
  });

  // Process routes by increasing finish time. With the same finish, place and visited booths,
  // the better prefix can reach every successor of the other. Past fixed sessions cannot repeat.
  const byEnd = new Map<number, Map<string, Path>>();
  const initial: Path = { stop: null, prev: null, usedFlex: 0n, must: 0, score: 0, count: 0 };
  byEnd.set(window.start, new Map([['', initial]]));
  let best = initial;
  let searchLimited = false;
  for (let minute = window.start; minute <= window.end; minute++) {
    const bucket = byEnd.get(minute);
    if (!bucket) continue;
    let paths = [...bucket.values()];
    byEnd.delete(minute);
    if (nextBit && paths.length > MAX_MIXED_PATHS_PER_MINUTE) {
      paths = paths.sort(rank).slice(0, MAX_MIXED_PATHS_PER_MINUTE);
      searchLimited = true;
    }
    for (const path of paths) {
      if (rank(path, best) < 0) best = path;
      for (const { c, earliest, latest, duration, bit } of pool) {
        if (minute > latest || (path.usedFlex & bit)) continue;
        const from = path.stop?.placeId;
        const movement = from ? moves.get(from)?.get(c.placeId) ?? null : null;
        if (from && from !== c.placeId && !movement) continue;
        const start = Math.max(minute + (movement?.minutes ?? 0), earliest);
        if (start > latest) continue;
        const end = start + duration;
        const usedFlex = path.usedFlex | bit;
        const key = usedFlex.toString() + ':' + c.placeId;
        const later = byEnd.get(end) ?? new Map<string, Path>();
        const next: Path = { stop: { id: c.id, placeId: c.placeId, start, end, movement }, prev: path, usedFlex,
          must: path.must + Number(c.must), score: path.score + c.score, count: path.count + 1 };
        const prior = later.get(key);
        if (!prior || rank(next, prior) < 0) later.set(key, next);
        byEnd.set(end, later);
      }
    }
  }
  const stops: VisitStop[] = [];
  for (let p: Path | null = best; p?.stop; p = p.prev) {
    stops.push(p.stop);
    required.delete(p.stop.id);
  }
  return { stops: stops.reverse(), missedMust: [...required], searchLimited };
}
