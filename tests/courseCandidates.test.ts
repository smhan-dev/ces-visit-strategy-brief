import assert from 'node:assert/strict';
import { it } from 'node:test';
import { PLAN_CONFIG } from '../src/config.js';
import { evaluateEligibility } from '../src/engine/eligibility.js';
import { courseCandidates, type CourseKind } from '../src/events/ces2027/courseCandidates.js';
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
      match.missing.every(reason => stop.reason.includes(reason)),
    ));
  }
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
