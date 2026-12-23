import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { matchesRelease } from './event-review.mjs';
import { startServer } from '../scripts/serve.mjs';
import { eraseCustomer } from './erase-customer.mjs';
import { createApi } from './api.mjs';
import { openDatabase } from './database.mjs';
import { changeStaff, setRoles } from './auth.mjs';
import { deliverPending, resendMailbox } from './mail.mjs';

const reviewer = 'operator@example.org';
const password = randomUUID();
const applicant = 'customer@example.org';
const profile = {
  email: applicant,
  company: '검수용 기업',
  person: '김예시',
  englishName: 'Sample Sensor Works',
  position: '제품개발팀 책임',
  phone: '010-0000-1234',
  technology: '비공개 기술 검수용',
  regions: '북미 검수용',
  customerGroups: ['기업', '공공기관'],
  job: '연구개발·기술',
  stage: '고객 실증',
  website: '',
  overseas: '',
  memo: '',
  businesses: [
    {
      id: randomUUID(),
      description: '비공개 제품 설명',
      sector: 'S04',
      item: 'P028',
      otherItems: [],
      related: [],
      production: '',
      roles: ['R03'],
    },
  ],
};
const body = { consent: true, profile, expectedRevision: 0, editionId: 'ces-2027' };
const approve = { decision: 'approved', fields: [], customerMessage: '', expectedRevision: 1 };

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'ces-server-'));
  const db = openDatabase(directory);
  const mail = {
    messages: new Map(),
    offline: false,
    send(m) {
      if (this.offline && !m.id.startsWith('login-')) throw new Error('offline');
      this.messages.set(m.id, m);
    },
    expire(id) {
      this.messages.delete(id);
    },
  };
  let api = createApi(directory, mail);
  const server = createServer((req, res) => api.handle(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    api.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  });
  function client() {
    let cookie = '';
    return async (path, payload, status = 200, key = randomUUID(), source = origin) => {
      const r = await fetch(origin + '/api/v1' + path, {
        method: payload ? 'POST' : 'GET',
        headers: { origin: source, cookie, 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: payload ? JSON.stringify(payload) : undefined,
      });
      if (r.headers.has('set-cookie')) {
        const raw = r.headers.get('set-cookie');
        assert.ok(raw.includes('HttpOnly') && raw.includes('SameSite=Strict'));
        cookie = raw.split(';')[0];
      }
      const data = await r.json();
      assert.equal(r.status, status, path + ' ' + (data.code ?? 'ok'));
      return data;
    };
  }
  async function otp(fetchApi, email, portal = 'customer') {
    const { challengeId } = await fetchApi('/auth/otp', { email, portal });
    const code = mail.messages.get('login-' + challengeId)?.body.match(/\d{8}/)?.[0];
    return { portal, challengeId, code };
  }
  async function login(email = applicant, staff = false) {
    const c = client();
    const proof = await otp(c, email, staff ? 'operator' : 'customer');
    await c('/auth/verify', staff ? { ...proof, password } : proof);
    return c;
  }
  return {
    directory,
    client,
    db,
    otp,
    login,
    mail,
    restart() {
      api.close();
      api = createApi(directory, mail);
    },
  };
}

test('인증번호 일회 사용, 출처 검사, 운영자 등록·두 번째 인증·권한 회수', async (t) => {
  const { client, db, otp, login } = await fixture(t);
  const c = client();
  await c('/me', null, 401);
  await c('/auth/otp', { email: applicant, portal: 'customer' }, 403, randomUUID(), 'https://example.org');
  const proof = await otp(c, applicant);
  const otherDevice = await otp(client(), applicant);
  await c('/auth/verify', proof);
  await c('/auth/verify', otherDevice, 401);
  await c('/auth/verify', proof, 401);
  await c('/admin/applications', null, 401);
  const noRole = await otp(c, applicant, 'operator');
  assert.ok(!noRole.code);
  await changeStaff(db, reviewer, password);
  const second = await otp(c, reviewer, 'operator');
  await c('/auth/verify', { ...second, password: 'invalid' }, 401);
  const staff = await login(reviewer, true);
  await staff('/me', null, 401);
  await staff('/admin/applications');
  await changeStaff(db, reviewer, null);
  await staff('/admin/applications', null, 401);
  await c('/auth/logout', { portal: 'customer' });
  await c('/me', null, 401);
});

test('고객 격리와 제출 검증, 같은 요청 재시도, 보완본 보존 및 재접속', async (t) => {
  const { db, login, restart } = await fixture(t);
  await changeStaff(db, reviewer, password);
  const a = await login(),
    b = await login('b@example.org'),
    staff = await login(reviewer, true);
  await a('/access', null, 403);
  await a('/applications', { ...body, status: 'approved' }, 422);
  await a('/applications', { ...body, profile: { ...profile, stage: 'invalid' } }, 422);
  await b('/applications', body, 422);
  const key = randomUUID();
  const first = await a('/applications', body, 200, key);
  assert.equal((await a('/applications', body, 200, key)).id, first.id);
  await a('/applications', body, 409);
  const other = await b('/applications', { ...body, profile: { ...profile, email: 'b@example.org' } });
  assert.notEqual(other.companyId, first.companyId);
  const path = '/applications/' + first.id;
  await b(path + '/withdraw', { expectedRevision: 1 }, 404);
  await a('/admin' + path + '/decisions', approve, 401);
  await staff(
    '/admin' + path + '/decisions',
    { ...approve, decision: 'revise', customerMessage: '제품 확인' },
    422,
  );
  const revise = await staff('/admin' + path + '/decisions', {
    ...approve,
    decision: 'revise',
    fields: ['businesses'],
    customerMessage: '제품 확인',
  });
  assert.equal(revise.status, 'revise');
  const view = (await a('/me')).application;
  assert.ok(!JSON.stringify(view).includes(reviewer) && !('delivery' in view));
  await a(path + '/versions', { ...body, profile: { ...profile, person: '이예시' }, expectedRevision: 2 });
  await staff('/admin' + path + '/decisions', approve, 409);
  const approved = await staff('/admin' + path + '/decisions', { ...approve, expectedRevision: 3 });
  assert.deepEqual(
    approved.versions.map((v) => v.profile.person),
    ['이예시', '김예시'],
  );
  assert.equal(approved.history.length, 4);
  restart();
  const again = await login();
  assert.equal((await again('/access')).version, 2);
  await b('/access', null, 403);
  await a(
    path + '/versions',
    { ...body, profile: { ...profile, company: '변경 회사' }, expectedRevision: 4 },
    422,
  );
  await a(path + '/versions', { ...body, expectedRevision: 4 });
  await again('/access', null, 403);
  await a(path + '/withdraw', { expectedRevision: 5 });
  await staff('/admin' + path + '/decisions', { ...approve, expectedRevision: 6 }, 409);
});

