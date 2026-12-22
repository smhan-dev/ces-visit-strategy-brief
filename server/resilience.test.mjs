import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, mkdirSync, mkdtempSync, rmSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createApi } from './api.mjs';
import { startServer } from '../scripts/serve.mjs';
import { openDatabase } from './database.mjs';
import { createPlanPool } from './plan-pool.mjs';
import { dailyBackup, createKey, createBackup, restoreBackup } from './recovery.mjs';

function temp(t) {
  const path = mkdtempSync(join(tmpdir(), 'ces-restart-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

test('운영 저장소는 지정한 새 폴더에 한 번만 초기화합니다', (t) => {
  const directory = join(temp(t), 'new-store');
  const run = (args) =>
    spawnSync(process.execPath, args, {
      env: { BNP_OPERATOR_DATA_DIR: directory }, stdio: 'ignore',
    }).status;
  const check = ['--input-type=module', '-e', "import { openDatabase } from './server/database.mjs'; openDatabase().close()"];
  assert.notEqual(run(check), 0);
  assert.equal(run(['server/recovery-cli.mjs', 'init']), 0);
  assert.equal(run(check), 0);
  assert.notEqual(run(['server/recovery-cli.mjs', 'init']), 0);
  assert.equal(run(check), 0);
});

test('중간 종료 시 마지막 커밋을 살리고 미완료 쓰기를 복구에서 제외합니다', (t) => {
  const dir = temp(t);
  const crash = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    import {openDatabase} from '${new URL('./database.mjs', import.meta.url).href}';
    const db=openDatabase(process.argv[1]);
    const insert=db.prepare('INSERT INTO users VALUES(?,?,?)');
    insert.run('retained','committed@example.org','fixture');
    db.exec('BEGIN IMMEDIATE');
    insert.run('partial','incomplete@example.org','fixture');
    process.kill(process.pid,'SIGKILL');
  `,
      dir,
    ],
    { stdio: 'ignore', timeout: 5000 },
  );
  assert.equal(crash.signal, 'SIGKILL');
  const recovered = openDatabase(dir);
  try {
    assert.deepEqual(
      recovered
        .prepare('SELECT id FROM users')
        .all()
        .map((r) => r.id),
      ['retained'],
    );
    assert.equal(recovered.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.equal(recovered.prepare('PRAGMA foreign_key_check').all().length, 0);
  } finally {
    recovered.close();
  }
});

test('손상된 DB 및 기존 파일 누락 시 빈 저장소를 생성하지 않습니다', (t) => {
  const dir = temp(t);
  const file = join(dir, 'applications.sqlite');
  const db = openDatabase(dir);
  db.close();
  renameSync(file, file + '.saved');
  assert.throws(() => openDatabase(dir));
  assert.ok(!existsSync(file));
  writeFileSync(file, 'damaged');
  assert.throws(() => openDatabase(dir));
});

test('운영 서버는 파일이 사라지면 준비 상태와 신규 쓰기를 중단합니다', async (t) => {
  const dir = temp(t),
    api = createApi(dir);
  const server = await startServer(0, '127.0.0.1', api);
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    const home = await fetch(base + '/operator');
    assert.equal(home.headers.get('x-frame-options'), 'DENY');
    assert.equal(home.headers.get('cache-control'), 'no-store');
    assert.equal((await fetch(base + '/api/v1/health')).status, 200);
    assert.equal((await fetch(base + '/operator', { method: 'POST' })).status, 405);
    const file = join(dir, 'applications.sqlite');
    renameSync(file, file + '.saved');
    const offline = await fetch(base + '/api/v1/health');
    assert.equal(offline.status, 503);
    assert.ok(offline.headers.get('retry-after'));
    const write = await fetch(base + '/api/v1/auth/otp', {
      method: 'POST',
      headers: { Origin: base, 'Content-Type': 'application/json' },
      body: JSON.stringify({ portal: 'customer', email: 'fixture@example.org' }),
    });
    assert.equal(write.status, 503);
    assert.ok(!existsSync(file));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    api.close();
  }
});

test('대기열 한도와 시간 초과는 503으로 종료되고 다음 작업을 받을 수 있습니다', async (t) => {
  const pool = createPlanPool({ size: 1, maxPending: 1, timeout: 1 });
  t.after(() => pool.close());
  const results = await Promise.allSettled([pool.calculate({}), pool.calculate({}), pool.calculate({})]);
  assert.ok(results.every((r) => r.status === 'rejected' && r.reason.status === 503));
  const available = createPlanPool({ size: 1, maxPending: 1 });
  t.after(() => available.close());
  const request = {
    requestId: 'isolated',
    registrationDate: '2026-12-15',
    heldPass: 'none',
    visitDays: [{ date: '2027-01-07' }],
    primary: { goal: 'validate', products: ['vehicle-sensor'] },
  };
  const options = { request, optionId: 'standard' };
  const tasks = await Promise.allSettled([
    available.calculate(options),
    available.calculate(options),
    available.calculate(options),
  ]);
  assert.deepEqual(
    tasks.map((t) => t.status),
    ['fulfilled', 'fulfilled', 'rejected'],
  );
  assert.equal(tasks[2].reason.status, 503);
  assert.equal((await available.calculate(options)).price.confirmedUpper, 350);
});

test('암호화 키와 백업 경로 분리, 키 중복 생성·잘린 파일·기존 복원 위치 거부', async (t) => {
  const dir = temp(t),
    key = join(dir, 'key'),
    file = join(dir, 'archive', 'copy');
  const db = openDatabase(join(dir, 'store'));
  try {
    await createKey(key);
    await assert.rejects(createKey(key));
    await assert.rejects(createBackup(join(dir, 'store'), join(dir, 'same-folder'), key));
    mkdirSync(join(dir, 'archive'));
    writeFileSync(file, 'broken');
    await assert.rejects(restoreBackup(file, key, join(dir, 'new')));
    assert.ok(!existsSync(join(dir, 'new')));
    await assert.rejects(restoreBackup(file, key, join(dir, 'store')));
  } finally {
    db.close();
  }
});

test('일일 암호화 백업은 중복 실행에도 검증된 7회분과 수동 파일을 보존합니다', async (t) => {
  const folder = temp(t),
    dir = join(folder, 'archive'),
    key = join(folder, 'key'),
    store = join(folder, 'store');
  const db = openDatabase(store);
  try {
    mkdirSync(dir);
    await createKey(key);
    writeFileSync(join(dir, 'manual.enc'), 'fixture');
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 8]) {
      await dailyBackup(store, dir, key, new Date(Date.UTC(2026, 11, n)));
    }
    assert.equal(readdirSync(dir).filter((f) => f.startsWith('bnp-auto-')).length, 7);
    assert.ok(!readdirSync(dir).some((f) => f.endsWith('12-01.enc')));
    assert.ok(existsSync(join(dir, 'manual.enc')));
    const last = readdirSync(dir).find((f) => f.endsWith('12-08.enc'));
    await restoreBackup(join(dir, last), key, join(folder, 'recovered'));
  } finally {
    db.close();
  }
});
