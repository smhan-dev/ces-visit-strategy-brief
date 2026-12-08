// 판정이 뒤집히는 최초 입력 확인(P7·P8·P17)
import { base, S, ds, planCesVisit } from './h.js';
const TR = ds.activities.filter((a) => a.facts.access.kind === 'separate-ticket').map((a) => a.id);
for (const b of [494.99, 495]) {
  const p = planCesVisit(base({ date: '2027-01-09', availStart: '08:00', availEnd: '16:00', targets: TR.map((id) => S(id)), budgetUsd: b, budgetPolicy: 'limit' }));
  console.log('P7', b, p.rec.status, JSON.stringify(p.rec.budgetIssue ?? null), p.rec.options.map((o) => o.stops.map((s) => s.activityId).join('+')).join(' / '));
}
for (const b of [348.99, 349]) {
  const p = planCesVisit(base({ heldPass: 'none', targets: [S('CES27-3f5258f49d1b02b4', 'nice')], budgetUsd: b, budgetPolicy: 'limit' }));
  console.log('P8', b, p.rec.status, p.rec.headline, JSON.stringify(p.rec.budgetIssue ?? null));
}
for (const b of [0, 1750, 1000000]) {
  const p = planCesVisit(base({ heldPass: 'standard', targets: [S('CES27-8e2bc83576d41861')], budgetUsd: b, budgetPolicy: 'limit', availStart: '09:00', availEnd: '17:00' }));
  const q = planCesVisit(base({ heldPass: 'none', targets: [S('CES27-8e2bc83576d41861')], budgetUsd: b, budgetPolicy: 'limit', availStart: '09:00', availEnd: '17:00' }));
  console.log('P17', b, 'standard-held:', p.rec.status, p.rec.budgetIssue?.kind ?? '-', '| no-pass:', q.rec.status, q.rec.options[0]?.pass.options.map((o) => o.id + ':' + o.spend.known).join(',') ?? '-');
}
