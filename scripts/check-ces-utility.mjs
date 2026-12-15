// Run after npm test. Reuse the fixed panel, then exercise the purposes it omits.
// The result measures the availability of evidence and visits, not customer satisfaction.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planCesCourses, coursePreview, cesVersion, cesChoices } from '../.test-build/src/events/ces2027/headless.js';
import { CES_COMPANY_CATALOG } from '../.test-build/src/events/ces2027/companyCatalog.js';
import { programRows } from '../.test-build/src/events/ces2027/programFacts.js';
const panel = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const quality = JSON.parse(readFileSync(process.argv[3], 'utf8'));
for (const sample of [panel, quality]) assert.deepEqual(sample.version,cesVersion);
assert.equal(panel.size,96);
const companies=new Map(CES_COMPANY_CATALOG.registrations.map(r=>[r.id,r]));
const published=new Map(programRows.map(p=>[p.id,p]));
const testable=new Set([...Object.values(cesChoices.testTargets),...cesChoices.testTargetsRequireChoice,
  ...CES_COMPANY_CATALOG.registrations.flatMap(r=>r.capabilities.filter(c=>c.goal==='validate').flatMap(c=>c.products))]);
const goals={};
const unsupportedTestProducts=[];
for (const [i, request] of panel.cases.slice(0,panel.size).entries()) {
  const {goal, products}=request.primary;
  const result=quality.rows[i];
  assert.equal(result.id,request.requestId);
  const options=result.alternatives;
  const group=goals[goal]??={cases:0, covered:0, partial:0, unmet:0, conditionalCourse:0, multiple:0};
  group.cases++;
  assert.ok(options.length);
  group[options[0].primary]++;
  group.conditionalCourse+=Number(options.some(o=>o.id==='business'));
  group.multiple+=Number(options.length>1);
  if(goal==='validate' && !testable.has(products[0])) unsupportedTestProducts.push(products[0]);
  for (const option of options) {
    if (option.primary==='unmet') assert.equal(option.recommended,null,request.requestId);
    for (const s of option.stops) {
      if (s.basis==='role' || s.basis==='product')
        assert.ok(s.companies.every(k=>companies.has(k)&&!companies.get(k).directoryOnly));
      if (s.basis==='role') {
        const market=request.primary.markets?.[0];
        const evidence=companies.get(s.companies[0]).capabilities.find(c=>
          c.goal===goal && s.reason.includes(c.evidence.text) &&
          (!market || (c.markets?.length ? c.markets.includes(market) : s.reason.includes(market))));
        assert.ok(evidence,request.requestId);
      }
    }
  }
}
const probes=[
  ['미국 오디오 유통','distribute','audio','미국'],
  ['일본 오디오 유통','distribute','audio','일본'],
  ['일본 반도체 유통','distribute','computing','일본'],
  ['미국 스마트홈 유통','distribute','smart-home','미국'],
  ['배터리 구매사 발굴','buy','battery'],
  ['배터리 시험','validate','battery',null,{standard:'IEC 62133-2'}],
  ['스마트홈 설계 협력','co-develop','smart-home'],
  ['자사 기술 공급','supply','audio'],
  ['외주 생산 고객 발굴','contract','audio'],
  ['동종 제품 비교','compare','audio'],
  ['투자자 접점','investor'],['피칭 기회','pitch'],['자금조달 동향','funding-trends'],
  ['스타트업 관람','scout'],['인공지능 전시','trends',null,null,{categories:['1|191']}],
];
const examples=probes.map(([label,goal,product,market,extra])=>{
  const base=panel.cases.find(q=>q.primary.products.includes(product??'audio'));
  const input={...base,version:cesVersion,requestId:label,primary:{goal,...(product?{products:[product]}:{}),
    ...(market?{markets:[market]}:{}),...extra}};
  const options=planCesCourses(input);
  const {id,trip}=options[0];
  const plan=coursePreview(trip);
  assert.ok(plan?.days.some(d=>d.stops.length),label);
  if (trip.primaryStatus==='unmet') assert.equal(trip.recommendedPlanId,null,label);
  const stops=plan.days.flatMap(d=>d.stops);
  if (['investor','pitch'].includes(goal)) {
    assert.equal(trip.primaryStatus,'unmet');
    assert.ok(stops.some(s=>published.get(s.occurrenceId)?.topics.includes('Investment & Venture Capital')),label);
    assert.ok(stops.filter(s=>s.occurrenceId).every(s=>published.get(s.occurrenceId)?.access==='패스 포함'));
  }
  return {label,goal,first:id,primary:trip.primaryStatus,passRecommended:trip.recommendedPlanId,
    alternatives:options.map(o=>o.id),limits:trip.nextAction,stops:stops.map(s=>({
      title:s.title,companies:s.companyIds.map(k=>companies.get(k)?.name),timeKind:s.timeKind,
      basis:s.courseBasis??'direct',reason:s.courseReason??s.evidence[0]?.source.text,
      sources:s.evidence.map(e=>({url:e.source.source,section:e.source.section})),
    }))};
});
console.log(JSON.stringify({version:cesVersion,goals,unsupportedTestProducts,examples},null,2));
