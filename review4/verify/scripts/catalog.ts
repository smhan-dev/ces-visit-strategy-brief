import { CES_DATASET } from '../src/events/ces2027/program.js';
const date = (globalThis as any).process?.argv?.[2] ?? '2027-01-07';
const rows = CES_DATASET.activities
  .filter((a) => a.facts.timing.kind === 'fixed' && a.facts.timing.date === date)
  .map((a) => {
    const t = a.facts.timing as { start: string; end: string };
    const acc = a.facts.access;
    const k = acc.kind === 'track' ? 'T:' + acc.trackId : acc.kind === 'separate-ticket' ? 'S$' + acc.amount : acc.kind;
    return `${t.start}-${t.end}\t${a.facts.venue.zone ?? '-'}\t${k}\t${a.id}\t${a.facts.title.slice(0, 50)}\t${a.planner.topics.join(',')}\t${a.facts.program?.registrations.map((r) => r.name).join(',') ?? ''}`;
  })
  .sort();
console.log(rows.join('\n'));
