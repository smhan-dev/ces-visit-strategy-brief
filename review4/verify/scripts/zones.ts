import { CES_DATASET as ds } from '../src/events/ces2027/program.js';
const by = new Map<string, Set<string>>();
for (const a of ds.activities) { const z = a.facts.venue.zone ?? '-'; if (!/Venetian|Mandalay/.test(z)) continue; const k = z; if (!by.has(k)) by.set(k, new Set()); by.get(k)!.add((a.facts.program?.publishedVenue ?? a.facts.venue.building ?? '').split(',').slice(0, 3).join(',') + ' [' + a.type + ']'); }
for (const [z, s] of by) console.log(z, '=>', [...s].slice(0, 12).join(' | '));
