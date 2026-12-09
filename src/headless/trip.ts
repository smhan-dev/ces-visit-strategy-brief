// Date allocation is independent of the event, currency and pass model. Each candidate
// represents one visit (a repeatable session needs a separate occurrence ID).
export interface TripCandidate {
  id: string;
  dayIndexes: number[];
  priority: 'must' | 'nice' | 'suggested';
  score: number;
  preferred?: boolean;
}

interface Allocation {
  days: string[][];
  ids: string[];
  must: number;
  nice: number;
  preferred: number;
  score: number;
  costOrder: number[];
}

function compareOrder(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i]! < b[i]! ? -1 : 1;
  }
  return 0;
}

/** Keep alternative days for movable visits. Price the union of occurrence IDs in each state.
 * A null quote means that this purchase cannot cover that set (or the selected budget constraint).
 * Providers must only reject prefixes that cannot become valid by adding further visits.
 */
export function allocateTrip(
  dayCount: number,
  candidates: readonly TripCandidate[],
  fits: (day: number, ids: string[]) => boolean,
  costOrder: (ids: string[]) => number[] | null,
) {
  if (!Number.isInteger(dayCount) || dayCount < 1) throw new Error('방문일 수를 확인하십시오.');
  const seen = new Set<string>();
  for (const c of candidates) {
    if (
      !c.id ||
      seen.has(c.id) ||
      !Number.isFinite(c.score) ||
      c.dayIndexes.some((i) => !Number.isInteger(i) || i < 0 || i >= dayCount) ||
      new Set(c.dayIndexes).size !== c.dayIndexes.length
    )
      throw new Error('방문 후보 ID와 방문일을 확인하십시오.');
    seen.add(c.id);
  }
  const empty: Allocation = {
    days: Array.from({ length: dayCount }, () => []),
    ids: [],
    must: 0,
    nice: 0,
    preferred: 0,
    score: 0,
    costOrder: [],
  };
  let states = [empty];
  let searchLimited = false;
  const priority = { must: 0, nice: 1, suggested: 2 };
  const ordered = [...candidates].sort(
    (a, b) =>
      priority[a.priority] - priority[b.priority] ||
      a.dayIndexes.length - b.dayIndexes.length ||
      b.score - a.score ||
      a.id.localeCompare(b.id),
  );
  for (const item of ordered) {
    const next = [...states];
    for (const state of states) {
      const ids = [...state.ids, item.id];
      const price = costOrder(ids);
      if (!price) continue;
      for (const day of item.dayIndexes) {
        const visits = [...state.days[day]!, item.id];
        if (!fits(day, visits)) continue;
        const days = [...state.days];
        days[day] = visits;
        next.push({
          days,
          ids,
          must: state.must + Number(item.priority === 'must'),
          preferred: state.preferred + Number(!!item.preferred),
          nice: state.nice + Number(item.priority === 'nice'),
          score: state.score + item.score,
          costOrder: price,
        });
      }
    }
    next.sort(
      (a, b) =>
        b.must - a.must ||
        b.nice - a.nice ||
        b.preferred - a.preferred ||
        b.score - a.score ||
        b.ids.length - a.ids.length ||
        compareOrder(a.costOrder, b.costOrder),
    );
    // Preserve a bounded portfolio for large wishlists. Never represent a truncated search as proof of impossibility.
    searchLimited ||= next.length > 128;
    states = next.slice(0, 128);
  }
  return { days: states[0]!.days, ids: states[0]!.ids, searchLimited };
}
