// Run after tsc -p tsconfig.test.json (or npm test). Redirect stdout to a local JSON file.
// Optional argument: an earlier JSON result from this same panel. No network or customer records.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { cesVersion, cesChoices, planCesRequest } from '../.test-build/src/events/ces2027/headless.js';
import { programRows } from '../.test-build/src/events/ces2027/programFacts.js';
import { visitChoices } from '../.test-build/src/events/ces2027/visits.js';

// The calculation version is assigned at integration. Distinguish same-version local revisions too.
const fingerprint = createHash('sha256');
for (const name of ['dayPlan', 'firstPlan', 'intent', 'trip', 'discovery']) {
  fingerprint.update(readFileSync(new URL('../.test-build/src/events/ces2027/' + name + '.js', import.meta.url)));
}
const calculation = fingerprint.digest('hex');

// Synthetic Korean suppliers. Markets refer to the counterparty's territory, never its HQ.
// Freeze the panel across editions of the ledger. Keep constraint probes outside the panel totals.
const profiles = [
  ['audio', 'S02', 'P023', 'R01'],
  ['vehicle-sensor', 'S04', 'P028', 'R03'],
  ['computing', 'S01', 'P005', 'R03'],
  ['connectivity', 'S02', 'P025', 'R03'],
  ['smart-home', 'S07', 'P117', 'R01'],
  ['wearable', 'S06', 'P096', 'R01'],
  ['food-analysis', 'S08', 'P133', 'R01'],
  ['battery', 'S05', 'P078', 'R03'],
  ['physical-ai', 'S03', 'P041', 'R01'],
  ['health', 'S06', 'P094', 'R01'],
  ['automotive-testing', 'S04', 'P073', 'R12'],
  ['quantum', 'S01', 'P004', 'R01'],
];
const cases = [];
function add(product, goal, market, constraints = {}, changes = {}, control = '') {
  const [, sector, item, role] = profiles.find(([key]) => key === product);
  const requestId = [product, goal, market, control].filter(Boolean).join('/');
  cases.push({
    requestId, registrationDate: '2026-12-15', heldPass: 'none',
    visitDays: [{ date: '2027-01-07', availStart: '09:00', availEnd: '17:00' }],
    business: { sector, item, roles: [role] },
    primary: { goal, products: [product], ...(market && { markets: [market] }), ...constraints },
    ...changes,
  });
}
for (const [product] of profiles) {
  assert.ok(Object.hasOwn(cesChoices.targets, product), product);
  for (const goal of ['distribute', 'buy', 'integrate', 'explore', 'validate', 'license']) {
    add(product, goal);
    if (goal === 'distribute' || goal === 'buy') add(product, goal, '미국');
  }
}
const size = cases.length;
add('audio', 'distribute', '싱가포르');
add('audio', 'distribute', null, { markets: ['싱가포르', '미국'] }, {}, 'two-markets');
add('computing', 'distribute', '일본');
add('battery', 'validate', null, { standard: 'IEC 62133-2' }, {}, 'standard');
add('battery', 'validate', null, { standard: '미확인 시험 규격' }, {}, 'unknown');
add('vehicle-sensor', 'validate', null, {}, { budgetPolicy: 'limit', budgetUsd: 349 }, 'limit');
add('vehicle-sensor', 'validate', null, {}, { heldPass: 'standard' }, 'held');
add('vehicle-sensor', 'validate', null, {}, {
  visitDays: [{ date: '2027-01-06' }],
  targets: [{ kind: 'session', refId: 'CES27-74f11a6f24778434', priority: 'must' }],
}, 'paid');