test('동시 처리 충돌, 메일 재시도와 보류·거절 종결', async (t) => {
  const { db, mail, login } = await fixture(t);
  await changeStaff(db, reviewer, password);
  const user = await login(),
    admin = await login(reviewer, true),
    other = await login(reviewer, true);
  const entry = await user('/applications', body);
  const path = '/admin/applications/' + entry.id;
  const decision = { ...approve, decision: 'hold', customerMessage: '확인이 필요합니다.' };
  mail.offline = true;
  const results = await Promise.allSettled([
    admin(path + '/decisions', decision),
    other(path + '/decisions', decision),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const rejected = results.find((r) => r.status === 'rejected');
  assert.equal(rejected.reason.actual, 409);
  assert.equal((await user('/me')).application.status, 'hold');
  await deliverPending(db, mail, Date.now() + 60000);
  await deliverPending(db, mail, Date.now() + 180000);
  assert.equal((await admin(path)).delivery, 'failed');
  mail.offline = false;
  await admin(path + '/retry', { expectedRevision: 2 });
  assert.equal((await admin(path)).delivery, 'sent');
  await admin(path + '/retry', { expectedRevision: 2 }, 409);
  await admin(path + '/decisions', { ...decision, decision: 'rejected', expectedRevision: 2 });
  await user('/applications/' + entry.id + '/versions', { ...body, expectedRevision: 3 }, 409);
  assert.equal((await user('/me')).application.status, 'rejected');
  assert.equal((await admin(path)).history.length, 3);
});

test('승인 메일 실패가 승인 권한을 되돌리지 않으며 새 제출은 오래된 알림을 취소합니다', async (t) => {
  const { db, mail, login } = await fixture(t);
  await changeStaff(db, reviewer, password);
  const a = await login(),
    staff = await login(reviewer, true);
  const entry = await a('/applications', body);
  const path = '/applications/' + entry.id;
  mail.offline = true;
  const result = await staff('/admin' + path + '/decisions', approve);
  assert.equal(result.delivery, 'pending');
  await a('/access');
  await a(path + '/versions', { ...body, expectedRevision: 2 });
  assert.equal((await staff('/admin' + path)).history[1].delivery, 'superseded');
  await a('/access', null, 403);
});

test('인증 시도 횟수 및 재발급 제한과 승인 전 접근 차단', async (t) => {
  const { client, otp } = await fixture(t);
  const c = client();
  const first = await otp(c, applicant);
  const wrong = first.code === '00000000' ? '11111111' : '00000000';
  for (let i = 0; i < 5; i++) await c('/auth/verify', { ...first, code: wrong }, 401);
  await c('/auth/verify', first, 401);
  for (let i = 0; i < 4; i++) await otp(c, applicant);
  await c('/auth/otp', { email: applicant, portal: 'customer' }, 429);
  await c('/access', null, 401);
});

test('새 신청 필드를 검증하고 승인·재접속 후에는 제출 당시 내용을 반환합니다', async (t) => {
  const f = await fixture(t);
  const user = await f.login();
  const cases = [
    ['position', { position: undefined }],
    ['position', { position: '   ' }],
    ['customerGroups', { customerGroups: undefined }],
    ['customerGroups', { customerGroups: [] }],
    ['customerGroups', { customerGroups: ['기업', '기업'] }],
    ['customerGroups', { customerGroups: ['미지원'] }],
    ['englishName', { englishName: 'a'.repeat(121) }],
    ['phone', { phone: '0'.repeat(41) }],
    ['website', { website: 'https://user@example.org/' }],
    ['technology', { technology: 'a'.repeat(401) }],
    ['regions', { regions: 'a'.repeat(201) }],
    ['businesses', { businesses: [{ ...profile.businesses[0], description: undefined }] }],
    ['businesses', { businesses: [{ ...profile.businesses[0], description: 'a'.repeat(501) }] }],
  ];
  for (const [field, patch] of cases) {
    const rejected = await user('/applications', { ...body, profile: { ...profile, ...patch } }, 422);
    assert.equal(rejected.field, field);
  }
  assert.equal((await user('/me')).application, null);
  const app = await user('/applications', { ...body, profile: { ...profile, position: '  ' + profile.position + '  ' } });
  const other = await f.login('other@example.org');
  await other('/access', null, 403);
  const board = await openReviewer(f);
  const review = await board('/admin/applications/' + app.id);
  assert.deepEqual(review.profile, profile);
  assert.deepEqual(review.versions[0].profile, profile);
  await board('/admin/applications/' + app.id + '/decisions', approve);
  f.restart();
  assert.deepEqual((await (await f.login())('/access')).profile, profile);
});

test('구판 승인 신청서는 신규 필드를 소급 입력하지 않고 열고 수정할 수 있습니다', async (t) => {
  const f = await fixture(t);
  const user = await f.login();
  const { id } = await user('/applications', body);
  const legacy = { ...profile, businesses: profile.businesses.map(({ description: _description, ...b }) => b) };
  for (const field of ['position', 'customerGroups', 'englishName', 'phone', 'technology', 'regions'])
    delete legacy[field];
  f.db.prepare('UPDATE submissions SET profile=? WHERE application_id=? AND version=1')
    .run(JSON.stringify(legacy), id);
  const board = await openReviewer(f);
  await board('/admin/applications/' + id + '/decisions', approve);
  assert.deepEqual((await user('/access')).profile, legacy);
  const revision = await user('/applications/' + id + '/versions', {
    ...body,
    expectedRevision: 2,
    profile: { ...legacy, person: '구판 변경 신청자' },
  });
  assert.equal(revision.version, 2);
  assert.equal(revision.profile.position, undefined);
});

async function openReviewer(f) {
  await changeStaff(f.db, reviewer, password);
  setRoles(f.db, reviewer, ['review', 'assign']);
  return f.login(reviewer, true);
}

async function crmFixture(t) {
  const f = await fixture(t);
  const user = await f.login();
  const app = await user('/applications', body);
  const manager = await openReviewer(f);
  await manager('/admin/applications/' + app.id + '/decisions', approve);
  const request = {
    requestId: randomUUID(),
    registrationDate: '2026-12-14',
    heldPass: 'none',
    version: (await import('../dist/assets/js/events/ces2027/request.js')).cesVersion,
    primary: {
      goal: 'validate',
      businessId: profile.businesses[0].id,
      business: { sector: 'S04', item: 'P028', roles: ['R03'] },
    },
    visitDays: [{ date: '2027-01-07' }],
  };
  const plan = { applicationId: app.id, version: 1, optionId: 'standard', request };
  const { id } = await user('/plans', plan);
  const share = { planId: id, request: '현장 미팅 준비', sharePlan: true, investment: false };
  async function employee(email, roles) {
    await changeStaff(f.db, email, password);
    setRoles(f.db, email, roles);
    const client = await f.login(email, true);
    const employee = await client('/admin/session');
    return { client, id: employee.id };
  }
  return { ...f, app, user, manager, plan, share, employee };
}

const progress = {
  expectedRevision: 0,
  stage: 'reviewing',
  action: '다음 연락',
  date: '2027-01-02',
  note: '비공개 상담 메모',
};

test('참관 준비사항을 검증하고 고객과 공유한 상담 담당자에게만 반환합니다', async (t) => {
  const { db, user, manager, employee, plan, restart } = await crmFixture(t);
  const request = {
    ...plan.request,
    requestId: randomUUID(),
    visitDays: [{ date: '2027-01-07', availStart: '09:00', availEnd: '18:00' }],
  };
  assert.equal((await user('/plans')).plans[0].visitContext, undefined);
  const context = {
    partySize: 4, attendeeRoles: ['연구개발·기술', '대표·경영'], firstVisit: 'unknown',
    totalBudgetUsd: 99_999_999.99, lodging: '  비공개 숙소  ', support: '비공개 지원 요청', note: '비공개 참관 메모',
  };
  const block = { date: '2027-01-07', start: '17:20', end: '18:00' };
  for (const [field, invalid] of [
    ['visitContext', { ...context, partySize: 101 }],
    ['visitContext', { ...context, attendeeRoles: ['대표·경영', '대표·경영'] }],
    ['visitContext', { ...context, firstVisit: undefined }],
    ['visitContext', { ...context, totalBudgetUsd: 100_000_001 }],
    ['visitContext', { ...context, lodging: 'a'.repeat(121) }],
    ['visitContext', { ...context, support: 'a'.repeat(301) }],
    ['visitContext', { ...context, note: 'a'.repeat(601) }],
    ['blockedTimes', [{ ...block, date: '2027-01-08' }]],
    ['blockedTimes', [{ ...block, start: '8:00' }]],
    ['blockedTimes', [{ ...block, start: '08:59' }]],
    ['blockedTimes', [{ ...block, end: '18:01' }]],
    ['blockedTimes', [{ ...block, end: block.start }]],
    ['blockedTimes', Array.from({ length: 13 }, () => block)],
  ]) {
    const failure = await user('/plans', { ...plan, request: { ...request, [field]: invalid } }, 422);
    assert.equal(failure.field, field);
  }
  const submitted = { ...plan, request: { ...request, blockedTimes: [block], visitContext: context } };
  const { id } = await user('/plans', submitted);
  assert.equal((await user('/plans', submitted)).id, id);
  const savedRequest = JSON.parse(db.prepare('SELECT request FROM plan_versions WHERE id=?').get(id).request);
  assert.equal(savedRequest.visitContext, undefined);
  assert.deepEqual(savedRequest.blockedTimes, [block]);
  const saved = (await user('/plans')).plans.find((record) => record.id === id);
  assert.deepEqual(saved.visitContext, { ...context, lodging: '비공개 숙소' });
  assert.deepEqual(saved.blockedTimes, [block]);
  assert.equal(saved.price.knownLower, 350);
  assert.equal((await manager('/admin/consultations')).items.length, 0);
  const { id: caseId } = await user('/consultations', {
    planId: id, request: '참관 준비 상담 공유', sharePlan: true, investment: true,
  });
  restart();
  const shared = await manager('/admin/consultations/' + caseId);
  assert.deepEqual(shared.consultation.plan.visitContext, saved.visitContext);
  assert.deepEqual(shared.consultation.plan.blockedTimes, [block]);
  const outsider = await employee('invest-only@example.org', ['invest']);
  await outsider.client('/admin/consultations/' + caseId, null, 403);
  const entry = (await outsider.client('/admin/investments')).items[0];
  const investment = await outsider.client('/admin/investments/' + entry.id);
  assert.doesNotMatch(
    JSON.stringify(investment),
    /visitContext|blockedTimes|비공개 |010-0000-1234|Sample Sensor Works|제품개발팀 책임|북미 검수용/,
  );
});

test('지원하지 않는 관람 코스와 수동 일정의 관람 코스를 거절합니다', async (t) => {
  const { user, plan } = await crmFixture(t);
  for (const selection of [
    { course: 'unknown' },
    { course: null },
    { course: 'overview', mode: 'manual' },
  ]) {
    const error = await user('/plans', { ...plan, request: { ...plan.request, ...selection } }, 422);
    assert.equal(error.field, 'course');
  }
  const { plans } = await user('/plans');
  assert.equal(plans.length, 1);
  assert.equal(plans[0].course, undefined);
  assert.equal(plans[0].courseLabel, undefined);
});

test('자동 종합 관람의 코스명과 관람 이유를 고객·상담 이력에 저장합니다', async (t) => {
  const { user, manager, plan, restart } = await crmFixture(t);
  const request = {
    ...plan.request,
    requestId: randomUUID(),
    mode: 'auto',
    course: 'overview',
    primary: { ...plan.request.primary, goal: 'buy' },
  };
  const { planCesRequest } = await import('../dist/assets/js/events/ces2027/firstPlan.js');
  const trip = planCesRequest(request);
  const candidate = trip.plans.find((option) => option.pass && option.days.some((day) => day.stops.length));
  assert.ok(candidate, '종합 관람 자동 방문안이 있어야 합니다.');
  const { id } = await user('/plans', { ...plan, request, optionId: candidate.id });
  const { id: caseId } = await user('/consultations', {
    planId: id, request: '종합 관람 상담 저장', sharePlan: true, investment: false,
  });
  restart();
  const record = (await user('/plans')).plans.find((saved) => saved.id === id);
  assert.equal(record.course, 'overview');
  assert.equal(record.courseLabel, 'CES 종합 관람');
  assert.equal(record.primaryStatus, 'unmet');
  assert.equal(record.review, true);
  assert.ok(record.stops.some((stop) => stop.courseReason?.trim()));
  assert.deepEqual(
    record.stops.map(({ activityId, courseReason }) => ({ activityId, courseReason })),
    candidate.days.flatMap((day) => day.stops.map(({ activityId, courseReason }) => ({ activityId, courseReason }))),
  );
  const shared = (await manager('/admin/consultations/' + caseId)).consultation.plan;
  assert.equal(shared.courseLabel, record.courseLabel);
  assert.deepEqual(shared.stops, record.stops);
});

test('공유 저장안에 시점별 근거와 외부 행사 비용·자격·충돌을 보존합니다', async (t) => {
  const { user, manager, plan } = await crmFixture(t);
  const festival = 'CES27-2365a195cf12e640';
  const afternoon = 'CES27-4bf36f3305955d0a';
  const target = (refId, priority = 'nice') => ({ refId, priority, kind: 'session' });
  async function saved(request) {
    const { id } = await user('/plans', {
      ...plan,
      request: {
        ...plan.request,
        requestId: randomUUID(),
        visitDays: [{ date: '2027-01-07', availEnd: '22:00' }],
        targets: [target(festival)],
        ...request,
      },
    });
    return (await user('/plans')).plans.find((record) => record.id === id);
  }

  const unpaid = await saved({ confirmedAccess: [festival] });
  const stop = unpaid.stops.find((entry) => entry.activityId === 'booth-dspace');
  assert.ok(stop.evidence.some(({ source }) => source.text && source.section && source.checked && source.source));
  assert.match(stop.checked, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(stop.sources.length > 0);
  assert.equal(unpaid.price.knownLower, 350);
  assert.equal(unpaid.withExternal.knownLower, 450);
  const [ticket] = unpaid.externalTickets;
  assert.equal(ticket.additional, 100);
  assert.equal(ticket.approved, true);
  assert.equal(ticket.owned, false);
  assert.match(ticket.checked, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(ticket.sources.length > 0);
  for (const { url } of [...stop.sources, ...ticket.sources]) {
    const link = new URL(url);
    assert.equal(link.protocol, 'https:');
    assert.equal(link.username + link.password, '');
  }
  assert.deepEqual(unpaid.externalConflicts, []);

  const { id } = await user('/consultations', {
    planId: unpaid.id, request: '외부 행사 포함 방문안', sharePlan: true, investment: false,
  });
  const { consultation: _status, ...snapshot } = unpaid;
  assert.deepEqual((await manager('/admin/consultations/' + id)).consultation.plan, snapshot);

  const owned = await saved({ confirmedAccess: [festival], ownedTickets: [festival], externalWindows: [
    { activityId: festival, start: '13:00', end: '14:00' },
  ] });
  assert.equal(owned.externalTickets[0].additional, 0);
  assert.equal(owned.externalTickets[0].owned, true);
  assert.equal(owned.externalTickets[0].approved, true);
  assert.equal(owned.withExternal, null);
  assert.ok(owned.stops.some((entry) => entry.occurrenceId === festival));

  const conflicting = await saved({ mode: 'manual', targets: [target(afternoon, 'must'), target(festival)] });
  assert.equal(conflicting.externalTickets[0].approved, false);
  assert.equal(conflicting.withExternal, null);
  assert.deepEqual(conflicting.externalConflicts, [{ id: festival, overlaps: [afternoon] }]);
});

test('같은 시각의 발표를 바꾸면 선택한 패스별로 주목적과 검토 여부를 저장합니다', async (t) => {
  const { user, plan } = await crmFixture(t);
  const topic = (name) => ({ ...plan.request.primary, goal: 'trends', topics: [name] });
  const request = {
    ...plan.request,
    requestId: randomUUID(),
    mode: 'manual',
    primary: topic('Food Tech'),
    additional: [topic('Lifestyle')],
    visitDays: [{ date: '2027-01-07', availStart: '09:00', availEnd: '17:00' }],
    targets: ['CES27-3f5258f49d1b02b4', 'CES27-94c4d97ea55dd0bd'].map((refId) => ({
      kind: 'session', refId, priority: 'nice',
    })),
  };
  for (const [optionId, primaryStatus, review, amount] of [
    ['standard', 'unmet', true, 350],
    ['tracks', 'covered', true, null],
    ['premium', 'covered', false, 1750],
  ]) {
    const { id } = await user('/plans', { ...plan, request, optionId });
    const saved = (await user('/plans')).plans.find((record) => record.id === id);
    assert.equal(saved.primaryStatus, primaryStatus);
    assert.equal(saved.review, review);
    assert.equal(saved.price.confirmedUpper, amount);
  }
});

test('이전 보유권 경고를 상담 내역까지 전달하고 무관한 기본 패스 방문은 유지합니다', async t => {
  const { user, manager, plan, db, share } = await crmFixture(t);
  const ownedTracks = ['CONNECTIONS Summit: Business of Smart Home'];
  const request = { ...plan.request, heldPass: 'standard', ownedTracks };
  const { id } = await user('/plans', { ...plan, request });
  const result = (await user('/plans')).plans.find(p => p.id === id);
  assert.equal(result.review, false);
  assert.equal(result.price.confirmedUpper, 0);
  assert.ok(result.warnings.some(w => w.includes('CONNECTIONS Summit')));
  const shared = await user('/consultations', { ...share, planId: id });
  const detail = await manager('/admin/consultations/' + shared.id);
  assert.deepEqual(detail.consultation.plan.warnings, result.warnings);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM investment_requests').get().n, 0);
});

test('저장안 소유권·가격 검증과 실제 상담 버전 고정, 검토안 구분 및 중복 접수 방지', async (t) => {
  const { user, manager, share, plan, login, restart, db } = await crmFixture(t);
  assert.equal((await user('/plans', plan)).id, share.planId);
  await user('/plans', { ...plan, price: 0 }, 422);
  await user('/plans', { ...plan, optionId: 'unlisted' }, 409);
  await user('/plans', { ...plan, version: 2 }, 409);
  assert.equal((await manager('/admin/consultations')).items.length, 0);
  const other = await login('other@example.org');
  assert.equal((await other('/plans')).plans.length, 0);
  await other('/consultations', share, 403);
  await user('/consultations', { ...share, sharePlan: false, investment: true }, 422);
  for (const table of ['consultations', 'investment_requests', 'case_events'])
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ' + table).get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM plan_versions').get().n, 1);
  const { id } = await user('/consultations', share);
  assert.equal((await user('/consultations', share)).id, id);
  await user('/consultations', { ...share, request: '다른 요청' }, 409);
  const path = '/admin/consultations/' + id;
  const original = (await manager(path)).consultation.plan;
  assert.equal(original.price.confirmedUpper, 350);
  assert.equal(original.review, false);
  const changed = await user('/plans', { ...plan, request: { ...plan.request, heldPass: 'unknown' } });
  assert.notEqual(changed.id, share.planId);
  const customer = await user('/plans');
  assert.equal(customer.plans.find((p) => p.id === changed.id).review, true);
  await user('/applications/' + plan.applicationId + '/versions', {
    ...body,
    expectedRevision: 2,
    profile: { ...profile, person: '변경 신청자' },
  });
  await user('/consultations', { ...share, planId: changed.id }, 403);
  restart();
  const after = (await manager(path)).consultation;
  assert.deepEqual(after.plan, original);
  assert.equal(after.person, profile.person);
  assert.equal((await manager('/admin/companies'))[0].applications.length, 3);
  assert.equal((await manager('/admin/consultations')).items.length, 1);
});

test('상담 담당자 요청 범위, 재배정, 이력, 동시 변경 및 고객용 응답 분리', async (t) => {
  const { db, user, manager, share, employee } = await crmFixture(t);
  const one = await employee('staff1@example.org', ['consult']);
  const two = await employee('staff2@example.org', ['consult']);
  const { id } = await user('/consultations', share);
  const path = '/admin/consultations/' + id;
  assert.equal((await manager('/admin/applications')).newConsultations, 1);
  const { client: reviewerOnly } = await employee('review-only@example.org', ['review']);
  assert.equal((await reviewerOnly('/admin/applications')).newConsultations, undefined);
  await one.client(path, null, 404);
  await one.client('/admin/applications', null, 403);
  await manager(path, { ...progress, ownerId: one.id });
  assert.equal((await one.client('/admin/companies')).length, 1);
  assert.equal((await two.client('/admin/companies')).length, 0);
  await one.client(path, { ...progress, ownerId: two.id, expectedRevision: 1 }, 403);
  await one.client(path, { ...progress, ownerId: one.id, expectedRevision: 1, stage: 'waiting' });
  await manager(path, { ...progress, ownerId: two.id, expectedRevision: 1 }, 409);
  await manager(path, { ...progress, ownerId: two.id, expectedRevision: 2 });
  await one.client(path, null, 404);
  const record = await two.client(path);
  assert.equal(record.history.length, 3);
  assert.equal(record.history[1].stage, 'waiting');
  assert.equal(record.history[1].actor, 'staff1@example.org');
  assert.equal((await manager('/admin/applications')).newConsultations, 0);
  assert.equal((await two.client('/admin/consultations')).items[0].email, applicant);
  setRoles(db, 'staff2@example.org', ['review']);
  await two.client(path, null, 401);
  assert.equal((await manager(path)).ownerId, null);
  const assigned = await manager(path, { ...progress, ownerId: one.id, expectedRevision: 3 });
  assert.equal(assigned.ownerId, one.id);
  assert.equal(assigned.history[1].ownerId, two.id);
  const receipt = await user('/plans');
  assert.equal(receipt.plans[0].consultation.stage, 'reviewing');
  assert.doesNotMatch(JSON.stringify(receipt), /비공개 상담 메모|staff1@|staff2@|다음 연락/);
});

test('투자 요청의 선택·철회, 투자 메모와 담당자 권한 격리', async (t) => {
  const { db, user, manager, employee, plan, share, login } = await crmFixture(t);
  const investor = await employee('investment@example.org', ['invest']);
  await user('/consultations', share);
  assert.equal((await investor.client('/admin/investments')).items.length, 0);
  const firstCase = (await user('/plans')).plans[0].consultation.id;
  await user('/consultations/' + firstCase + '/request-investment', { investment: false }, 422);
  await user('/consultations/' + firstCase + '/request-investment', { investment: true });
  assert.equal((await investor.client('/admin/investments')).items.length, 1);
  await user('/consultations/' + firstCase + '/withdraw-investment', {});
  await user('/consultations/' + firstCase + '/request-investment', { investment: true }, 409);
  const newPlan = await user('/plans', { ...plan, request: { ...plan.request, heldPass: 'standard' } });
  const { id } = await user('/consultations', { ...share, planId: newPlan.id, investment: true });
  const deal = (await investor.client('/admin/investments')).items[0];
  assert.ok(!('person' in deal) && !('email' in deal));
  const path = '/admin/investments/' + deal.id;
  await investor.client('/admin/consultations/' + id, null, 403);
  await investor.client('/admin/companies', null, 403);
  const reviewed = await investor.client(path, {
    ...progress,
    stage: 'screening',
    ownerId: investor.id,
    interest: 'high',
    note: '투자 전용 비공개',
  });
  assert.equal(reviewed.interest, 'high');
  assert.doesNotMatch(JSON.stringify(reviewed), /현장 미팅 준비|김예시|customer@example.org/);
  await user(path, null, 401);
  await manager(path, null, 403);
  for (const response of [
    await manager('/admin/companies'),
    await manager('/admin/consultations/' + id),
    await user('/plans'),
    await user('/me'),
  ])
    assert.doesNotMatch(JSON.stringify(response), /투자 전용 비공개|investment@example.org/);
  const other = await login('someone@example.org');
  await other('/consultations/' + id + '/withdraw-investment', {}, 404);
  await user('/consultations/' + id + '/withdraw-investment', {});
  await investor.client(path, null, 404);
  assert.equal((await investor.client('/admin/investments')).items.length, 0);
  assert.equal((await manager('/admin/consultations')).items.length, 2);
  setRoles(db, 'investment@example.org', ['review']);
  await investor.client('/admin/investments', null, 401);
});

test('행사 자료 신청은 공개 근거만 인계하며 승인과 실제 반영을 구별합니다', async (t) => {
  const { manager, employee, user, db } = await crmFixture(t);
  const path = '/admin/event-changes';
  await manager(path, null, 403);
  await user(path, null, 401);
  const { client: editor } = await employee('editor@example.org', ['data']);
  const { client: reviewer } = await employee('approver@example.org', ['data']);
  await editor('/admin/applications', null, 403);
  await editor('/admin/investments', null, 403);
  const { rows, version } = await editor(path);
  const { companies } = await import('../dist/assets/js/events/ces2027/companyFacts.js');
  const companyIds = rows.filter(r => r.target.kind === 'company').map(r => r.target.id);
  const roleKeys = rows.filter(r => r.target.kind === 'role').map(r => r.target.id + '/' + r.target.index);
  const { readLedger, activeCompanies } = await import('../scripts/current-ces-directory.mjs');
  const reviewed = activeCompanies(readLedger('company_evidence_2027')).map(c => c.exhibitor_id).sort();
  assert.deepEqual(companyIds.sort(), reviewed);
  assert.deepEqual(companies.filter(c => !c.directoryOnly).map(c => c.id).sort(), reviewed);
  const booths = new Set(rows.filter(r => r.target.kind === 'booth').map(r => r.target.id));
  for (const c of companies.filter(c => c.directoryOnly)) {
    assert.ok(booths.has(c.id));
    assert.deepEqual(c.reviewedCapabilities, []);
  }
  assert.deepEqual(roleKeys.sort(), companies.flatMap(c =>
    (c.reviewedCapabilities ?? []).map((_, index) => c.id + '/' + index)).sort());
  const tracks = rows.filter((r) => r.target.kind === 'track');
  assert.equal(tracks.length, 107);
  assert.equal(tracks.filter((r) => r.before === '연결 미확인').length, 4);
  const tier = rows.find((r) => r.target.kind === 'price' && r.before === '350');
  const request = {
    key: tier.key,
    action: 'edit',
    version,
    after: '371',
    source: 'https://example.org/fixture',
    section: '검증 표 1행',
    reason: '검수용 변경',
    checked: '2026-12-14',
  };
  await editor(path + '/preview', { ...request, version: { ...version, snapshot: 'outdated' } }, 409);
  await editor(path + '/preview', { ...request, source: 'https://example.org/?token=example' }, 422);
  await editor(path + '/preview', { ...request, after: '350' }, 422);
  const pendingTrack = tracks.find((r) => r.before === '연결 미확인');
  const assign = { ...request, key: pendingTrack.key, after: 'Smart Home' };
  await editor(path + '/preview', { ...assign, after: 'CONNECTIONS Summit: Business of Smart Home' }, 422);
  await editor(path + '/preview', { ...assign, after: '없는 상품' }, 422);
  const trackPreview = await editor(path + '/preview', assign);
  assert.ok(trackPreview.comparison.before.saleHold);
  assert.ok(!trackPreview.comparison.after.saleHold);
  const checked = await editor(path + '/preview', request);
  assert.equal(checked.comparison.before.price.knownLower, 350);
  assert.equal(checked.comparison.after.price.knownLower, 371);
  assert.equal(checked.impact.count, 1);
  await editor(path, { ...request, previewId: 'invalid' }, 409);
  const result = await editor(path, { ...request, previewId: checked.previewId });
  const change = path + '/' + result.id;
  await editor(change + '/handoff', null, 409);
  const approve = { decision: 'approved', reason: '독립 검토' };
  await editor(change + '/decision', approve, 403);
  await reviewer(change + '/decision', approve);
  await reviewer(change + '/decision', approve, 409);
  const packet = await reviewer(change + '/handoff');
  assert.equal(packet.proposal.after, '371');
  const release = { ...version, ledger: 'next', snapshot: packet.comparison.after.snapshot };
  assert.ok(matchesRelease('approved', packet.proposal, packet.comparison, release));
  assert.ok(!matchesRelease('pending', packet.proposal, packet.comparison, release));
  assert.ok(
    !matchesRelease('approved', packet.proposal, packet.comparison, { ...release, snapshot: 'different' }),
  );
  assert.ok(
    !matchesRelease('approved', packet.proposal, packet.comparison, { ...release, editionId: 'other' }),
  );
  assert.doesNotMatch(
    JSON.stringify(packet),
    /example\.org"|"impact"|actor_id|투자 전용 비공개|박예시|김예시/,
  );
  await reviewer(change + '/verify', {}, 409);
  assert.equal((await editor(path)).rows.find((r) => r.key === tier.key).before, '350');
  assert.equal(db.prepare('SELECT state FROM event_changes').get().state, 'approved');
  const role = rows.find(
    (r) => r.target.kind === 'role' && r.name === 'dSPACE' && r.detail.includes('차량용 센서'),
  );
  const withdraw = { ...request, key: role.key, action: 'withdraw' };
  const comparison = await editor(path + '/preview', withdraw);
  assert.ok(comparison.comparison.before.activities.includes('booth-dspace'));
  assert.ok(!comparison.comparison.after.activities.includes('booth-dspace'));
  const other = await editor(path, { ...withdraw, previewId: comparison.previewId });
  await reviewer(path + '/' + other.id + '/decision', { decision: 'returned', reason: '원문 추가 확인' });
  await editor(path + '/' + other.id + '/handoff', null, 409);
  const history = await editor(path);
  assert.equal(history.changes.length, 2);
  assert.equal(history.changes[0].state, 'returned');
});

test('자기 신청 승인 차단, 권한 변경 전 인증번호 폐기, 역할 누락 시 접근 거절', async (t) => {
  const { db, login, otp, client } = await fixture(t);
  await changeStaff(db, applicant, password);
  const user = await login();
  const app = await user('/applications', body);
  const staff = await login(applicant, true);
  await staff('/admin/applications/' + app.id + '/decisions', approve, 403);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM events').get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n, 1);
  await user('/access', null, 403);
  const next = client();
  const proof = await otp(next, applicant, 'operator');
  setRoles(db, applicant, ['review', 'data']);
  await next('/auth/verify', { ...proof, password }, 401);
  await staff('/admin/session', null, 401);
  const live = await login(applicant, true);
  db.exec('DELETE FROM staff_roles');
  await live('/admin/applications', null, 403);
  await live('/admin/event-changes', null, 403);
});

test('DB 쓰기 잠금과 저장 도중 오류에서 부분 접수 없이 같은 요청을 재시도합니다', async (t) => {
  const { db, login } = await fixture(t);
  const c = await login();
  const key = randomUUID();
  db.exec('BEGIN IMMEDIATE');
  try {
    await c('/applications', body, 503, key);
  } finally {
    db.exec('ROLLBACK');
  }
  db.exec("CREATE TRIGGER stop_queue BEFORE INSERT ON outbox BEGIN SELECT RAISE(ABORT,'fixture'); END");
  await c('/applications', body, 503, key);
  for (const table of ['applications', 'companies', 'submissions', 'events', 'outbox'])
    assert.equal(db.prepare('SELECT count(*) AS n FROM ' + table).get().n, 0);
  db.exec('DROP TRIGGER stop_queue');
  const app = await c('/applications', body, 200, key);
  assert.equal(app.revision, 1);
  assert.equal((await c('/applications', body, 200, key)).id, app.id);
});

test('동시 방문안 저장과 로그인·승인 변경 중의 쓰기 일관성', async (t) => {
  const { user, db, plan } = await crmFixture(t);
  const next = { ...plan, request: { ...plan.request, requestId: randomUUID() } };
  const replies = await Promise.all([1, 2, 3].map(() => user('/plans', next)));
  assert.equal(new Set(replies.map((r) => r.id)).size, 1);
  const { saveVersion } = await import('./plans.mjs');
  const account = await user('/me');
  const request = { ...plan, request: { ...plan.request, requestId: randomUUID() } };
  const logoutCheck = () => {
    throw new Error('expired');
  };
  await assert.rejects(
    saveVersion(db, account, request, async () => ({}), logoutCheck),
    /expired/,
  );
  await assert.rejects(
    saveVersion(
      db,
      account,
      request,
      async () => {
        await user('/applications/' + plan.applicationId + '/versions', { ...body, expectedRevision: 2 });
        return {};
      },
      () => {},
    ),
    (e) => e.status === 403,
  );
  assert.equal((await user('/plans')).plans.length, 2);
});

test('영업 기록이 있는 실행 중 DB를 암호화하여 별도 복구한 뒤 인증·권한·메일을 검증합니다', async (t) => {
  const { db, manager, user, share, directory, employee, mail } = await crmFixture(t);
  const { createKey, createBackup, restoreBackup } = await import('./recovery.mjs');
  const { mkdirSync, readFileSync, writeFileSync } = await import('node:fs');
  const { id } = await user('/consultations', { ...share, investment: true });
  const assignee = await employee('owner@example.org', ['consult', 'invest']);
  await manager('/admin/consultations/' + id, { ...progress, ownerId: assignee.id });
  const deal = (await assignee.client('/admin/investments')).items[0];
  await assignee.client('/admin/investments/' + deal.id, {
    ...progress,
    ownerId: assignee.id,
    interest: 'high',
    note: '투자 업무 복원 시험',
  });
  const temp = mkdtempSync(join(tmpdir(), 'ces-recovery-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const key = join(temp, 'keys', 'key'),
    copy = join(temp, 'archive.enc'),
    restore = join(temp, 'restored');
  mkdirSync(join(temp, 'keys'));
  await createKey(key);
  await createKey(key + '.other');
  db.exec("UPDATE outbox SET delivery='pending',due=9999999999999 WHERE revision=1");
  db.exec("UPDATE inbox_notices SET state='pending',due=9999999999999");
  const counts = await createBackup(directory, copy, key);
  assert.equal(counts.case_events, 2);
  const bytes = readFileSync(copy);
  assert.ok(!bytes.includes('김예시') && !bytes.includes('투자 업무 복원 시험'));
  await assert.rejects(createBackup(directory, copy, key));
  await assert.rejects(restoreBackup(copy, key + '.other', restore));
  bytes[Math.floor(bytes.length / 2)] ^= 1;
  writeFileSync(copy + '.bad', bytes);
  await assert.rejects(restoreBackup(copy + '.bad', key, restore));
  await assert.rejects(restoreBackup(copy, key, directory));
  const start = performance.now();
  assert.deepEqual(await restoreBackup(copy, key, restore), counts);
  const restored = openDatabase(restore);
  try {
    assert.equal(restored.prepare('SELECT count(*) n FROM staff').get().n, 0);
    assert.equal(restored.prepare('SELECT count(*) n FROM sessions').get().n, 0);
    assert.ok(restored.prepare("SELECT count(*) n FROM inbox_notices WHERE state='cancelled'").get().n > 0);
    assert.equal(restored.prepare("SELECT count(*) n FROM inbox_notices WHERE state='pending'").get().n, 0);
    assert.equal(restored.prepare('SELECT count(*) n FROM staff_roles').get().n, 0);
    assert.equal(restored.prepare("SELECT count(*) n FROM outbox WHERE delivery='pending'").get().n, 0);
    for (const table of [
      'users',
      'submissions',
      'applications',
      'events',
      'plan_versions',
      'consultations',
      'investment_requests',
      'case_events',
      'event_changes',
    ]) {
      assert.ok(
        JSON.stringify(restored.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all()) ===
          JSON.stringify(db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all()),
        table,
      );
    }
    assert.equal(restored.prepare('SELECT delivery FROM outbox WHERE revision=1').get().delivery, 'failed');
    const before = mail.messages.size;
    await deliverPending(restored, mail);
    assert.equal(mail.messages.size, before);
    assert.equal((await user('/plans')).plans.length, 1);
    const recoveredApi = createApi(restore, mail);
    const server = createServer(recoveredApi.handle);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const origin = 'http://127.0.0.1:' + server.address().port;
      const call = (path, payload, cookie = '') =>
        fetch(origin + '/api/v1' + path, {
          method: payload ? 'POST' : 'GET',
          headers: { origin, cookie, 'content-type': 'application/json' },
          body: payload ? JSON.stringify(payload) : undefined,
        });
      assert.equal((await call('/access')).status, 401);
      const { challengeId } = await (
        await call('/auth/otp', { portal: 'customer', email: applicant })
      ).json();
      const code = mail.messages.get('login-' + challengeId).body.match(/\d{8}/)[0];
      const result = await call('/auth/verify', { portal: 'customer', challengeId, code });
      assert.equal(result.status, 200);
      const session = result.headers.get('set-cookie').split(';')[0];
      const history = await (await call('/plans', null, session)).json();
      assert.equal(history.plans[0].id, share.planId);
      assert.equal(history.plans[0].consultation.id, id);
      assert.equal(history.plans[0].consultation.stage, 'reviewing');
      assert.ok(!JSON.stringify(history).includes('투자 업무 복원 시험'));
    } finally {
      await new Promise((resolve) => server.close(resolve));
      recoveredApi.close();
    }
    console.log('복구·데이터 대조·고객 재인증 및 상담 조회 시간(ms)', Math.round(performance.now() - start));
  } finally {
    restored.close();
  }
});

test('동명 기업의 검토 대기와 메일 실패를 구별하고 운영 안내에는 신청 조회 주소만 담습니다', async (t) => {
  const f = await fixture(t);
  const manager = await openReviewer(f);
  const customer = await f.login();
  const first = await customer('/applications', body);
  const address = 'second@example.org';
  const another = await f.login(address);
  const other = await another('/applications', { ...body, profile: { ...profile, email: address } });
  const submit = '/admin/applications/' + first.id + '/decisions';
  await manager(submit, {
    ...approve, decision: 'revise', fields: ['position'], customerMessage: '직책을 확인하십시오.',
  });
  await customer('/applications/' + first.id + '/versions', { ...body, expectedRevision: 2 });
  const waiting = (await manager('/admin/applications')).items;
  assert.deepEqual(waiting.map((item) => [item.email, item.version]), [[address, 1], [applicant, 2]]);
  f.mail.offline = true;
  await manager(submit, { ...approve, expectedRevision: 3 });
  await deliverPending(f.db, f.mail, Date.now() + 60000);
  await deliverPending(f.db, f.mail, Date.now() + 180000);
  const queue = (await manager('/admin/applications')).items;
  assert.equal(queue[0].id, other.id);
  assert.equal(queue[1].delivery, 'failed');
  assert.equal(queue[1].status, 'approved');
  await another('/access', null, 403);
  await customer('/access');
  f.mail.offline = false;
  f.db.prepare("UPDATE outbox SET delivery='pending',due=0 WHERE delivery='failed'").run();
  await deliverPending(f.db, f.mail, Date.now(), 'https://visit.example.org');
  const notice = f.mail.messages.get('decision-' + first.id + '-4');
  assert.ok(notice.body.includes('https://visit.example.org/apply'));
  assert.ok(!notice.body.includes(profile.person) && !notice.body.includes(profile.email));
});

test('신청 안내 발송 중에는 쓰기 잠금을 풀고 중복 처리와 이전 심사의 뒤늦은 갱신을 방지합니다', async (t) => {
  const { db, login } = await fixture(t);
  const customer = await login();
  const entry = await customer('/applications', body);
  db.prepare("UPDATE outbox SET delivery='pending',due=0,attempts=0 WHERE application_id=?").run(entry.id);
  const gate = Promise.withResolvers();
  let count = 0;
  const mailbox = { send() { count++; return gate.promise; } };
  const sending = deliverPending(db, mailbox);
  assert.equal(db.isTransaction, false);
  await deliverPending(db, mailbox);
  assert.equal(count, 1);
  db.prepare("UPDATE outbox SET delivery='superseded' WHERE application_id=?").run(entry.id);
  gate.resolve();
  await sending;
  assert.equal(db.prepare('SELECT delivery FROM outbox WHERE application_id=?').get(entry.id).delivery, 'superseded');
  db.prepare("UPDATE outbox SET delivery='pending',due=0 WHERE application_id=?").run(entry.id);
  await deliverPending(db, { async send() { throw new Error('offline'); } });
  const row = db.prepare('SELECT delivery, attempts FROM outbox WHERE application_id=?').get(entry.id);
  assert.equal(row.delivery, 'pending');
  assert.equal(row.attempts, 1);
});

test('전용 HTTPS 주소에서 허용된 요청과 발신 실패, 인증 쿠키, 주소별 요청 한도를 확인합니다', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'ces-origin-'));
  const host = 'visit.example.org';
  const origin = 'https://' + host;
  let rejected = true;
  let code;
  for (const from of ['First <a@example.org>, Other <b@example.org>', 'BNP\r\nBcc: b@example.org', 'a@example.org; b@example.org', 'BNP\u2028Other <a@example.org>'])
    assert.throws(() => resendMailbox(from, 'fixture'));
  assert.doesNotThrow(() => resendMailbox('sender@example.org', 'fixture'));
  const sender = 'BLT & Partners <sender@example.org>';
  const mail = resendMailbox(sender, 'fixture', async (url, options) => {
    assert.equal(JSON.parse(options.body).from, sender);
    assert.equal(url, 'https://api.resend.com/emails');
    assert.equal(options.redirect, 'error');
    assert.ok(options.headers['Idempotency-Key'].startsWith('login-'));
    code = JSON.parse(options.body).text.match(/\d{8}/)[0];
    return Response.json(rejected ? {} : { id: 'test' }, {status: rejected ? 503 : 200});
  });
  assert.throws(() => createApi(directory, mail, 'http://' + host));
  assert.throws(() => createApi(directory, mail, origin + '/ces'));
  assert.throws(() => createApi(directory, undefined, origin));
  assert.throws(() => createApi(directory, mail, origin, 'http://example.org/privacy'));
  assert.throws(() => createApi(directory, mail, origin, 'https://user@example.org/privacy'));
  const api = createApi(directory, mail, origin);
  const server = await startServer(0, '127.0.0.1', api);
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await api.close();
    rmSync(directory, {recursive:true,force:true});
  });
  function post(path, data, extra = {}) {
    return new Promise((resolve, reject) => {
      const req = httpRequest({
        hostname: '127.0.0.1', port: server.address().port, path: '/api/v1/auth/' + path, method: 'POST',
        headers: { host, origin, 'x-real-ip': '192.0.2.1', 'content-type': 'application/json', ...extra },
      }, res => {
        let payload = '';
        res.on('data', d => { payload += d; });
        res.on('end', () => resolve({
          status: res.statusCode, secure: !!res.headers['set-cookie']?.[0].includes('; Secure'),
          challengeId: payload && JSON.parse(payload).challengeId,
        }));
      });
      req.on('error', reject);
      req.end(JSON.stringify(data));
    });
  }
  const portal = 'customer';
  const otp = { portal, email: applicant };
  for (const [forwarded, expected] of [[undefined,403], ['192.0.2.1, 192.0.2.2',403], ['192.0.2.1',200]]) {
    const status = await new Promise((resolve, reject) => {
      const check = httpRequest({
        hostname:'127.0.0.1', port:server.address().port, path:'/api/v1/health',
        headers: forwarded ? {host, 'x-real-ip':forwarded} : {host},
      }, res => {res.resume(); resolve(res.statusCode);});
      check.on('error',reject);
      check.end();
    });
    assert.equal(status, expected);
  }
  assert.equal((await post('otp', otp, {host:'other.example.org'})).status, 403);
  assert.equal((await post('otp', otp, {origin:'https://other.example.org'})).status, 403);
  assert.equal((await post('otp', otp, {'x-real-ip':'unknown'})).status, 403);
  assert.equal((await post('otp', otp)).status, 503);
  rejected = false;
  const {challengeId} = await post('otp', otp);
  const verified = await post('verify', {portal, challengeId, code});
  assert.equal(verified.status, 200);
  assert.ok(verified.secure);
  assert.ok((await post('logout', {portal})).secure);
  for (let i = 2; i < 50; i++)
    assert.equal((await post('otp', {portal, email: 'person' + i + '@example.org'})).status, 200);
  assert.equal((await post('otp', otp)).status, 429);
  assert.equal((await post('otp', otp, {'x-real-ip':'192.0.2.2'})).status, 200);
});

