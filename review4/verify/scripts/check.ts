import { CES_DATASET as ds } from '../src/events/ces2027/program.js';
const h = ds.activities.filter((a) => a.facts.access.kind === 'track' && (a.facts.access as any).trackId === 'Health');
console.log(h.map((a) => [a.id, (a.facts.timing as any).date, (a.facts.timing as any).start, a.facts.venue.zone]).slice(0, 6));
const l = ds.activities.find((a) => a.facts.program?.includedAfterApproval)!;
console.log(l.id, l.facts.timing, l.facts.venue.zone);
