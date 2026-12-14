import assert from 'node:assert/strict';
import { it } from 'node:test';
import { allocateTrip, type TripCandidate } from '../src/headless/trip.js';

it('두 날짜의 모든 배치와 대조해 필수 방문 충족 수와 전체 구매 횟수를 확인합니다', () => {
  // Complete enumeration is cheap for four visits. Shared access products cost one unit per distinct product.
  const products = ['A', 'A', 'B', 'C'];
  for (let mask = 0; mask < 64; mask++) {
    const pool: TripCandidate[] = products.map((_, i) => ({
      id: String(i),
      priority: 'must',
      score: 0,
      dayIndexes: i === 3 ? [0, 1] : [[0], [1], [0, 1], []][(mask >> (i * 2)) & 3]!,
    }));
    const price = (ids: string[]) => new Set(ids.map((id) => products[Number(id)])).size;
    let bestVisits = 0,
      bestCost = 0;
    for (let pattern = 0; pattern < 3 ** pool.length; pattern++) {
      const buckets: string[][] = [[], []];
      let legal = true;
      for (const [i, c] of pool.entries()) {
        const day = Math.floor(pattern / 3 ** i) % 3;
        if (day === 2) continue;
        if (!c.dayIndexes.includes(day)) legal = false;
        buckets[day]!.push(c.id);
      }
      const ids = buckets.flat(),
        cost = price(ids);
      if (!legal || cost > 2 || buckets.some((d) => d.length > 2)) continue;
      if (ids.length > bestVisits || (ids.length === bestVisits && cost < bestCost)) {
        bestVisits = ids.length;
        bestCost = cost;
      }
    }
    const picked = allocateTrip(
      2,
      pool,
      (_day, ids) => ids.length <= 2,
      (ids) => (price(ids) <= 2 ? [price(ids)] : null),
    );
    assert.equal(picked.searchLimited, false);
    assert.equal(picked.ids.length, bestVisits);
    assert.equal(price(picked.ids), bestCost);
    assert.equal(new Set(picked.days.flat()).size, bestVisits);
  }
});
