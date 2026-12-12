// Date allocation is independent of the event, currency and pass model. Each candidate
// represents one visit (a repeatable session needs a separate occurrence ID).
export interface TripCandidate {
  id: string;
  dayIndexes: number[];
  priority: 'must' | 'nice' | 'suggested';
  score: number;
  preferred?: boolean;
  /** One-based objective priority. Unranked visits follow all explicitly ranked objectives. */
  objectiveRank?: number;
}

interface Allocation {
  days: string[][];
  ids: string[];
  must: number;
  nice: number;
  objectiveRanks: number[];
  preferred: number;
  score: number;
  costOrder: number[];
}

function compareOrder(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) return a[i]! < b[i]! ? -1 : 1;
  }
  return a.length - b.length;
}

/** Keep alternative days for movable visits. The quote callback receives both the union of IDs
 * and the proposed daily allocation, so it can price edition-wide or date-specific products.
 * A null quote means that this purchase cannot cover that set (or the selected budget constraint).
 * Providers must only reject prefixes that cannot become valid by adding further visits.
 */
export function allocateTrip(
  dayCount: number,
  candidates: readonly TripCandidate[],
  fits: (day: number, ids: string[]) => boolean,
  costOrder: (ids: string[], days: string[][]) => number[] | null,
) {
  if (!Number.isInteger(dayCount) || dayCount < 1) throw new Error('방문일 수를 확인하십시오.');
  const seen = new Set<string>();
  for (const c of candidates) {
    if (
      !c.id ||
      seen.has(c.id) ||
      !Number.isFinite(c.score) ||
      (c.objectiveRank !== undefined && (!Number.isSafeInteger(c.objectiveRank) || c.objectiveRank < 1)) ||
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
    objectiveRanks: [],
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
      (a.objectiveRank ?? Infinity) - (b.objectiveRank ?? Infinity) ||
      b.score - a.score ||
      a.id.localeCompare(b.id),
  );
  for (const item of ordered) {
    const next = [...states];
    for (const state of states) {
      const ids = [...state.ids, item.id];
      // Compare ranks lexicographically after satisfying the same number of customer requests.
      // Suggested activities alone must not outweigh an explicitly selected visit.
      const objectiveRanks =
        item.priority === 'suggested'
          ? state.objectiveRanks
          : [...state.objectiveRanks, item.objectiveRank ?? Infinity].sort((a, b) => a - b);
      for (const day of item.dayIndexes) {
        const visits = [...state.days[day]!, item.id];
        if (!fits(day, visits)) continue;
        const days = [...state.days];
        days[day] = visits;
        const price = costOrder(ids, days);
        if (!price) continue;
        next.push({
          days,
          ids,
          objectiveRanks,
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
        compareOrder(a.objectiveRanks, b.objectiveRanks) ||
        b.preferred - a.preferred ||
        b.score - a.score ||
        b.ids.length - a.ids.length ||
        compareOrder(a.costOrder, b.costOrder),
    );
    // Preserve a bounded portfolio for large wishlists. Never represent a truncated search as proof of impossibility.
    searchLimited ||= next.length > 128;
    states = next.slice(0, 128);
  }
  const primary = states[0]!;
  // Retain the highest-ranked alternative that recovers each missed must, without repeating itineraries.
  const recovered = new Set(primary.ids);
  const alternatives = [];
  for (const state of states) {
    if (state.must < primary.must) break;
    const restored = state.ids.filter(
      (id) => !recovered.has(id) && candidates.some((c) => c.id === id && c.priority === 'must'),
    );
    if (!restored.length) continue;
    for (const id of restored) recovered.add(id);
    alternatives.push({ days: state.days, ids: state.ids });
  }
  return { days: primary.days, ids: primary.ids, searchLimited, alternatives };
}