test('신규 신청과 상담 및 투자 알림은 권한별로 전달하고 중복·철회·권한 회수를 반영합니다', async t => {
  const { db, mail, login, user, manager, share, employee } = await crmFixture(t);
  const investment = 'invest-review@example.org';
  const removed = 'former-review@example.org';
  await employee(investment, ['invest']);
  await employee(removed, ['assign']);
  const secondEmail = 'second-notice@example.org';
  const second = await login(secondEmail);
  await second('/applications', { ...body, profile: { ...profile, email: secondEmail } });
  const notices = () => [...mail.messages.values()].filter(m => m.id.startsWith('notice-'));
  assert.ok(notices().some(m => m.to === reviewer && m.id.startsWith('notice-review-')));
  const reviewNotices = db.prepare("SELECT COUNT(*) AS n FROM inbox_notices WHERE kind='review' AND state='sent'");
  assert.equal(reviewNotices.get().n, 1);
  mail.offline = true;
  const withdrawn = await second('/applications/' + (await second('/me')).application.id + '/versions', {
    ...body, expectedRevision: 1, profile: { ...profile, email: secondEmail },
  });
  await second('/applications/' + withdrawn.id + '/withdraw', { expectedRevision: 2 });
  mail.offline = false;
  await deliverPending(db, mail, Date.now() + 61000);
  assert.equal(reviewNotices.get().n, 1);
  // The first applicant's notice is also cancelled: the reviewer was registered later and approved it at once.
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM inbox_notices WHERE kind='review' AND state='cancelled' AND event_key LIKE ?").get(withdrawn.id + '-%').n, 1);
  const {id} = await user('/consultations', share);
  await user('/consultations', share);
  setRoles(db, removed, ['review']);
  const unavailable = { async send() { throw Error('offline'); } };
  await deliverPending(db, unavailable);
  assert.ok(db.prepare("SELECT COUNT(*) n FROM inbox_notices WHERE state='pending' AND attempts=1").get().n > 0);
  await deliverPending(db, mail, Date.now() + 61000);
  const matching = prefix => notices().filter(m => m.id.startsWith(prefix));
  assert.equal(matching('notice-assign-' + id).length, 1);
  assert.equal(matching('notice-assign-' + id)[0].to, reviewer);
  assert.equal(matching('notice-receipt-' + id)[0].to, applicant);
  assert.equal(matching('notice-invest-').length, 0);
  await user('/consultations/' + id + '/request-investment', { investment:true });
  await deliverPending(db, mail);
  assert.equal(matching('notice-invest-')[0].to, investment);
  await user('/consultations/' + id + '/withdraw-investment', {});
  assert.ok((await manager('/admin/consultations')).items.some(row => row.id === id));
  for (const m of notices()) {
    assert.ok(!m.body.includes(applicant) && !m.body.includes(profile.company) && !m.body.includes(share.request));
  }
  // Simulate a pending retry after consent has been withdrawn.
  db.exec("UPDATE inbox_notices SET state='pending',due=0 WHERE kind='invest'");
  await deliverPending(db, mail);
  assert.equal(db.prepare("SELECT state FROM inbox_notices WHERE kind='invest'").get().state, 'cancelled');
});

