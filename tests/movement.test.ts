import {it} from 'node:test';
import assert from 'node:assert/strict';
import {EXAMPLE_HANBIT} from '../src/data/examples.js';
import type {Brief} from '../src/engine/types.js';
import {planCesVisit} from '../src/events/ces2027/plan.js';
import {routeBooths} from '../src/events/ces2027/movement.js';
const insta=routeBooths.find((b)=>b.facts.venue.booth==='20154')!;
const health='CES27-8e2bc83576d41861';
const caseR3:Brief={...EXAMPLE_HANBIT,date:'2027-01-07',availStart:'13:45',availEnd:'15:40',
  heldPass:'premium', interests:[],targets:[{kind:'booth',refId:insta.id,priority:'must'},{kind:'session',refId:health,priority:'must'}]};

it('20154번에서 15시 Health 발표까지 배차·승차장만 안내하고 도착 여부는 보류합니다',()=>{
  const plan=planCesVisit(caseR3).rec.options[0]!;
  assert.deepEqual(plan.stops.map((s)=>s.activityId),[insta.id,health]);
  const m=plan.stops[1]!.movement!;
  assert.equal(m.gap,50);
  assert.equal(m.status,'unknown');
  assert.equal(m.minutes,null);
  const details=m.steps.map((s)=>s.text).join(' ');
  for(const text of ['Central 2 Entrance','Central Plaza','Sands','4404','배차 10분']) assert.ok(details.includes(text),text);
  assert.ok(m.steps.every((s)=>s.sources.length));
});

import {assessMovement, type ResolveMovement} from '../src/engine/movement.js';
import {scheduleSet} from '../src/engine/schedule.js';
import {PLAN_CONFIG} from '../src/config.js';
import {cesMovement} from '../src/events/ces2027/movement.js';
import {CES_DATASET} from '../src/events/ces2027/program.js';
import type {Activity} from '../src/engine/types.js';

it('같은 홀과 다른 홀에서 도면 거리와 탑승 참고값은 전체 이동시간으로 쓰지 않습니다',()=>{
  const swift=routeBooths.find((b)=>b.facts.venue.booth==='3061')!;
  const uber=routeBooths.find((b)=>b.facts.venue.booth==='3067')!;
  for (const [to,expected] of [[uber,'6.1m'],[insta,'약 2분']] as const) {
    const brief:Brief={...caseR3,targets:[swift,to].map((a)=>({kind:'booth',priority:'must',refId:a.id}))};
    const plan=planCesVisit(brief).rec.options[0]!;
    const m=plan.stops[1]!.movement!;
    assert.equal(m.minutes,null);assert.equal(m.status,'unknown');
    assert.ok(m.steps.some((s)=>s.text.includes(expected)));
    assert.equal(cesMovement(to,swift,brief.date,600,690).steps.length,0);
  }
});

it('계획용 여유 부족과 실제 시간 겹침을 구별하고 빠진 발표의 유료 트랙을 다시 계산합니다',()=>{
  assert.equal(assessMovement(-5,30).status,'overlap');
  assert.equal(assessMovement(20,30).status,'insufficient');
  const p=planCesVisit({...caseR3,heldPass:'standard',availStart:'14:15',targets:[
    {kind:'booth',refId:insta.id,priority:'must'}, {kind:'session',refId:health,priority:'nice'}]});
  const o=p.rec.options[0]!;
  assert.deepEqual(o.stops.map((s)=>s.activityId),[insta.id]);
  assert.deepEqual(o.pass.trackIds,[]);
  // 기대값 변경: 필수 부스와 시간표에 함께 넣을 수 없는 Health 발표는 구매 판단에서 뺍니다(시간 판정이 구매보다 먼저).
  const all=p.requestedPasses.groups.at(-1)!;
  assert.ok(!all.pass!.trackIds.includes('Health'));
  assert.deepEqual(all.timeBlocked.map((b)=>b.item.key),[health]);
  assert.match(o.skipped.find((s)=>s.activityId===health)!.reason,/계획용 여유 부족/);
});
it('공통 일정 계산은 전 구간 근거가 있으면 그 시간으로 앞뒤 배치를 검사합니다',()=>{
  const a=CES_DATASET.activities.find((v)=>v.id===health)!;
  const fixed=(id:string,start:string,end:string):Activity=>({...a,id,facts:{...a.facts,timing:{kind:'fixed',date:caseR3.date,start,end}}});
  const aa=fixed('a','13:00','13:30'),bb=fixed('b','13:36','13:45');
  const verified:ResolveMovement=()=>({minutes:6,durationSource:{label:'전체 구간 실측',url:'https://example.org/duration'},steps:[{text:'검수용 실측',sources:[{label:'검수 자료',url:'https://example.org/walk'}]}]});
  assert.ok(scheduleSet([aa,bb],{...caseR3,availStart:'13:00'},PLAN_CONFIG,verified));
  assert.equal(assessMovement(6,30,verified(aa,bb,caseR3.date,810,816)).status,'fits');
  assert.equal(scheduleSet([aa,bb],{...caseR3,availStart:'13:00'},PLAN_CONFIG,()=>({...verified(aa,bb,caseR3.date,810,816),minutes:7})),null);
  assert.equal(assessMovement(40,30,{minutes:2,steps:verified(aa,bb,caseR3.date,810,816).steps}).status,'unknown');
});
