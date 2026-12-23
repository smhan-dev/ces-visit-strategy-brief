import assert from 'node:assert/strict';
import { it } from 'node:test';
import { PLAN_CONFIG } from '../src/config.js';
import { evaluateEligibility } from '../src/engine/eligibility.js';
import { courseCandidates, type CourseKind } from '../src/events/ces2027/courseCandidates.js';
import { coursePreview, planCesCourses } from '../src/events/ces2027/courses.js';
import { CES_COMPANY_CATALOG } from '../src/events/ces2027/companyCatalog.js';
import { CES_DATASET } from '../src/events/ces2027/program.js';
import { programRows } from '../src/events/ces2027/programFacts.js';
import { normalizeRequest, type CesRequest } from '../src/events/ces2027/request.js';
import { visitChoices } from '../src/events/ces2027/visits.js';

const day = { date: '2027-01-07', availStart: '09:00', availEnd: '17:00' } as const;
const base: CesRequest = {
  requestId: 'course-test',
  registrationDate: '2026-12-14',
  heldPass: 'none',
  visitDays: [day],
  primary: { goal: 'activities' },
};
const get = (kind: CourseKind, input: Partial<CesRequest> = {}) => {
  const request = { ...base, ...input };
  return courseCandidates(request, normalizeRequest(request), kind);
};
const activities = new Map(CES_DATASET.activities.map(a => [a.id, a]));

it('사업 코스는 역할 확인 대상과 같은 홀의 제품 비교 방문을 구분합니다', () => {
  const request: CesRequest = { ...base, primary: { goal: 'distribute', products: ['audio'], markets: ['일본'] } };
  const normalized = normalizeRequest(request);
  const expected = normalized.goals.flatMap(goal => goal.conditional);
  const course = courseCandidates(request, normalized, 'business');
  assert.ok(course.length > 0);
  const leads = course.filter(s => s.basis === 'role');
  assert.ok(leads.length);
  for (const stop of course) {
    if (stop.basis !== 'role') {
      assert.match(stop.reason, /제품 비교용 방문/);
      assert.ok(leads.some(c => activities.get(c.activityId)!.facts.venue.zone === activities.get(stop.activityId)!.facts.venue.zone));
      continue;
    }
    assert.equal(stop.basis, 'role');
    assert.ok(expected.some(match =>
      match.company.id === stop.companyId && match.capability.goal === 'distribute' &&
      (!match.capability.markets?.length || match.capability.markets.includes('일본')) &&
      match.missing.every(reason => stop.reason.includes(reason)),
    ));
    assert.match(stop.reason, /일본 시장/);
  }
  const elsewhere = expected.filter(match => match.capability.markets?.length &&
    !match.capability.markets.includes('일본'));
  assert.ok(elsewhere.length);
  assert.ok(leads.every(stop => !elsewhere.some(match => match.company.id === stop.companyId)));
  const absent = get('business', { primary: { goal: 'buy', products: ['quantum'] } });
  assert.deepEqual(absent, []);
});

it('산업 코스는 관심 제품 후보를 우선하며 직접 담은 활동·제외 기업·입장 거절을 지킵니다', () => {
  const primary = { goal: 'explore', products: ['audio'] } as const;
  const input: Partial<CesRequest> = { primary: { ...primary, products: [...primary.products] }, preference: 'booth' };
  const first = get('industry', input);
  assert.ok(first.length >= 3 && first[0]!.basis === 'product');
  const [picked, excluded, denied] = first;
  assert.ok(picked?.visitId && excluded?.companyId && denied);
  const updated = get('industry', {
    ...input,
    targets: [{ kind: 'booth', refId: picked.visitId, priority: 'nice' }],
    excludedCompanies: [excluded.companyId],
    deniedAccess: [denied.activityId],
  });
  assert.ok(updated.length > 0);
  assert.ok(updated.every(stop => stop.activityId !== picked.activityId &&
    stop.companyId !== picked.companyId && stop.companyId !== excluded.companyId &&
    stop.activityId !== denied.activityId));
  assert.deepEqual(get('industry', { ...input, mode: 'manual' }), []);
});