test('배정받은 상담 담당자에게 한 번 알리고 재배정·본인 배정·권한 회수를 구별합니다', async t => {
  const { db, mail, user, manager, share, employee } = await crmFixture(t);
  const first = await employee('first-consult@example.org', ['consult']);
  const second = await employee('second-consult@example.org', ['consult']);
  const { id } = await user('/consultations', share);
  const sent = () => [...mail.messages.values()].filter(m => m.id.startsWith('notice-assigned-'));
  const save = (client, expectedRevision, ownerId, extra = {}) =>
    client('/admin/consultations/' + id, { ...progress, expectedRevision, ownerId, ...extra });
  await save(manager, 0, first.id);
  await deliverPending(db, mail);
  assert.deepEqual(sent().map(m => m.to), ['first-consult@example.org']);
  assert.ok(!sent()[0].body.includes(profile.company) && !sent()[0].body.includes(applicant) && !sent()[0].body.includes(share.request));
  // Progress by the assigned employee, or a later edit with the same owner, is not a new assignment.
  await save(first.client, 1, first.id);
  await save(manager, 2, first.id);
  await deliverPending(db, mail);
  assert.equal(sent().length, 1);
  await save(manager, 3, second.id);
  await deliverPending(db, mail);
  assert.deepEqual(sent().map(m => m.to), ['first-consult@example.org', 'second-consult@example.org']);
  // An undelivered notice is dropped once the case has moved on or the permission is gone.
  mail.offline = true;
  await save(manager, 4, first.id);
  await save(manager, 5, second.id);
  setRoles(db, 'second-consult@example.org', ['review']);
  mail.offline = false;
  await deliverPending(db, mail, Date.now() + 61000);
  assert.equal(sent().length, 2);
  setRoles(db, reviewer, ['review', 'assign', 'consult']);
  const both = db.prepare('SELECT id FROM users WHERE email=?').get(reviewer).id;
  db.prepare(`INSERT INTO case_events VALUES(?,NULL,7,?,?,'reviewing','unset','','','',?)`).run(id, both, both, new Date().toISOString());
  assert.equal(db.prepare("SELECT count(*) n FROM inbox_notices WHERE kind='assigned' AND recipient=?").get(both).n, 0);
});

