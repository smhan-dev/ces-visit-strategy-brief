// After npm test. Compare the first displayed itinerary, not the union of alternatives.
import assert from 'node:assert/strict';
import {cesChoices, cesVersion, coursePreview, planCesCourses} from '../.test-build/src/events/ces2027/headless.js';
import {CES_COMPANY_CATALOG} from '../.test-build/src/events/ces2027/companyCatalog.js';
import {exhibitHours} from '../.test-build/src/events/ces2027/visitFacts.js';

const exhibitors = new Map(CES_COMPANY_CATALOG.registrations.map(c => [c.id, c]));
const rows = [];
for (const {date} of exhibitHours) {
  for (const field of ['general', ...Object.keys(cesChoices.exhibitorCategories)]) {
    const primary = field === 'general' ? {goal:'trends', topics:['general']} : {goal:'trends', categories:[field]};
    const {id, trip} = planCesCourses({
      requestId: date + '/' + field, version: cesVersion, registrationDate: '2026-12-23',
      heldPass: 'none', visitDays: [{date}], primary,
    })[0];
    const plan = coursePreview(trip);
    const day = plan?.days[0];
    const stops = day?.stops ?? [];
    const booths = stops.filter(s => s.place.booth);
    for (const [i, stop] of stops.entries()) {
      assert.equal(day.date, date);
      assert.ok(stop.end > stop.start);
      if (i) assert.ok(stop.start >= stops[i-1].end + stop.movement.required);
      if (day.lunch) assert.ok(stop.end <= day.lunch.start || stop.start >= day.lunch.end);
    }
    rows.push({
      date, field, id, covered: trip.primaryStatus === 'covered', price: plan?.price.confirmedUpper,
      visits: stops.length, before13: stops.length > 0 && stops.at(-1).end < 780,
      both: stops.some(s=>s.start < 720) && stops.some(s=>s.start >= 780),
      booths: booths.length,
      directoryOnly: booths.filter(s => s.companyIds.length && s.companyIds.every(k=>exhibitors.get(k)?.directoryOnly)).length,
      timetable: stops.map(s=>[s.start, s.end, s.activityId]),
    });
  }
}
const count = key => rows.reduce((sum,r) => sum + Number(r[key]), 0);
const summary = Object.fromEntries(['visits','covered','both','before13','booths','directoryOnly'].map(k=>[k,count(k)]));
console.log(JSON.stringify({version:cesVersion, cases:rows.length, empty:rows.filter(r=>!r.visits).length, summary, rows},null,2));