it('같은 오디오 제품도 미국 유통 조사와 기술 통합 조사에는 각각 해당 역할의 근거를 먼저 적용합니다', () => {
  const goals = [
    { goal: 'distribute', products: ['audio'], markets: ['미국'] },
    { goal: 'integrate', products: ['audio'] },
  ] satisfies CesRequest['primary'][];
  const courses = goals.map(primary => {
    const request = { ...base, primary };
    const normalized = normalizeRequest(request);
    const first = courseCandidates(request, normalized, 'industry')[0]!;
    assert.ok(first.companyId && normalized.goals[0]!.direct.some(match => match.company.id === first.companyId));
    return first;
  });
  assert.notEqual(courses[0]!.companyId, courses[1]!.companyId);
  assert.match(courses[0]!.question, /판매 지역/);
  assert.match(courses[1]!.question, /인터페이스/);
});

it('종합 코스는 선택 시간 내 일반 패스 동향 발표를 포함하며 필수 회차와 겹치는 후보를 비웁니다', () => {
  const input: Partial<CesRequest> = {
    preference: 'session',
    visitDays: [{ date: '2027-01-08', availStart: '10:30', availEnd: '11:00' }],
  };
  const course = get('overview', input);
  assert.deepEqual(course.map(stop => stop.activityId), ['CES27-5380700ea377d9ec']);
  const first = course[0]!;
  assert.equal(first.basis, 'session');
  assert.match(first.reason, /좌석은 선착순/);
  assert.ok(programRows.some(row => row.id === first.activityId && row.generalTrends));
  assert.deepEqual(get('overview', {
    ...input, targets: [{ kind: 'session', refId: first.activityId, priority: 'must' }],
  }), []);
});

it('산업 코스는 해당 분야의 무료 발표를 고르며 동시 유료 회차를 자동으로 추가하지 않습니다', () => {
  const course = get('industry', {
    preference: 'session',
    primary: { goal: 'trends', topics: ['Robotics', 'Food Tech'] },
    visitDays: [{ ...day, availStart: '11:00', availEnd: '11:40' }],
  });
  assert.deepEqual(course.map(stop => stop.activityId), ['CES27-3f5258f49d1b02b4']);
  assert.equal(course[0]!.basis, 'session');
  assert.match(course[0]!.reason, /로보틱스/);
});

it('전시 개장 전 종합은 같은 장소의 서로 다른 주제를 담아 산업 발표와 별도 코스를 만듭니다', () => {
  const request: CesRequest = {
    ...base,
    primary: { goal: 'distribute', products: ['computing'] },
    business: { sector: 'S01', item: 'P005', roles: ['R03'] },
    visitDays: [{ ...day, date: '2027-01-05' }],
  };
  const courses = planCesCourses(request);
  const stops = (kind: CourseKind) => {
    const trip = courses.find(course => course.id === kind)?.trip;
    assert.ok(trip);
    return coursePreview(trip)!.days.flatMap(day => day.stops);
  };
  const industry = stops('industry');
  const overview = stops('overview');
  assert.equal(industry.length, 4);
  assert.equal(overview.length, 4);
  assert.ok(overview.some(stop => !industry.some(other => stop.activityId === other.activityId)));
  const rows = overview.map(stop => programRows.find(row => row.id === stop.occurrenceId)!);
  assert.ok(rows.every(row => row.access === '패스 포함' && row.standardExtra === 0 &&
    row.conditions.every(condition => condition === '좌석 선착순')));
  assert.equal(new Set(rows.map(row => row.location)).size, 1);
  const topics = new Set(rows.flatMap(row => row.topics));
  assert.ok(topics.has('Space Tech') && topics.has('Robotics') && topics.has('Vehicle Tech & Advanced Mobility'));
});

it('종합 코스가 날짜와 선호 일정 밀도를 지키며 공동관을 여러 번 담지 않습니다', () => {
  const input: Partial<CesRequest> = {
    density: 'variety',
    visitDays: [day, { ...day, date: '2027-01-08' }],
  };
  const request = { ...base, ...input };
  const normalized = normalizeRequest(request);
  const course = courseCandidates(request, normalized, 'overview');
  assert.equal(course.length, 10);
  assert.deepEqual(course, courseCandidates(request, normalized, 'overview'));
  assert.equal(new Set(course.map(stop => stop.activityId)).size, course.length);
  const companies = course.flatMap(stop => stop.companyId ?? []);
  assert.equal(new Set(companies).size, companies.length);
  for (const stop of course) {
    const activity = activities.get(stop.activityId)!;
    assert.equal(activity.facts.access.kind, 'standard');
    assert.ok(activity.facts.venue.disclosed);
    assert.ok(normalized.fixed!.some(day => evaluateEligibility(activity, normalized.brief(day), PLAN_CONFIG).eligible));
    if (activity.type === 'booth') {
      assert.ok(stop.companyId && stop.visitId);
      assert.ok(visitChoices(stop.companyId).some(visit => visit.id === stop.visitId && visit.activityId === stop.activityId));
    }
  }
  assert.equal(get('overview', { density: 'highlights' }).length, 3);
  assert.deepEqual(get('overview', {
    visitDays: [{ ...day, availStart: '04:00', availEnd: '04:20' }],
  }), []);
});