test('담당 권한자가 없는 접수를 직원 화면에 알리고 처음 권한을 받은 직원에게 한 번 안내합니다', async t => {
  const { db, mail, login, user, share } = await crmFixture(t);
  setRoles(db, reviewer, ['review']);
  const { id } = await user('/consultations', { ...share, investment: true });
  await deliverPending(db, mail);
  const sent = prefix => [...mail.messages.values()].filter(m => m.id.startsWith(prefix));
  assert.equal(sent('notice-assign-').length, 0);
  let staff = await login(reviewer, true);
  assert.deepEqual((await staff('/admin/session')).uncovered, { roles: ['assign', 'consult', 'invest'], waiting: 2 });
  setRoles(db, reviewer, ['review', 'assign', 'consult', 'invest']);
  await deliverPending(db, mail);
  assert.deepEqual(sent('notice-assign-' + id).map(m => m.to), [reviewer]);
  assert.equal(sent('notice-invest-').length, 1);
  staff = await login(reviewer, true);
  assert.equal((await staff('/admin/session')).uncovered, null);
  // The next employee is not told again about work that somebody already received.
  await changeStaff(db, 'later@example.org', password);
  setRoles(db, 'later@example.org', ['assign', 'invest']);
  await deliverPending(db, mail);
  assert.equal(sent('notice-assign-').length, 1);
  assert.equal(sent('notice-invest-').length, 1);
});

