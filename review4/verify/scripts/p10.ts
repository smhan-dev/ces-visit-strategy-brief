import { ds, base, S, planCesVisit } from './h.js';
const day = ds.activities.filter((a) => a.facts.timing.kind === 'fixed' && a.facts.timing.date === '2027-01-07' && a.facts.venue.zone && (a.facts.access.kind === 'standard' || a.facts.access.kind === 'track'));
const clash = day.filter((a) => (a.facts.timing as any).start <= '11:10' && (a.facts.timing as any).end > '11:10').map((a) => a.id).slice(0, 12);
console.log(JSON.stringify(clash));
const late = 'CES27-fee0e5caee7e18c7';
for (const ids of [[...clash, late], [...clash.slice(0, 11), late], [late, ...clash]]) {
  const p = planCesVisit(base({ targets: ids.map((id) => S(id, 'nice')), availStart: '09:00', availEnd: '18:00' }));
  const o = p.rec.options[0]!;
  console.log(ids.length, o.stops.map((s) => s.activityId).join(','), '|', o.skipped.find((s) => s.activityId === late)?.reason ?? '-');
}
