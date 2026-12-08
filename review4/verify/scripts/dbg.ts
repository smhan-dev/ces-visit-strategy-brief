import { base, S, B, show, planCesVisit, A } from './h.js';
import { quoteCesActivities } from '../src/events/ces2027/passPricing.js';
import { comparePurchases } from '../src/engine/admission.js';
import { PRICING } from '../src/data/pricing.js';
import { CES_DATASET } from '../src/events/ces2027/program.js';
const br = base({ date: '2027-01-07', availStart: '10:50', availEnd: '14:50', heldPass: 'none', budgetUsd: 0, budgetPolicy: 'limit',
  targets: [S('CES27-0607d7fc7aabb997'), S('CES27-695c7984f9635013'), S('CES27-e445c05de96f9efe', 'nice'), B('ces27-booth-0013000001Mf9qLAAR-NN-1-3067')] });
const p = planCesVisit(br);
show('dbg', { status: p.rec.status, headline: p.rec.headline, budgetIssue: p.rec.budgetIssue, conflicts: p.rec.conflicts.map((c) => c.text), excl: p.rec.exclusions.filter((e) => e.isTarget).map((e) => [e.activityId, e.codes]), req: p.requestedPasses.groups.map((g) => [g.title, g.state, g.lower]) });
const elig = ['CES27-0607d7fc7aabb997', 'CES27-695c7984f9635013', 'ces27-booth-0013000001Mf9qLAAR-NN-1-3067'].map(A);
const q = quoteCesActivities(elig, br, CES_DATASET, PRICING);
show('quote musts', comparePurchases(q.options, 0, 'limit'));
