import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { matchesRelease } from './event-review.mjs';
import { createApi } from './api.mjs';
import { openDatabase } from './database.mjs';
import { changeStaff, setRoles } from './auth.mjs';
import { deliverPending } from './mail.mjs';

const reviewer = 'operator@example.org';
const password = randomUUID();
const applicant = 'customer@example.org';
const profile = {
  email: applicant,
  company: '검수용 기업',
  person: '김예시',
  job: '연구개발·기술',
  stage: '고객 실증',
  website: '',
  overseas: '',
  memo: '',
  businesses: [
    {
      id: randomUUID(),
      sector: 'S04',
      item: 'P028',
      otherItems: [],
      related: [],
      production: '',
      roles: ['R03'],
    },
  ],
};
const body = { profile, expectedRevision: 0, editionId: 'ces-2027' };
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
  const expired = await otp(c, applicant);
  const proof = await otp(c, applicant);
  await c('/auth/verify', expired, 401);
  await c('/auth/verify', proof);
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
  deliverPending(db, mail, Date.now() + 60000);
  deliverPending(db, mail, Date.now() + 180000);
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

async function crmFixture(t) {
  const f = await fixture(t);
  const user = await f.login();
  const app = await user('/applications', body);
  await changeStaff(f.db, reviewer, password);
  setRoles(f.db, reviewer, ['review', 'assign']);
  const manager = await f.login(reviewer, true);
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

test('저장안 소유권·가격 검증과 실제 상담 버전 고정, 검토안 구분 및 중복 접수 방지', async (t) => {
  const { user, manager, share, plan, login, restart } = await crmFixture(t);
  assert.equal((await user('/plans', plan)).id, share.planId);
  await user('/plans', { ...plan, price: 0 }, 422);
  await user('/plans', { ...plan, optionId: 'unlisted' }, 409);
  await user('/plans', { ...plan, version: 2 }, 409);
  assert.equal((await manager('/admin/consultations')).items.length, 0);
  const other = await login('other@example.org');
  assert.equal((await other('/plans')).plans.length, 0);
  await other('/consultations', share, 403);
  await user('/consultations', { ...share, sharePlan: false }, 422);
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
  const { user, manager, share, employee } = await crmFixture(t);
  const one = await employee('staff1@example.org', ['consult']);
  const two = await employee('staff2@example.org', ['consult']);
  const { id } = await user('/consultations', share);
  const path = '/admin/consultations/' + id;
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
  assert.equal(rows.filter((r) => r.target.kind === 'company').length, 180);
  assert.equal(rows.filter((r) => r.target.kind === 'role').length, 32);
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
  const assign = { ...request, key: pendingTrack.key, after: 'CONNECTIONS Summit: Business of Smart Home' };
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