it('명부의 분야만 확인한 부스는 제품 비교나 협력 대상이 될 수 없습니다', () => {
  const primary = {goal:'co-develop' as const, products:['smart-home'], categories:['1|191']};
  const business = get('business', {primary});
  assert.ok(business.some(s => s.companyId === '001Pp00001G5kv0IAB' && s.basis === 'role'));
  assert.ok(business.every(s => s.basis === 'role' || s.basis === 'product'));
  const industry = get('industry',{primary:{goal:'trends',categories:['1|191']},preference:'booth'});
  assert.ok(industry.some(s => s.basis === 'category'));
  assert.ok(industry.filter(s => s.basis === 'category').every(s =>
    s.evidence?.section.includes('Product Categories') && s.reason.includes('공식 명부')));
});

it('도입 환경이 다른 로봇 의뢰를 구별하고 유사 용도만으로 구매를 권하지 않습니다', () => {
  const tour = (item: string) => planCesCourses({
    ...base, heldPass:'standard',
    primary:{goal:'explore', products:['physical-ai'], business:{sector:'S09', roles:['R08'],item}},
    visitDays:[{date:'2027-01-06'}, {date:'2027-01-07'}, {date:'2027-01-08', availStart:'09:00', availEnd:'13:30'}],
    blockedTimes:[{date:'2027-01-06', start:'13:30', end:'15:30'}, {date:'2027-01-07', start:'10:00', end:'11:30'}],
  })[0]!.trip;
  const warehouse = tour('P161');
  const plan = coursePreview(warehouse)!;
  assert.equal(warehouse.primaryStatus, 'unmet');
  assert.equal(warehouse.recommendedPlanId, null);
  assert.equal(plan.price.confirmedUpper, 0);
  const visits = plan.days.flatMap(d => d.stops.filter(s => s.place.booth));
  assert.ok(visits.length >= 2 && visits.some(s=>s.evidence.some(e=>e.source.text.includes('창고'))));
  for (const s of visits) {
    assert.ok(s.evidence.some(e=> /창고|물류|운반/.test(e.source.text)));
    assert.match(s.question, /창고/);
    assert.doesNotMatch(s.courseReason!, /광산|제초|환자 이송/);
  }
  assert.ok(plan.days.every(d=>d.stops.length > 0));
  assert.ok(plan.days[0]!.stops.every(s=>s.end <= 810 || s.start >= 930));
  assert.ok(plan.days[1]!.stops.every(s=>s.end <= 600 || s.start >= 690));
  assert.ok(plan.days[2]!.stops.every(s=>s.end <= 810));
  for (const [item, context] of [['P107','병원'],['P053','공장']] as const) {
    const booths = coursePreview(tour(item))!.days.flatMap(d=>d.stops.filter(s=>s.place.booth));
    assert.ok(booths.some(s=>s.evidence.some(e=>e.source.text.includes(context))));
    assert.ok(booths.every(s=>s.question.includes(context)));
  }
});

it('분야 등록과 기업의 제품 근거를 함께 표시할 때 각각 출처를 남깁니다', () => {
  const trip = planCesCourses({...base,primary:{goal:'trends',categories:['1|215']}})[0]!.trip;
  const stops = coursePreview(trip)!.days.flatMap(d => d.stops);
  const context = stops.filter(s=>s.courseReason?.includes('공개 자료 · '));
  assert.ok(context.length);
  for (const stop of context) {
    const category = stop.evidence.find(e=>e.source.section.includes('Product Categories'));
    assert.ok(category && category.source.text.includes('로보틱스'));
    const record = trip.goals.find(g=>g.target==='1|215')!;
    assert.ok(record.companyIds.includes(category.companyId));
    assert.equal(stop.companyIds.length,1);
    const profile = CES_COMPANY_CATALOG.registrations.find(c => c.id === category.companyId)!;
    assert.ok(!profile.directoryOnly && stop.courseReason?.includes(profile.product.text));
    assert.ok(stop.sources.some(source => source.url === profile.product.source));
  }
  for (const stop of stops.filter(s=>s.occurrenceId)) assert.doesNotMatch(stop.question,/로보틱스에서 소개/);
});
