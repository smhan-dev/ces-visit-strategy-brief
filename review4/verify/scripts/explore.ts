import { CES_DATASET } from '../src/events/ces2027/program.js';
import { routeBooths } from '../src/events/ces2027/movement.js';
import { companyBooths, visitChoices } from '../src/events/ces2027/visits.js';
import { visitFacts, exhibitHours, shuttle } from '../src/events/ces2027/visitFacts.js';
import { surveyEdges, surveyBooths } from '../src/events/ces2027/movementFacts.js';
import { CES_COMPANY_CATALOG, scheduledBoothIds } from '../src/events/ces2027/companyCatalog.js';

const ds = CES_DATASET;
const ids = ds.activities.map((a) => a.id);
const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
console.log('activities', ids.length, 'duplicate ids', dup);
console.log('tracks', ds.tracks);
const byKind: Record<string, number> = {};
for (const a of ds.activities) byKind[a.type + '/' + a.facts.access.kind] = (byKind[a.type + '/' + a.facts.access.kind] ?? 0) + 1;
console.log(byKind);
console.log('separate tickets', ds.activities.filter((a) => a.facts.access.kind === 'separate-ticket').map((a) => [a.id, a.facts.title, a.facts.timing, (a.facts.access as any).amount, a.facts.venue.zone]));
console.log('externalFee', ds.activities.filter((a) => a.facts.program?.externalFee != null).map((a) => [a.id, a.facts.title, a.facts.program!.externalFee, a.facts.access.kind, a.facts.timing]));
console.log('includedAfterApproval', ds.activities.filter((a) => a.facts.program?.includedAfterApproval).map((a) => [a.id, a.facts.title, a.facts.access.kind, a.facts.timing, a.facts.venue.zone]));
console.log('exhibitHours', exhibitHours);
console.log('shuttle', JSON.stringify(shuttle));
console.log('surveyBooths', surveyBooths.map((b) => [b.id, b.name, b.number, b.zone]));
console.log('surveyEdges', surveyEdges.map((e) => [e.from, e.to, e.date, e.minutes, e.durationSource, e.steps.map((s) => s.mode)]));
console.log('companyBooths', companyBooths.map((b) => [b.id, b.facts.title, b.facts.venue.zone]));
console.log('scheduledBoothIds', scheduledBoothIds);
const zones = new Set(ds.activities.map((a) => a.facts.venue.zone));
console.log('zones', [...zones]);
// shared pavilions
const shared = visitFacts.flatMap((r) => r.places.filter((p) => p.shared).map((p) => [r.id, p.number, p.pavilion, p.zone]));
console.log('shared places', shared);
// visit choices with activity ids per company in catalog
let n = 0;
for (const c of CES_COMPANY_CATALOG.registrations) {
  const v = visitChoices(c.id);
  n += v.length;
}
console.log('visit choices total', n);
console.log('legacy booths', ds.activities.filter((a) => a.type === 'booth' && !routeBooths.includes(a) && !companyBooths.includes(a)).map((a) => [a.id, a.facts.companyIds, a.facts.venue.zone]));
