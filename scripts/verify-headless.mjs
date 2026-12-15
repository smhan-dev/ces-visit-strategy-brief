// Run this file from a clean offline installation of the built planner package.
import assert from 'node:assert/strict';
import { createCatalogPlanner, planDailyPassTrip } from 'event-visit-planner';

const first = '2027-06-15',
  second = '2027-06-16';
const source = 'https://example.org/fixture';
const evidence = { text: 'fixture product', source, section: 'profile' };
function event(edition, currency, timezone) {
  const booth = '4401';
  const activity = (date, id, start, placeId = booth) => ({
    date,
    id,
    name: id,
    placeId,
    companyIds: ['maker'],
    timing: { kind: 'fixed', start, end: start + 25 },
    sourceId: 'catalog',
    admission: ['day'],
    approvalRequired: false,
  });
  return {
    companies: {
      edition,
      version: '1',
      vocabulary: { tester: ['tester'] },
      registrations: [
        {
          id: 'maker',
          name: 'Fixture Industries',
          directory: source,
          checked: first,
          product: evidence,
          participation: null,
          meeting: null,
          locations: [],
          capabilities: [{ goal: 'integrate', products: ['tester'], evidence, question: 'Fixture?' }],
        },
      ],
    },
    timezone,
    currency,
    dates: [first, second],
    sources: [{ id: 'catalog', url: source, section: 'program', asOf: first }],
    places: [booth, 'annex'].map((id) => ({ id, name: edition + ' ' + id, sourceId: 'catalog' })),
    legs: [],
    passes: [
      {
        id: 'day',
        name: 'daily',
        sales: [{ from: first, through: second, amount: 25, sourceId: 'catalog' }],
      },
    ],
    activities: [
      activity(first, 'A', 540),
      activity(first, 'B', 600),
      activity(first, 'C', 660),
      { ...activity(first, 'meeting', 720), approvalRequired: true },
      activity(second, 'D', 540),
      activity(second, 'E', 600, 'annex'),
    ],
  };
}
const window = { start: 480, end: 780 };
const request = {
  editionId: 'seoul',
  version: '1',
  company: { product: 'tester', goal: 'integrate', description: '' },
  requireCompanyVisit: true,
  registrationDate: first,
  date: first,
  window,
  heldPassIds: ['day'],
  targets: [],
  budget: null,
};
const seoul = createCatalogPlanner(event('seoul', 'KRW', 'Asia/Seoul'));
const before = seoul.plan(request);
assert.equal(before.recommendedPlanId, 'held');
assert.equal(before.plans[0].price.confirmedUpper, 0);
assert.deepEqual(
  before.plans[0].schedule.stops.map((s) => s.id),
  ['A', 'B', 'C'],
);
assert.equal(before.plans[0].omitted[0].reason, 'approval-required');
assert.equal(seoul.plan({ ...request, approvedActivityIds: ['meeting'] }).plans[0].schedule.stops.length, 4);
assert.equal(seoul.plan({ ...request, deniedActivityIds: ['meeting'] }).plans[0].omitted[0].reason, 'denied');
assert.equal(
  seoul.plan({
    ...request,
    company: { ...request.company, goal: 'buy' },
    targets: [{ id: 'A', priority: 'nice' }],
  }).recommendedPlanId,
  null,
);
const london = event('london', 'GBP', 'Europe/London');
const days = [first, second].map((date) => ({ date, window, heldPassIds: [] }));
const trip = {
  ...request,
  editionId: 'london',
  days,
  targets: ['A', 'D'].map((id) => ({ id, priority: 'must' })),
};
const result = planDailyPassTrip(london, trip);
assert.equal(result.confirmedTotal, 50);
assert.equal(result.timezone, london.timezone);
assert.equal(result.currency, 'GBP');
assert.equal(result.days[1].plan.schedule.stops.length, 1);
assert.equal(result.days[1].plan.omitted[0].reason, 'movement-unverified');
assert.throws(() => planDailyPassTrip(london, { ...trip, editionId: 'seoul' }));
assert.ok(!JSON.stringify(result).match(/ces-2027|USD|KRW|Premium|Las Vegas|seoul/i));

// Enumerate subsets and purchases independently. A through D are in the same
// room. E needs a verified directed link from D if both visits are selected.
let checked = 0;
for (const connected of [true, false])
  for (const ownership of [0, 1, 2, 3])
    for (const cap of [0, 25, 50])
      for (let required = 0; required < 32; required++) {
        const ids = ['A', 'B', 'C', 'D', 'E'];
        const count = (n) => n.toString(2).replaceAll('0', '').length;
        let optimal;
        for (let visits = 0; visits < 32; visits++) {
          if (!connected && (visits & 24) === 24) continue;
          for (let purchase = 0; purchase < 4; purchase++) {
            const entitled = purchase | ownership;
            if ((visits & 7 && !(entitled & 1)) || (visits & 24 && !(entitled & 2))) continue;
            const cost = count(purchase) * 25;
            if (cost > cap) continue;
            const missing = count(required & ~visits);
            if (!optimal || missing < optimal.missing || (missing === optimal.missing && cost < optimal.cost))
              optimal = { missing, cost };
          }
        }
        const legs = connected
          ? [{ from: '4401', to: 'annex', date: second, minutes: 20, source: 'catalog' }]
          : [];
        const actual = planDailyPassTrip(
          { ...london, legs },
          {
            ...trip,
            requireCompanyVisit: false,
            targets: ids.filter((_, i) => required & (1 << i)).map((id) => ({ id, priority: 'must' })),
            days: days.map((d, i) => ({ ...d, heldPassIds: ownership & (1 << i) ? ['day'] : [] })),
            budget: { currency: 'GBP', amount: cap },
          },
        );
        assert.deepEqual({ missing: actual.missedMust.length, cost: actual.confirmedTotal }, optimal);
        assert.ok(!actual.searchLimited);
        if (optimal.missing) assert.equal(actual.recommendedPlanId, null);
        checked++;
      }
console.log('E27, E28 and ' + checked + ' exhaustive comparisons passed');
