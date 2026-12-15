import {planCesCourses, coursePreview, cesVersion} from '../.test-build/src/events/ces2027/headless.js';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const cases=JSON.parse(readFileSync(process.argv[2])).cases.slice(0,96);
assert.equal(cases.length,96);
const outcomes=[];
for(const day of ['04','05','06','07','08','09']) {
 const date='2027-01-'+day;
 const summary = {date,requests:cases.length,withRoute:0,withOptions:0,wrongDay:0,booths:0,alternativeHours:0};
 for(const q of cases){
   const options=planCesCourses({...q,visitDays:[{...q.visitDays[0],date}],version:cesVersion});
   const routes=options.map(({trip})=>coursePreview(trip)).filter(p=>p?.days.some(d=>d.stops.length));
   if(routes.length) summary.withRoute++;
   if(routes.length>1) summary.withOptions++;
   if(routes.some(p=>p.days.some(d=>d.date!==date))) summary.wrongDay++;
   if(routes.some(p=>p.days.some(d=>d.stops.some(s=>s.place.booth)))) summary.booths++;
   if(!routes.length && options[0].trip.discovery?.outside) summary.alternativeHours++;
 }

 assert.equal(summary.wrongDay,0);
 if(day==='04')assert.equal(summary.withRoute,0);
 if(day<'06')assert.equal(summary.booths,0);
 outcomes.push(summary);
}
console.log(JSON.stringify(outcomes,null,2));