test('이전 알림 저장 형식을 열면 기록을 보존하고 배정 알림을 추가할 수 있습니다', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'ces-notices-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  let db = openDatabase(directory);
  db.exec(`INSERT INTO users VALUES('u1','old@example.org','2026-12-01');
    DROP TRIGGER notify_assignment; DROP TABLE inbox_notices;
    CREATE TABLE inbox_notices (
      kind TEXT NOT NULL CHECK(kind IN ('review','assign','invest','receipt')),
      event_key TEXT NOT NULL, recipient TEXT NOT NULL REFERENCES users,
      state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sent','failed','cancelled')),
      attempts INTEGER NOT NULL DEFAULT 0, due INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(kind,event_key,recipient));
    INSERT INTO inbox_notices VALUES('assign','c1','u1','sent',1,5);`);
  db.close();
  db = openDatabase(directory);
  try {
    assert.deepEqual({ ...db.prepare('SELECT * FROM inbox_notices').get() },
      { kind: 'assign', event_key: 'c1', recipient: 'u1', state: 'sent', attempts: 1, due: 5 });
    db.exec("INSERT INTO inbox_notices(kind,event_key,recipient) VALUES('assigned','c1-1','u1')");
    const names = db.prepare("SELECT name FROM sqlite_schema WHERE type='trigger' ORDER BY name").all().map(row => row.name);
    assert.deepEqual(names, ['notify_assignment', 'notify_consultation', 'notify_investment', 'notify_review_queue']);
    assert.equal(db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name IN ('inbox_notices_due','old_notices')").get().n, 1);
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
  } finally {
    db.close();
  }
});
test('동의 누락을 거절하고 동의한 제출본의 안내문과 접수 시각을 함께 남깁니다', async t => {
  const {login,db} = await fixture(t);
  const customer = await login();
  await customer('/applications', {...body, consent:false},422);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM applications').get().n,0);
  const app = await customer('/applications',body);
  const record = db.prepare('SELECT * FROM submission_consents WHERE application_id=?').get(app.id);
  assert.equal(record.version,1);
  assert.equal(record.accepted_at,app.createdAt);
  assert.ok(JSON.parse(record.notice).retention);
});

