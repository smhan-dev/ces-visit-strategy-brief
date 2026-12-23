// Fixed workload on an isolated loopback server. A separate thread drives the
// client so a slow calculation cannot pause the latency measurements.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { mkdtempSync, readFileSync, rmSync, mkdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { createBackup, createKey, restoreBackup } from '../server/recovery.mjs';
import { createApi } from '../server/api.mjs';
import { changeStaff } from '../server/auth.mjs';
import { openDatabase } from '../server/database.mjs';
import { mutate } from '../server/applications.mjs';
import { startServer } from './serve.mjs';
import { cesVersion } from '../dist/assets/js/events/ces2027/request.js';

const userCount = 20;
const seedCount = 500;
const staffEmail = 'ops@load.example.org';
function submission(email) {
  return {
    consent: true, editionId: 'ces-2027',
    expectedRevision: 0,
    profile: {
      email,
      person: '김예시',
      company: '검수 기업',
      position:'연구소장', customerGroups:['기업'],
      job: '연구개발·기술',
      stage: '고객 실증',
      website: '',
      memo: '',
      overseas: '',
      businesses: [
        {
          id: randomUUID(),
          roles: ['R01'],
          sector: 'S06',
          item: 'P094', description:'의료기기 연구개발',
          related: [],
          otherItems: [],
          production: '',
        },
      ],
    },
  };
}

async function service() {
  const { dir, password } = workerData;
  const db = openDatabase(dir);
  await changeStaff(db, staffEmail, password);
  for (let i = 0; i < seedCount; i++) {
    const id = randomUUID(),
      email = 'seed' + i + '@example.org';
    db.prepare('INSERT INTO users VALUES(?,?,?)').run(id, email, new Date().toISOString());
    mutate(db, { id, email }, null, 'create', submission(email), randomUUID(), { retention: 'fixture' });
  }
  db.prepare("UPDATE outbox SET delivery='sent'").run();
  const api = createApi(dir);
  const server = await startServer(0, '127.0.0.1', api);
  parentPort.postMessage(server.address().port);
  parentPort.once('message', () =>
    server.close(() => {
      api.close();
      parentPort.postMessage({
        applications: db.prepare('SELECT COUNT(*) AS n FROM applications').get().n,
        plans: db.prepare('SELECT COUNT(*) AS n FROM plan_versions').get().n,
        foreignKeyErrors: db.prepare('PRAGMA foreign_key_check').all().length,
      });
      db.close();
    }),
  );
}

