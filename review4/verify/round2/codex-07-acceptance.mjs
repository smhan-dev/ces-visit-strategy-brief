// Codex 07-round1-acceptance.mjs (붙여넣은 원문 그대로). Run after npm test. First argument is the path to the checkout.
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const moduleAt=name=>import(pathToFileURL(join(resolve(process.argv[2]),'.test-build/src',name+'.js')));
const {planCesVisit}=await moduleAt('events/ces2027/plan');
const {CES_DATASET:ds}=await moduleAt('events/ces2027/program');
const {EXAMPLE_HANBIT}=await moduleAt('data/examples');
const {briefToDraft,validateAll}=await moduleAt('engine/validate');
const {buildMapModel}=await moduleAt('engine/mapModel');
const base={...EXAMPLE_HANBIT,productCategory:'other',productName:'현장 조사',counterpart:'product-provider',
  date:'2027-01-07',registrationDate:'2026-12-08',availStart:'08:00',availEnd:'18:00',
  heldPass:'standard',budgetUsd:null,interests:[],interestCompanies:[],targets:[]};
const target=(refId,priority='must',kind='session')=>({refId,priority,kind});
const run=over=>{const v=validateAll(briefToDraft({...base,...over}));assert.ok(v.brief,JSON.stringify(v.errors));return planCesVisit(v.brief)};
const describe=p=>({rec:p.rec.options.map(o=>({stops:o.stops.map(s=>s.activityId),cost:o.pass.options.map(x=>[x.id,x.spend.known,x.spend.unknown.length])})),plans:p.passPlans.plans.map(x=>({id:x.id,label:x.label,stops:x.activityIds,map:x.option?buildMapModel(x.option,p.dataset).pins.map(v=>v.activityId):[],mustTotal:x.mustTotal,missed:x.mustMissed,skip:x.skipped.map(s=>s.activityId),price:x.price,same:x.sameStopsAs})),quote:p.requestedPasses.groups.map(g=>({scope:g.title,state:g.state,lower:g.lower,tracks:g.pass?.trackIds,blocked:g.timeBlocked.map(s=>s.item.key)}))});
const h='CES27-8e2bc83576d41861', booth=ds.activities.find(a=>a.type==='booth'&&a.facts.venue.booth==='20154').id;
const train=ds.activities.find(a=>a.facts.access.kind==='separate-ticket');
const five=['CES27-d398c1baf5343b2b','session-vehicle-data-value','CES27-220d0c2ce4b4c964','CES27-b403b96b75eca8f5','session-simulating-road'];
const results={};
results.cap=describe(run({ownedTracks:['vehicle-tech'],targets:[...five.map(id=>target(id)),target(h,'nice')]}));
results.capFour=describe(run({ownedTracks:['vehicle-tech'],targets:[...five.slice(1).map(id=>target(id)),target(h,'nice')]}));
results.capFiveOnly=describe(run({ownedTracks:['vehicle-tech'],targets:five.map(id=>target(id))}));
results.emptyRequired=describe(run({targets:[target(h)]}));
results.budget=describe(run({date:train.facts.timing.date,budgetUsd:300,budgetPolicy:'limit',availEnd:'16:00',targets:[target(booth,'must','booth'),target(train.id,'nice')]}));
results.deadUpgrade=describe(run({availStart:'14:15',availEnd:'15:40',targets:[target(booth,'must','booth'),target(h,'nice')]}));
results.goodUpgrade=describe(run({availStart:'13:45',availEnd:'15:40',budgetUsd:300,budgetPolicy:'limit',targets:[target(booth,'must','booth'),target(h,'nice')]}));
results.afterHours=describe(run({date:'2027-01-08',targets:[target('CES27-2365a195cf12e640')],confirmedAccess:['CES27-2365a195cf12e640']}));
results.food=['integration-partner','distributor'].map(counterpart=>{const p=run({productCategory:'food-analysis',productName:'식품 검사기',counterpart,salesMarket:'미국'});return [counterpart,p.companyMatches.priority.map(x=>x.company.name),p.companyMatches.conditional.map(x=>x.company.name)]});
results.ownedThreshold=describe(run({ownedTracks:['vehicle-tech','connect2car'],budgetUsd:0,budgetPolicy:'limit',targets:[target(h)]}));
const topicOnly={heldPass:'none',interests:['mobility-business'],availStart:'11:00',availEnd:'11:40'};
results.inferredTrack=describe(run(topicOnly));
results.selectedTrack=describe(run({...topicOnly,targets:[target('session-vehicle-data-value','nice')]}));
const eligible=ds.activities.filter(a=>a.facts.venue.disclosed&&a.facts.timing.date===base.date);
const pairs={tested:0,disagreements:[]};
for(const included of eligible.filter(a=>a.facts.access.kind==='standard')){
  for(const paid of eligible.filter(a=>a.facts.access.kind==='track'&&a.facts.timing.start===included.facts.timing.start&&a.facts.timing.end===included.facts.timing.end)){
    const p=run({availStart:paid.facts.timing.start,availEnd:paid.facts.timing.end,targets:[target(included.id,'nice'),target(paid.id,'nice')]});
    const g=p.requestedPasses.groups[0];pairs.tested++;
    if(p.rec.options[0]?.stops[0]?.activityId===included.id&&g.pass?.trackIds.length) pairs.disagreements.push({kept:included.id,priced:paid.id,track:g.pass.trackIds});
  }
}
results.simultaneous=pairs;
console.log(JSON.stringify(results,null,2));
