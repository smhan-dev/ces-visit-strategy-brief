// Run after npm test and scripts/measure-ces-coverage.mjs. Only synthetic requests.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cesVersion, coursePreview, planCesCourses, planCesRequest } from '../.test-build/src/events/ces2027/headless.js';
import { CES_DATASET } from '../.test-build/src/events/ces2027/program.js';
import { visitChoices } from '../.test-build/src/events/ces2027/visits.js';
import { normalizeRequest } from '../.test-build/src/events/ces2027/request.js';
import { evaluateEligibility } from '../.test-build/src/engine/eligibility.js';
import { PLAN_CONFIG } from '../.test-build/src/config.js';

const panel = JSON.parse(readFileSync(process.argv[2], 'utf8'));
assert.equal(panel.size, 96);
assert.deepEqual(panel.version, cesVersion);
const activities = new Map(CES_DATASET.activities.map(a => [a.id,a]));
const rows = panel.cases.map((input, index) => {
  const request = { ...input, version: cesVersion };
  const normalized = normalizeRequest(request);
  const options = planCesCourses(request);
  const seen = new Set();
  const alternatives = [];
  for (const { id, trip } of options) {
    const plan = coursePreview(trip);
    if (!plan?.pass) continue;
    const stops = plan.days.flatMap(d => d.stops);
    const key = JSON.stringify(stops.map(s => s.activityId).sort());
    assert.ok(!seen.has(key), request.requestId);
    seen.add(key);
    if (trip.course) {
      assert.equal(plan.missedMust.length, 0);
      assert.ok(!trip.decision.limit || plan.price.state === 'confirmed');
      const replay = planCesRequest({...request, course:id});
      const stored = replay.plans.find(p => p.id === plan.id);
      assert.deepEqual(stored.days, plan.days);
      assert.deepEqual(stored.price, plan.price);
      if (trip.primaryStatus === 'unmet') {
        assert.equal(trip.recommendedPlanId, null);
        assert.equal(plan.selectable, false);
      }
    }
    for (const day of plan.days) {
      let last = -1;
      for (const s of day.stops) {
        assert.ok(last <= s.start && s.start < s.end);
        last = s.end;
        if (!s.courseBasis) continue;
        assert.ok(s.courseReason && s.question && s.sources.length && s.place.map);
        const activity = activities.get(s.activityId);
        assert.equal(activity.facts.access.kind, 'standard');
        assert.ok(evaluateEligibility(activity,normalized.brief(day),PLAN_CONFIG).eligible);
        if (activity.type === 'booth') {
          assert.equal(s.companyIds.length, 1);
          assert.ok(visitChoices(s.companyIds[0]).some(v => v.activityId === s.activityId));
          assert.ok(s.evidence.some(e => e.source.source && e.source.section));
        }
        if (s.courseBasis === 'role') {
          assert.ok(trip.goals.some(g => g.conditional.some(m => m.company.id === s.companyIds[0] && m.missing.length)));
        }
      }
    }
    alternatives.push({
      id, primary:trip.primaryStatus, recommended:trip.recommendedPlanId, price:plan.price.confirmedUpper,
      stops:stops.map(s=>({id:s.activityId, companies:s.companyIds, basis:s.courseBasis ?? 'direct', reason:s.courseReason})),
    });
  }
  if (index < panel.size) {
    assert.ok(alternatives.length, request.requestId);
    const original = panel.results[index];
    if (original.recommended) {
      assert.ok(alternatives.some(a => a.id === 'direct' && a.recommended), request.requestId);
      assert.ok(alternatives[0].recommended, request.requestId);
    }
    if (!original.plans.length) assert.ok(alternatives.some(a=>a.id !== 'direct' && a.stops.length));
  }
  return { id:request.requestId, alternatives };
});
const sample = rows.slice(0,panel.size);
const n = predicate => sample.filter(predicate).length;
const summary = {
  requests: sample.length,
  withItinerary:n(r => r.alternatives.some(a => a.stops.length)),
  multiple:n(r => r.alternatives.length >= 2),
  threeOrMore:n(r => r.alternatives.length >= 3),
  byCourse:Object.fromEntries(['direct','business','industry','overview'].map(k=>[k,n(r=>r.alternatives.some(a=>a.id===k))])),
  buyerRequests:n(r=>r.id.includes('/buy')),
  buyerConfirmed:n(r=>r.id.includes('/buy') && r.alternatives.some(a=>a.primary==='covered')),
  alternatives:sample.reduce((sum,r)=>sum+r.alternatives.length,0),
};
console.log(JSON.stringify({version:cesVersion,summary,rows},null,2));
