import assert from 'node:assert/strict';
import { it } from 'node:test';
import { coursePreview, planCesCourses, planCesRequest, cesVersion, type CesRequest } from '../src/events/ces2027/headless.js';
import { reviewRequired } from '../src/api/contracts.js';
import { visitChoices } from '../src/events/ces2027/visits.js';

const input: CesRequest = {
  requestId:'test-courses', version:cesVersion, registrationDate:'2026-12-15',
  primary:{goal:'distribute',products:['audio'],markets:['일본']},
  heldPass:'none', visitDays:[{date:'2027-01-07',availStart:'09:00',availEnd:'17:00'}],
};
const options = (change:Partial<CesRequest>={}) => planCesCourses({...input,...change});
const stops = (trip:ReturnType<typeof planCesRequest>) => coursePreview(trip)!.days.flatMap(d=>d.stops);

it('유통 의뢰를 유지하면서 세 관람안의 일정·자료·입장비를 각각 재현합니다', () => {
  const routes = options();
  assert.deepEqual(routes.map(r=>r.id).sort(),['business','industry','overview']);
  const seen = new Set<string>();
  for (const {trip} of routes) {
    const plan=coursePreview(trip)!;
    const key=JSON.stringify(stops(trip).map(s=>s.activityId).sort());
    assert.ok(!seen.has(key));
    seen.add(key);
    assert.ok(stops(trip).length >= 2);
    assert.equal(trip.primaryStatus,'unmet');
    assert.equal(trip.recommendedPlanId,null);
    assert.ok(!plan.selectable && reviewRequired(trip,plan));
    assert.equal(plan.price.confirmedUpper,350);
    assert.deepEqual(planCesRequest({...input,course:trip.course}).plans,trip.plans);
    for(const s of stops(trip)) {
      assert.equal(s.origin,'auto');
      assert.ok(s.courseReason && s.question && s.place.map && s.sources.length);
      if(s.place.booth) {
        assert.equal(s.companyIds.length,1);
        assert.ok(visitChoices(s.companyIds[0]!).some(v=>v.activityId===s.activityId));
      }
    }
  }
});
it('거래 역할 근거가 없으면 산업 관람을 제시하며 보유 패스와 예산 상한을 반영합니다', () => {
  const primary = {goal:'buy' as const,products:['quantum']};
  const held = options({primary, heldPass:'standard',budgetUsd:0,budgetPolicy:'limit'});
  assert.equal(held.some(r=>r.id==='business'),false);
  assert.ok(held.some(r=>r.id==='industry'));
  assert.ok(held.every(r=>coursePreview(r.trip)!.price.confirmedUpper===0 && !r.trip.recommendedPlanId));
  const capped = options({primary,budgetPolicy:'limit',budgetUsd:349});
  assert.ok(capped.every(r=>!r.trip.course && !r.trip.recommendedPlanId));
  assert.equal(capped[0]!.trip.discovery?.price.state,'over-limit');
});
it('미디어 전용일을 일반 관람으로 판매하지 않고 전시장 개장 전 일반 발표를 찾습니다', () => {
  const closed=options({visitDays:[{date:'2027-01-04'}]});
  assert.equal(closed[0]!.trip.plans.length,0);
  assert.ok(closed[0]!.trip.discovery?.outside);
  const programs=options({visitDays:[{date:'2027-01-05'}]}).find(o=>o.id==='overview')!;
  assert.ok(programs && stops(programs.trip).length>0);
  assert.ok(stops(programs.trip).every(s=>s.occurrenceId && !s.place.booth));
});
it('직접 지정만 요청하면 자동 코스를 섞지 않고 자동 모드의 필수·제외·거절도 지킵니다', () => {
  const [a,b,c] = stops(options().find(o=>o.id==='business')!.trip);
  const visit=visitChoices(a!.companyIds[0]!).find(v=>v.activityId===a!.activityId)!;
  const targets:CesRequest['targets']=[{kind:'booth',refId:visit.id,priority:'must'}];
  const manual=options({mode:'manual',targets});
  assert.deepEqual(manual.map(r=>r.id),['direct']);
  assert.deepEqual(stops(manual[0]!.trip).map(s=>s.activityId),[a!.activityId]);
  assert.throws(()=>planCesRequest({...input,mode:'manual',course:'industry',targets}));
  for(const {trip} of options({targets, excludedCompanies:b!.companyIds, deniedAccess:[c!.activityId]})) {
    assert.ok(stops(trip).some(s=>s.isMust && s.activityId===a!.activityId));
    assert.ok(stops(trip).every(s=>s.activityId!==c!.activityId && !s.companyIds.includes(b!.companyIds[0]!)));
  }
});
it('방문일 미정은 날짜를 제안하며 이틀 코스에서는 같은 부스를 되풀이하지 않습니다', () => {
  const flexible=options({visitDays:undefined,desiredDays:1});
  assert.ok(flexible.some(o=>o.trip.suggestedDates.length));
  assert.ok(flexible.every(o=>!o.trip.recommendedPlanId));
  const tour=options({visitDays:[{date:'2027-01-07'},{date:'2027-01-08'}]}).find(o=>o.id==='overview')!.trip;
  assert.ok(coursePreview(tour)!.days.every(day=>day.stops.length));
  assert.equal(new Set(stops(tour).map(s=>s.activityId)).size,stops(tour).length);
});
