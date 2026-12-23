import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createApi } from './api.mjs';
import { changeStaff, setRoles } from './auth.mjs';
import { openDatabase } from './database.mjs';
import { cesVersion } from '../dist/assets/js/events/ces2027/request.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const path = '/admin/event-changes';
const source = 'https://example.org/ces-review-fixture';
const checked = '2026-12-14';
const fixtureCount = 64;
const directoryOnlyId = 'operator-fixture-directory-only';
const profileLink = id => 'https://exhibitors.ces.tech/8_0/exhibitor/exhibitor-details.cfm?exhid=' + id;

async function checkout(parent, name, role, price, withdraw) {
  const release = join(parent, name);
  mkdirSync(release);
  for (const item of ['dist', 'outputs', 'scripts', 'server', 'src', 'package.json'])
    cpSync(join(root, item), join(release, item), { recursive: true });

  const indexPath = join(release, 'outputs/CES-데이터-색인.json');
  const index = JSON.parse(readFileSync(indexPath, 'utf8'));
  const dataset = (id) => index.datasets.find((d) => d.id === id);
  const file = (id) => join(release, 'outputs', dataset(id).file);
  const read = (id) => JSON.parse(readFileSync(file(id), 'utf8'));
  const write = (id, value) => writeFileSync(file(id), JSON.stringify(value));
  const directory = read('directory');
  const evidence = read('company_evidence_2027');
  const mapped = read('mapped_booths');
  const existing = new Set(directory.exhibitors.map(row => row.exhibitor_id));
  const reviewedIds = evidence.companies
    .filter(row => existing.has(row.exhibitor_id) && !row.directory_only)
    .map(row => row.exhibitor_id);
  const fixtures = [];
  for (let i = 0; i < fixtureCount; i++) {
    const id = 'operator-fixture-reviewed-' + i;
    assert.ok(!existing.has(id));
    const company = '운영 검수용 가상 기업 ' + i;
    directory.exhibitors.push({ exhibitor_id: id, official_name: company, categories: [] });
    evidence.companies.push({
      exhibitor_id: id, directory_url: profileLink(id),
      checked_at: checked, product_or_role: { text: '규모 검수용 근거', source, section: '가상 기업' },
    });
    fixtures.push(id);
  }
  // A mapped exhibitor with only an official category must have a booth row.
  // It must never become editable product evidence or a trade role.
  const directoryName = '명부 탐색 전용 가상 기업';
  assert.ok(!existing.has(directoryOnlyId));
  const usedBooths = new Set(mapped.assignments.map(row => row.location));
  let boothNumber = 90000;
  while (usedBooths.has(String(boothNumber))) boothNumber++;
  directory.exhibitors.push({ exhibitor_id: directoryOnlyId, official_name: directoryName, categories: ['1|215'] });
  mapped.assignments.push({
    exhibitor_id: directoryOnlyId, name: directoryName, location: String(boothNumber),
    map_area: 'LVCC, West Hall and Diamond Lot',
    map_url: 'https://exhibitors.ces.tech/8_0/floorplan/?hallID=NN&level=1',
    detail_url: profileLink(directoryOnlyId), status: '배정 및 같은 도면에서 동일 번호 확인',
  });
  dataset('directory').count = directory.exhibitors.length;
  dataset('mapped_booths').count = mapped.assignments.length;
  dataset('company_evidence_2027').count = evidence.companies.length;
  const target = evidence.companies.find((c) => c.exhibitor_id === role.target.id);
  if (withdraw) {
    target.reviewed_capabilities.splice(role.target.index, 1);
    const prices = read('pass_prices');
    const tier = prices.public_prices.find((r) => r.through === price.target.id);
    Object.assign(tier, { [price.target.field]: 371, source, checked, section: '가상 정가표' });
    write('pass_prices', prices);
  } else {
    // The claim remains even if another researcher reorders the ledger.
    target.reviewed_capabilities.reverse();
  }
  writeFileSync(indexPath, JSON.stringify(index));
  write('directory', directory);
  write('company_evidence_2027', evidence);
  write('mapped_booths', mapped);
  try {
    execFileSync(process.execPath, ['scripts/refresh-ces.mjs'], { cwd: release, timeout: 15000, stdio: 'pipe' });
  } catch {
    assert.fail('가상 원장을 생성하지 못했습니다.');
  }
  for (const name of ['pass', 'program', 'visit', 'company', 'movement']) {
    const target = 'events/ces2027/' + name + 'Facts';
    const text = readFileSync(join(release, 'src', target + '.ts'), 'utf8');
    writeFileSync(join(release, 'dist/assets/js', target + '.js'), stripTypeScriptTypes(text));
  }
  const versionFile = join(release, 'dist/assets/js/events/ces2027/request.js');
  const versionSource = readFileSync(versionFile, 'utf8');
  writeFileSync(versionFile, versionSource.replace(cesVersion.ledger, 'operator-fixture-' + name));
  const { createApi } = await import(pathToFileURL(join(release, 'server/api.mjs')).href);
  return { createApi, reviewedIds, fixtures };
}

