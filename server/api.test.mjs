import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { createApi } from './api.mjs';
import { openDatabase } from './database.mjs';
import { changeStaff } from './auth.mjs';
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
