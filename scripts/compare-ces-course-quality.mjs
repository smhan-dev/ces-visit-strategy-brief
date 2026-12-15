// Run with a panel from measure-ces-coverage.mjs and, optionally, an earlier result from this script.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cesVersion, coursePreview, planCesCourses } from '../.test-build/src/events/ces2027/headless.js';
import { CES_COMPANY_CATALOG } from '../.test-build/src/events/ces2027/companyCatalog.js';

const [, , panelFile, earlierFile] = process.argv;
assert.ok(panelFile, '측정에 사용할 가상 의뢰 파일을 지정하십시오.');
const panel = JSON.parse(readFileSync(panelFile, 'utf8'));
assert.equal(panel.size, 96);
assert.equal(panel.cases.length, 104);
const names = new Map(CES_COMPANY_CATALOG.registrations.map(company => [company.id, company.name]));
const unique = values => [...new Set(values)];
const count = (rows, predicate) => rows.filter(predicate).length;
const byFrequency = values => {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
};

const rows = panel.cases.map(input => {
  const options = planCesCourses({ ...input, version: cesVersion });
  const alternatives = options.flatMap(({ id, trip }) => {
    const plan = coursePreview(trip);
    if (!plan?.pass) return [];
    const stops = plan.days.flatMap(day => day.stops.map(stop => ({
      id: stop.activityId,
      date: day.date,
      title: stop.companyIds.map(company => names.get(company)).filter(Boolean).join(' · ') || stop.title,
      zone: stop.place.zone,
      companies: stop.companyIds,
      reason: stop.courseReason ?? stop.evidence.filter(proof => proof.goal !== 'activities')
        .map(proof => proof.source.text).join(' '),
      question: stop.question,
      basis: stop.courseBasis ?? 'direct',
      unknownTravel: stop.movement?.status === 'unknown',
    })));
    const leads = stops.filter(stop => stop.basis === 'role');
    for (const stop of leads) {
      assert.ok(trip.goals.some(goal => goal.conditional.some(match =>
        stop.companies.includes(match.company.id) && match.missing.length > 0 &&
        match.missing.every(reason => stop.reason.includes(reason)),
      )), input.requestId);
    }
    assert.equal(unique(stops.map(stop => stop.id)).length, stops.length, input.requestId);
    if (trip.primaryStatus === 'unmet') assert.equal(trip.recommendedPlanId, null, input.requestId);
    return [{
      id, primary: trip.primaryStatus, recommended: trip.recommendedPlanId, price: plan.price.confirmedUpper,
      decision: trip.recommendationState, missedMust: plan.missedMust.length, stops,
    }];
  });
  const directBuyers = (options[0]?.trip.goals ?? []).filter(goal => goal.goal === 'buy')
    .flatMap(goal => goal.direct.map(match => match.company.id));
  return { id: input.requestId, directBuyers: unique(directBuyers), alternatives };
});
const sample = rows.slice(0, panel.size);
const destinations = alternative => JSON.stringify(alternative.stops.map(stop => stop.id).sort());
const details = alternative => JSON.stringify(alternative.stops.map(stop => [stop.id, stop.reason, stop.question]).sort());
const products = unique(sample.map(row => row.id.split('/')[0]));
const industry = sample.flatMap(row => row.alternatives.filter(a => a.id === 'industry'));
const overview = sample.flatMap(row => row.alternatives.filter(a => a.id === 'overview'));
const repeatedOverview = byFrequency(overview.map(destinations))[0];
const repeatedOverviewTriple = byFrequency(overview.flatMap(alternative => {
  const ids = alternative.stops.map(stop => stop.id).sort();
  return ids.flatMap((a, i) => ids.slice(i + 1).flatMap((b, j) =>
    ids.slice(i + j + 2).map(c => JSON.stringify([a, b, c])),
  ));
}))[0];
const countZoneChanges = stops => count(stops, (stop, index) =>
  index > 0 && stops[index - 1].date === stop.date && stops[index - 1].zone !== stop.zone,
);
const perProduct = Object.fromEntries(products.map(product => {
  const matching = sample.filter(row => row.id.startsWith(product + '/'));
  const tours = matching.flatMap(row => row.alternatives.filter(a => a.id === 'industry'));
  return [product, { destinations: unique(tours.map(destinations)).length, reasons: unique(tours.map(details)).length }];
}));
const summary = {
  multiple: count(sample, row => row.alternatives.length > 1),
  empty: count(sample, row => !row.alternatives.length),
  direct: count(sample, row => row.alternatives.some(a => a.id === 'direct')),
  business: count(sample, row => row.alternatives.some(a => a.id === 'business')),
  industry: industry.length, overview: overview.length,
  mostRepeatedOverview: repeatedOverview?.[1] ?? 0,
  mostRepeatedOverviewTriple: repeatedOverviewTriple?.[1] ?? 0,
  overviewUnknownTravel: count(overview, a => a.stops.some(stop => stop.unknownTravel)),
  overviewZoneChanges: overview.reduce((sum, alternative) => sum + countZoneChanges(alternative.stops), 0),
  buyerRequests: count(sample, row => row.id.includes('/buy')),
  buyerConfirmed: count(sample, row => row.id.includes('/buy') && row.directBuyers.length),
  industryVariesByIntent: count(Object.values(perProduct), row => row.destinations > 1),
};
let comparison;
if (earlierFile) {
  const earlier = JSON.parse(readFileSync(earlierFile, 'utf8'));
  assert.deepEqual(earlier.rows.map(row => row.id), rows.map(row => row.id));
  const differences = rows.map((row, index) => {
    const prior = earlier.rows[index];
    const changed = alternative => {
      const other = prior.alternatives.find(a => a.id === alternative.id);
      return other && {
        destinations: destinations(other) !== destinations(alternative),
        reasons: details(other) !== details(alternative),
      };
    };
    const matched = row.alternatives.flatMap(alternative => {
      const change = changed(alternative);
      return change && (change.destinations || change.reasons) ? [{ course: alternative.id, ...change }] : [];
    });
    return {
      id: row.id, matched,
      added: row.alternatives.map(a => a.id).filter(id => !prior.alternatives.some(a => a.id === id)),
      removed: prior.alternatives.map(a => a.id).filter(id => !row.alternatives.some(a => a.id === id)),
      emptyRegression: prior.alternatives.length > 0 && !row.alternatives.length,
    };
  });
  comparison = { delta: Object.fromEntries(Object.entries(summary).map(([key, value]) => [key, value - earlier.summary[key]])),
    differences: differences.filter(row => row.matched.length || row.added.length || row.removed.length || row.emptyRegression) };
}
console.log(JSON.stringify({ version: cesVersion, summary, perProduct, repeatedOverview, repeatedOverviewTriple, comparison, rows }, null, 2));