test('기업 근거를 일괄 반영할 때 승인 항목과 과거 상담본을 검증합니다', { timeout: 90000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'ces-rollout-'));
  const directory = join(temp, 'db');
  const db = openDatabase(directory);
  const mail = {
    messages: new Map(),
    send(m) { this.messages.set(m.id, m.body); },
    expire(id) { this.messages.delete(id); },
  };
  let api = createApi(directory, mail);
  const server = createServer((req, res) => api.handle(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await api.close();
    db.close();
    rmSync(temp, { recursive: true, force: true });
  });
  async function activate(release) {
    const { createApi: next, reviewedIds, fixtures } = await release;
    await api.close();
    api = next(directory, mail);
    return { reviewedIds, fixtures };
  }
  async function login(name, roles) {
    const email = name + '@example.org';
    const portal = roles ? 'operator' : 'customer';
    const password = randomUUID();
    if (roles) {
      await changeStaff(db, email, password);
      setRoles(db, email, roles);
    }
    let cookie = '';
    const request = async (path, body, status = 200) => {
      const response = await fetch(origin + '/api/v1' + path, {
        method: body ? 'POST' : 'GET',
        // Fixture releases run synchronous generation between HTTP requests. Avoid stale idle sockets.
        headers: { origin, cookie, connection: 'close', 'content-type': 'application/json', 'idempotency-key': randomUUID() },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15000),
      });
      assert.equal(response.status, status, path.replace(/[a-f0-9-]{36}/g, ':id'));
      if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
      return response.json();
    };
    const { challengeId } = await request('/auth/otp', { email, portal });
    const code = mail.messages.get('login-' + challengeId)?.match(/\d{8}/)?.[0];
    assert.ok(Boolean(code), '가상 인증 메일이 필요합니다.');
    await request('/auth/verify', { challengeId, portal, code, ...(roles ? { password } : {}) });
    return request;
  }

  const user = await login('review-customer');
  const editor = await login('review-editor', ['data']);
  const reviewer = await login('review-approver', ['data', 'review', 'assign']);
  const business = { id: randomUUID(), sector: 'S04', item: 'P028', roles: ['R03'] };
  const { id } = await user('/applications', {
    consent: true, editionId: 'ces-2027', expectedRevision: 0, profile: {
      email: 'review-customer@example.org', company: '가상 고객 기업', person: '가상 담당자', job: '연구개발·기술',
      stage: '고객 실증', website: '', overseas: '', memo: '',
      position: '연구개발팀', customerGroups: ['기업'],
      businesses: [{ ...business, related: [], otherItems: [], production: '', description: '차량용 센서' }],
    },
  });
  const approve = (reason) => ({ decision: 'approved', reason });
  await reviewer('/admin/applications/' + id + '/decisions', {
    decision: 'approved', fields: [], customerMessage: '', expectedRevision: 1,
  });
  const plan = {
    applicationId: id, version: 1, optionId: 'standard', request: {
      requestId: randomUUID(), registrationDate: checked, heldPass: 'none', version: cesVersion,
      visitDays: [{ date: '2027-01-07' }],
      primary: { goal: 'validate', products: ['vehicle-sensor'], businessId: business.id,
        business: { sector: business.sector, item: business.item, roles: business.roles } },
    },
  };
  const saved = await user('/plans', plan);
  const consultation = await user('/consultations', {
    planId: saved.id, request: '가상 상담', sharePlan: true, investment: false,
  });
  const casePath = '/admin/consultations/' + consultation.id;
  const oldPlan = (await reviewer(casePath)).consultation.plan;
  assert.equal(oldPlan.stops.some((s) => s.activityId === 'booth-dspace'), true);
  assert.equal(oldPlan.price.confirmedUpper, 350);
  const originalStop = oldPlan.stops.find((stop) => stop.activityId === 'booth-dspace');
  const claim = originalStop.evidence.find((entry) => entry.goal === 'validate');
  assert.ok(claim?.source.text && claim.source.section && claim.source.checked && claim.source.source);
  assert.ok(originalStop.sources.length > 0);

  const { rows, version } = await editor(path);
  const role = rows.find((r) => r.target.kind === 'role' && r.name === 'dSPACE' && r.detail.includes('차량용 센서'));
  const price = rows.find((r) => r.target.kind === 'price' && r.before === '350');
  async function change(material, details) {
    const body = { key: material.key, version, source, checked, reason: '가상 변경 신청', ...details };
    const preview = await editor(path + '/preview', body);
    const { id } = await editor(path, { ...body, previewId: preview.previewId });
    const endpoint = path + '/' + id;
    await editor(endpoint + '/decision', approve('가상 검토'), 403);
    await reviewer(endpoint + '/decision', approve('가상 검토'));
    await reviewer(endpoint + '/verify', {}, 409);
    return { id, endpoint, preview };
  }
  const roleChange = await change(role, { action: 'withdraw', section: '가상 거래 역할' });
  const priceChange = await change(price, { action: 'edit', after: '371.00', section: '가상 정가표' });
  assert.deepEqual(roleChange.preview.impact, { count: 1, earlier: 0 });
  assert.ok(!roleChange.preview.comparison.after.activities.includes('booth-dspace'));

  const expected = await activate(checkout(temp, 'unrelated', role, price, false));
  const expanded = await editor(path);
  const companyIds = (rows) => rows.filter(r => r.target.kind === 'company').map(r => r.target.id).sort();
  const assertExpansion = ({ rows }, { reviewedIds, fixtures }) => {
    assert.equal(fixtures.length, fixtureCount);
    assert.deepEqual(companyIds(rows), [...reviewedIds, ...fixtures].sort());
    assert.deepEqual(
      rows.filter(row => row.target.id === directoryOnlyId).map(row => row.target.kind),
      ['booth'],
    );
    const added = rows.filter(row => row.target.kind === 'company' && fixtures.includes(row.target.id));
    assert.ok(added.every(row => row.before === '규모 검수용 근거' && row.source === source));
  };
  assert.deepEqual(companyIds(rows), expected.reviewedIds.sort());
  assertExpansion(expanded, expected);
  for (const change of [roleChange, priceChange]) {
    assert.equal(expanded.changes.find((c) => c.id === change.id).canVerify, false);
    await reviewer(change.endpoint + '/verify', {}, 409);
  }

  const bundled = await activate(checkout(temp, 'bundled', role, price, true));
  const released = await editor(path);
  assertExpansion(released, bundled);
  for (const change of [roleChange, priceChange]) {
    assert.notEqual(released.version.snapshot, change.preview.comparison.after.snapshot);
    assert.equal(released.changes.find((c) => c.id === change.id).canVerify, true);
    await reviewer(change.endpoint + '/verify', {});
    await reviewer(change.endpoint + '/verify', {}, 409);
  }
  await user('/plans', { ...plan, request: { ...plan.request, requestId: randomUUID() } }, 422);
  const { planCesRequest } = await import(
    pathToFileURL(join(temp, 'bundled/dist/assets/js/events/ces2027/firstPlan.js')).href
  );
  const recalculated = planCesRequest({ ...plan.request, version: released.version });
  assert.equal(recalculated.goals.some((g) => g.direct.some((m) => m.company.id === role.target.id)), false);
  const fresh = await user('/plans', {
    ...plan, request: {
      ...plan.request, version: released.version, requestId: randomUUID(),
      visitDays: [{ date: '2027-01-06' }], mode: 'manual',
      targets: [{ kind: 'session', priority: 'must', refId: 'CES27-8176850d9f6fa016' }],
    },
  });
  const history = (await user('/plans')).plans;
  assert.equal(history.length, 2);
  const newPlan = history.find((p) => p.id === fresh.id);
  assert.equal(newPlan.price.confirmedUpper, 371);
  assert.equal(newPlan.review, true);
  assert.equal(newPlan.stops.some((s) => s.activityId === 'booth-dspace'), false);
  assert.deepEqual(newPlan.release, released.version);
  const verified = (await editor(path)).changes.find((c) => c.id === roleChange.id);
  assert.equal(verified.state, 'verified');
  assert.deepEqual(verified.impact, { count: 1, earlier: 1 });
  assert.deepEqual((await reviewer(casePath)).consultation.plan, oldPlan);
  const reopened = history.find((record) => record.id === saved.id);
  assert.deepEqual(reopened.stops, oldPlan.stops);
  const updated = await editor(path + '/preview', {
    key: price.key, version: released.version, action: 'edit', after: '372',
    source, section: '가상 정가표', checked, reason: '기업 근거 일괄 반영 후속 변경 검수',
  });
  assert.equal(updated.comparison.before.snapshot, released.version.snapshot);
  assert.notEqual(updated.comparison.after.snapshot, released.version.snapshot);
  assert.equal(updated.comparison.before.price, null, '역할 철회 후 예시 의뢰에 배정할 일정이 없습니다.');
  assert.deepEqual(updated.impact, { count: 1, earlier: 1 });
});