async function exercise(base, dir, password) {
  const timings = {};
  async function login(email, portal = 'customer') {
    let cookie = '';
    async function request(path, body, label, key) {
      const start = performance.now();
      const r = await fetch(base + '/api/v1' + path, {
        method: body ? 'POST' : 'GET',
        signal: AbortSignal.timeout(15000),
        headers: {
          origin: base,
          cookie,
          'content-type': 'application/json',
          'idempotency-key': key ?? randomUUID(),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await r.json();
      assert.equal(r.status, 200, 'Unexpected response for ' + label + ': ' + r.status);
      if (r.headers.has('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0];
      if (label) (timings[label] ??= []).push(performance.now() - start);
      return data;
    }
    const { challengeId } = await request('/auth/otp', { portal, email });
    const code = readFileSync(join(dir, 'mail', 'login-' + challengeId + '.txt'), 'utf8').match(
      /인증번호 (\d{8})/,
    )[1];
    await request('/auth/verify', {
      portal,
      challengeId,
      code,
      ...(portal === 'operator' ? { password } : {}),
    });
    return { email, request };
  }
  const staff = await login(staffEmail, 'operator');
  const users = await Promise.all(
    Array.from({ length: userCount }, (_, i) => login('user' + i + '@example.org')),
  );
  const apps = await Promise.all(
    users.map(async ({ request, email }) => {
      const key = randomUUID(),
        body = submission(email);
      const [a, b] = await Promise.all([1, 2].map(() => request('/applications', body, 'submit', key)));
      assert.equal(a.id, b.id);
      return a;
    }),
  );
  await Promise.all(
    apps.map((a) =>
      staff.request(
        '/admin/applications/' + a.id + '/decisions',
        { decision: 'approved', fields: [], customerMessage: '', expectedRevision: 1 },
        'approve',
      ),
    ),
  );
  await Promise.all(
    users.map(async ({ request }, i) => {
      for (let n = 0; n < 10; n++) {
        const me = await request('/me', null, 'read');
        assert.equal(me.application.id, apps[i].id);
        if (i < 2)
          assert.equal(
            (await staff.request('/admin/applications', null, 'queue')).items.length,
            seedCount + userCount,
          );
      }
    }),
  );
  const save = async (i, round, days, label) => {
    const app = apps[i];
    const plan = await users[i].request(
      '/plans',
      {
        applicationId: app.id,
        version: 1,
        optionId: 'standard',
        request: {
          requestId: 'load-' + i + '-' + round,
          version: cesVersion,
          registrationDate: '2026-12-15',
          heldPass: 'none',
          visitDays: ['06', '07', '08', '09'].slice(0, days).map((d) => ({ date: '2027-01-' + d })),
          primary: {
            goal: 'explore',
            products: ['health'],
            businessId: app.profile.businesses[0].id,
            business: { sector: 'S06', roles: ['R01'], item: 'P094' },
          },
        },
      },
      label,
    );
    assert.ok(plan.id);
  };
  await save(0, 0, 1, 'warmup');
  for (let round = 1; round <= 2; round++) {
    const saves = Promise.all(Array.from({ length: 8 }, (_, i) => save(i, round, i % 2 ? 2 : 4, 'plan')));
    const probes = Promise.all(
      Array.from({ length: 16 }, async (_, i) => {
        await delay(25 + i * 40);
        await users[8 + (i % 12)].request('/me', null, 'readDuringPlans');
      }),
    );
    await Promise.all([saves, probes]);
  }
  for (const [key, times] of Object.entries(timings)) {
    times.sort((a, b) => a - b);
    const ms = (p) => Math.round(times[Math.ceil(times.length * p) - 1]);
    console.log(key, JSON.stringify({ count: times.length, p50: ms(0.5), p95: ms(0.95), max: ms(1) }));
  }
}

if (!isMainThread) await service();
else {
  const parent = mkdtempSync(join(tmpdir(), 'ces-ops-load-'));
  const dir = join(parent, 'active');
  const password = randomUUID();
  const worker = new Worker(new URL(import.meta.url), { workerData: { dir, password } });
  const next = () =>
    new Promise((resolve, reject) => {
      worker.once('message', resolve);
      worker.once('error', reject);
    });
  try {
    const port = await next();
    await exercise('http://127.0.0.1:' + port, dir, password);
    const done = next();
    worker.postMessage('close');
    const result = await done;
    assert.deepEqual(result, { applications: seedCount + userCount, plans: 17, foreignKeyErrors: 0 });
    console.log('verified', JSON.stringify(result));
    const keys = join(parent, 'drill-keys'),
      archives = join(parent, 'drill-backup');
    mkdirSync(keys);
    mkdirSync(archives);
    const key = join(keys, 'key'),
      file = join(archives, 'verified.enc'),
      copy = join(parent, 'restored');
    await createKey(key);
    const begin = performance.now();
    const snapshot = await createBackup(dir, file, key);
    const restoring = performance.now();
    const restoredCounts = await restoreBackup(file, key, copy);
    assert.deepEqual(restoredCounts, snapshot);
    assert.equal(restoredCounts.applications, result.applications);
    assert.equal(restoredCounts.plan_versions, result.plans);
    const restored = createApi(copy);
    const live = await startServer(0, '127.0.0.1', restored);
    try {
      const check = await fetch('http://127.0.0.1:' + live.address().port + '/api/v1/health');
      assert.equal(check.status, 200);
      console.log(
        'isolated recovery',
        JSON.stringify({
          encryptedBytes: statSync(file).size,
          backupMs: Math.round(restoring - begin),
          restoreToReadyMs: Math.round(performance.now() - restoring),
        }),
      );
    } finally {
      await new Promise((resolve) => live.close(resolve));
      restored.close();
    }
  } finally {
    await worker.terminate();
    rmSync(parent, { force: true, recursive: true });
  }
}