function measure(q) {
  const t = planCesRequest({ ...q, version: cesVersion });
  const unique = xs => [...new Set(xs)].sort();
  const candidates = kind => unique(t.goals.flatMap(g => g[kind].map(m => m.company.id)));
  const preview = t.plans.find(p => p.id === t.decision.previewPlanId);
  const recommended = t.plans.find(p => p.id === t.recommendedPlanId);
  const scheduled = p => p?.days.flatMap(d => d.stops) ?? [];
  const booths = p => unique(scheduled(p).filter(s => s.place.booth).map(s => s.activityId));
  for (const g of t.goals) {
    for (const { capability: c, missing } of g.direct) {
      assert.ok(!missing.length && !c.supportingRole && c.goal === g.goal && c.products.includes(g.target)
        && (!g.market || c.markets?.includes(g.market)) && (!g.standard || c.standards?.includes(g.standard))
        && c.evidence.text && c.evidence.section && c.evidence.source, q.requestId);
    }
    for (const m of g.conditional) assert.ok(m.missing.length, q.requestId);
  }
  for (const p of t.plans) {
    for (const s of scheduled(p)) {
      if (s.origin !== 'auto') continue;
      assert.ok(s.evidence.length, q.requestId);
      for (const e of s.evidence) {
        const g = t.goals.find(g => g.goal === e.goal && g.market === e.market && g.target === e.target);
        const match = g?.direct.find(m => m.company.id === e.companyId);
        assert.ok(match && g.activityIds.includes(s.activityId) && s.companyIds.includes(e.companyId), q.requestId);
        if (s.occurrenceId) {
          const row = programRows.find(r => r.id === s.occurrenceId);
          assert.ok(row?.registrations.some(r => r.id === e.companyId), q.requestId);
          const ids = match.capability.occurrenceIds;
          assert.ok(ids ? ids.includes(s.occurrenceId) : e.goal === 'explore' && row.topics.length, q.requestId);
        } else {
          assert.ok(visitChoices(e.companyId).some(v => v.activityId === s.activityId), q.requestId);
        }
      }
    }
  }
  if (t.recommendedPlanId) {
    assert.ok(recommended?.selectable && recommended.price.confirmedUpper !== null
      && recommended.objectives.some(o => o.rank === 1 && o.activityIds.length), q.requestId);
  }
  if (t.discovery) {
    const { picks } = t.discovery;
    assert.ok(picks.length > 0 && picks.length <= 3);
    assert.equal(new Set(picks.map(c => c.activityId)).size, picks.length);
    for (const c of picks) {
      assert.ok(c.product.section && c.product.source && c.map && c.slots.length);
      assert.ok(visitChoices(c.companyId).some(v => v.id === c.visitId && v.activityId === c.activityId));
    }
  }
  return {
    discovery: t.discovery?.picks.map(p => ({
      companyId: p.companyId, activityId: p.activityId, basis: p.tier, field: p.field,
    })) ?? [],
    id: q.requestId, direct: candidates('direct'), conditional: candidates('conditional'),
    publicBooths: unique(t.companyVisits.flatMap(v => v.activityId ? [v.activityId] : [])),
    previewBooths: booths(preview), recommendedBooths: booths(recommended),
    primary: t.primaryStatus, decision: t.recommendationState, recommended: t.recommendedPlanId,
    preview: t.decision.previewPlanId, next: t.nextAction,
    plans: t.plans.map(p => ({
      id: p.id, state: p.price.state, usd: p.price.confirmedUpper, selectable: p.selectable,
      visits: scheduled(p).map(s => s.activityId), review: p.review,
    })),
  };
}
function count(rows) {
  const n = predicate => rows.filter(predicate).length;
  return {
    cases: rows.length, priority: n(r => r.direct.length), conditional: n(r => r.conditional.length),
    conditionalOnly: n(r => !r.direct.length && r.conditional.length),
    noEvidence: n(r => !r.direct.length && !r.conditional.length),
    priorityWithoutBooth: n(r => r.direct.length && !r.publicBooths.length),
    previewBooth: n(r => r.previewBooths.length), recommendedBooth: n(r => r.recommendedBooths.length),
    covered: n(r => r.primary === 'covered'), partial: n(r => r.primary === 'partial'),
    unmet: n(r => r.primary === 'unmet'), noRecommendation: n(r => !r.recommended),
    discovery: n(r => r.discovery?.length),
    productDiscovery: n(r => r.discovery?.some(p => p.basis === 0)),
    emptyWithDiscovery: n(r => !r.plans.length && r.discovery?.length),
    noVisitOrDiscovery: n(r => !r.previewBooths.length && !r.discovery?.length),
    noPlan: n(r => !r.plans.length), reviewOnly: n(r => r.plans.length && !r.plans.some(p => p.selectable)),
    priceHold: n(r => r.decision === 'check-price'),
    unknownOption: n(r => r.plans.some(p => p.state === 'unconfirmed')),
  };
}
const results = cases.map(measure);
const panel = results.slice(0, size);
const byGoal = Object.fromEntries([...new Set(panel.map(r => r.id.split('/')[1]))].map(goal =>
  [goal, count(panel.filter(r => r.id.split('/')[1] === goal))]));
const summary = count(panel);
// Recalculate the same conditions after explicit selection. Do not count browsing as success.
const selections = [];
for (const [i, row] of panel.entries()) {
  if (row.plans.length || !row.discovery.length) continue;
  const q = cases[i];
  for (const subset of [row.discovery.slice(0, 1), row.discovery]) {
    const targets = subset.map(c => ({
      kind: 'booth', priority: 'nice',
      refId: visitChoices(c.companyId).find(v => v.activityId === c.activityId).id,
    }));
    const t = planCesRequest({ ...q, version: cesVersion, targets: [...(q.targets ?? []), ...targets] });
    const p = t.plans.find(p => p.id === t.decision.previewPlanId);
    const stops = p?.days.flatMap(day => day.stops) ?? [];
    assert.equal(t.recommendedPlanId, null, row.id);
    assert.equal(t.primaryStatus, 'unmet', row.id);
    assert.ok(!p?.selectable, row.id);
    assert.ok(stops.every(s => subset.some(c => c.activityId === s.activityId && s.companyIds.includes(c.companyId))), row.id);
    selections.push({id: row.id, chosen: subset.length, placed: stops.length});
  }
}
let comparison;
if (process.argv[2]) {
  const before = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  assert.deepEqual(before.cases, cases, '고객 조건이 다릅니다.');
  assert.equal(before.size, size);
  assert.deepEqual(before.results.map(r => r.id), results.map(r => r.id));
  comparison = {
    version: before.version, calculation: before.calculation,
    delta: Object.fromEntries(Object.entries(summary).map(([k, v]) => [k, before.summary[k] == null ? null : v - before.summary[k]])),
    changed: results.flatMap((r, i) => {
      const fields = Object.keys(r).filter(k => JSON.stringify(r[k]) !== JSON.stringify(before.results[i][k]));
      return fields.length ? [{ id: r.id, fields }] : [];
    }),
  };
}
console.log(JSON.stringify({ version: cesVersion, calculation, size, summary, byGoal, controls: count(results.slice(size)),
  comparison, cases, results, selections }, null, 2));