test('본인의 실패한 공지에만 재시도를 요청하고 고객 기록을 회사별로 정리합니다', async t => {
  const {db, manager, user, app, login, share} = await crmFixture(t);
  const next = await login('second@example.org');
  const other = await next('/applications',{...body,profile:{...profile,email:'second@example.org'}});
  const first = eraseCustomer(db,app.id);
  await user('/consultations',{...share,investment:true});
  assert.throws(()=>eraseCustomer(db,app.id,first.check));
  db.exec("UPDATE inbox_notices SET state='failed',attempts=3 WHERE kind IN ('assign','receipt')");
  assert.equal((await manager('/admin/session')).failedNotices,1);
  await user('/admin/notices/retry',{},401);
  assert.equal((await manager('/admin/notices/retry',{})).queued,1);
  assert.equal(db.prepare("SELECT count(*) n FROM inbox_notices WHERE kind='receipt' AND state='failed'").get().n,1);
  const preview = eraseCustomer(db,app.id);
  assert.equal(preview.counts.investments,1);
  assert.ok(eraseCustomer(db,app.id,preview.check).deleted);
  await user('/me',null,401);
  assert.equal((await next('/me')).application.id,other.id);
  assert.equal(db.prepare('SELECT count(*) n FROM submission_consents').get().n,1);
  assert.equal(db.prepare('SELECT count(*) n FROM consultations').get().n,0);
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
});
