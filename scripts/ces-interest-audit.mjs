// Run after npm run build. Pass another checkout's dist/ to compare releases.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = pathToFileURL(resolve(process.argv[2] ?? 'dist', 'assets/js/events/ces2027') + '/');
const { planCesCourses, coursePreview, cesVersion, cesChoices } = await import(new URL('headless.js', root));
const { programRows } = await import(new URL('programFacts.js', root));
const { CES_COMPANY_CATALOG } = await import(new URL('companyCatalog.js', root));
const programs = new Map(programRows.map(row => [row.id, row]));
const companies = new Map(CES_COMPANY_CATALOG.registrations.map(company => [company.id, company]));
const profiles = [
  { sector: 'S04', item: 'P028', roles: ['R03'] },
  { sector: 'S08', item: 'P133', roles: ['R01'] },
];
const totals = {
  requests: 0, empty: 0, unmet: 0, programs: 0, unrelatedPrograms: 0,
  booths: 0, unrelatedBooths: 0, repeatExhibitors: 0,
};
const examples = [];
for (const business of profiles) {
  for (const [category, field] of Object.entries(cesChoices.exhibitorCategories)) {
    const [{ trip }] = planCesCourses({
      requestId: 'field-audit-' + business.item + '-' + category,
      version: cesVersion, registrationDate: '2026-12-22', heldPass: 'none',
      visitDays: [{ date: '2027-01-07' }],
      primary: { goal: 'trends', business, categories: [category] },
    });
    totals.requests++;
    const stops = coursePreview(trip)?.days.flatMap(day => day.stops) ?? [];
    if (!stops.length) totals.empty++;
    if (trip.primaryStatus !== 'covered') totals.unmet++;
    const seen = new Set();
    for (const stop of stops) {
      if (stop.occurrenceId) {
        totals.programs++;
        if (!programs.get(stop.occurrenceId)?.topics.includes(field.official)) {
          totals.unrelatedPrograms++;
          if (examples.length < 3) examples.push([business.item, field.label, stop.title]);
        }
        continue;
      }
      totals.booths++;
      if (!stop.companyIds.some(id => companies.get(id)?.categories?.includes(category))) totals.unrelatedBooths++;
      if (stop.companyIds.some(id => seen.has(id))) totals.repeatExhibitors++;
      for (const id of stop.companyIds) seen.add(id);
    }
  }
}
console.log(JSON.stringify({ rules: cesVersion.rules, snapshot: cesVersion.snapshot, totals, examples }, null, 2));
if (totals.empty || totals.unmet || totals.unrelatedPrograms || totals.unrelatedBooths ||
    totals.repeatExhibitors || !totals.programs || !totals.booths) process.exitCode = 1;
