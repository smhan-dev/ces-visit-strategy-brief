import { strict as assert } from 'node:assert';
import { createRequire } from 'node:module';
import { mkdtempSync, readdirSync, readFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApi } from '../server/api.mjs';
import { changeStaff, setRoles } from '../server/auth.mjs';
import { openDatabase } from '../server/database.mjs';
import { startServer } from './serve.mjs';
import { cesVersion } from '../dist/assets/js/events/ces2027/request.js';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
const directory = mkdtempSync(join(tmpdir(), 'operator-e2e-'));
const staff = 'reviewer@example.org',
  password = randomUUID();
const db = openDatabase(directory);
await changeStaff(db, staff, password);
setRoles(db, staff, ['review', 'consult', 'assign', 'invest', 'data']);
const consultant = 'consultant@example.org';
await changeStaff(db, consultant, password);
setRoles(db, consultant, ['consult']);
const approver = 'approver@example.org';
await changeStaff(db, approver, password);
setRoles(db, approver, ['data']);
db.close();
const api = createApi(directory, undefined, '', 'https://example.org/privacy');
const server = await startServer(0, '127.0.0.1', api);
const address = 'http://127.0.0.1:' + server.address().port;
const inbox = join(directory, 'mail');
const errors = [];
const click = (p, label) => p.getByRole('button', { name: label, exact: true }).click();

async function open(width, path) {
  const context = await browser.newContext({ viewport: { width, height: 890 }, hasTouch: width < 500 });
  const page = await context.newPage();
  page.setDefaultTimeout(4500);
  page.on('pageerror', () => errors.push('pageerror'));
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto(address + path);
  return page;
}

async function checkEmailChange(page, width, admin) {
  const email = page.getByLabel('업무 이메일');
  const code = page.getByLabel('인증번호 8자리');
  await email.fill('before-' + width + '@example.org');
  await click(page, '인증번호 받기');
  await code.fill('123');
  if (admin) await page.getByLabel('운영자 비밀번호').fill('fixture');
  assert.ok(await email.isEditable());
  await email.fill('after-' + width + '@example.org');
  assert.equal(await code.count(), 0);
  assert.ok(await email.evaluate(input => input === document.activeElement));
  await click(page, '인증번호 받기');
  assert.equal(await code.inputValue(), '');
  if (admin) assert.equal(await page.getByLabel('운영자 비밀번호').inputValue(), '');
  await code.fill('123');
  await click(page, '인증번호 다시 받기');
  assert.equal(await code.inputValue(), '');
  await email.clear();
}

async function login(page, email, admin = false) {
  await page.getByLabel('업무 이메일').fill(email);
  await click(page, '인증번호 받기');
  await page.getByLabel('인증번호 8자리').waitFor();
  const filename = readdirSync(inbox).find(
    (name) => name.startsWith('login-') && readFileSync(join(inbox, name), 'utf8').includes(email),
  );
  assert.ok(filename, '로컬 인증 메일이 있어야 합니다.');
  const proof = readFileSync(join(inbox, filename), 'utf8').match(/인증번호 (\d{8})/);
  assert.ok(proof);
  await page.getByLabel('인증번호 8자리').fill(proof[1]);
  if (admin) await page.getByLabel('운영자 비밀번호').fill(password);
  await click(page, admin ? '운영자 로그인' : '신청 내역 확인');
}

async function check(page, step) {
  await page.evaluate(() => document.fonts.ready);
  assert.doesNotMatch(await page.locator('main').innerText(), /로컬 검수|가상 승인|승인 후 화면 체험|승인 미리보기|예시 상담 접수/);
  const width = page.viewportSize().width;
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    step + ' 화면 넘침',
  );
  if (process.env.OP_CAPTURE === '1') {
    mkdirSync('artifacts/operator', { recursive: true });
    await page.screenshot({ path: 'artifacts/operator/' + width + '-' + step + '.png', fullPage: true });
  }
}

async function checkSharedEvidence(root) {
  const stop = root.locator('.shared-stops > li').filter({ hasText: 'dSPACE' });
  const evidence = stop.locator('.shared-evidence');
  await evidence.getByText('방문 근거 및 출처', { exact: true }).click();
  assert.ok((await evidence.locator('.shared-proof p').first().textContent()).trim());
  assert.ok((await evidence.getByText(/확인일/).count()) >= 2);
  for (const link of await evidence.locator('a').all()) {
    const href = new URL(await link.getAttribute('href'));
    assert.equal(href.protocol, 'https:');
    assert.equal(href.username + href.password, '');
    assert.equal(await link.getAttribute('rel'), 'noopener noreferrer');
  }
  assert.ok((await evidence.locator('a').count()) >= 2);
}

async function checkSharedExternal(customer, team) {
  async function request(route, data) {
    const response = data
      ? await customer.request.post(address + '/api/v1' + route, { headers: { origin: address }, data })
      : await customer.request.get(address + '/api/v1' + route);
    assert.equal(response.status(), 200, route);
    return response.json();
  }
  const { applicationId, version, profile } = await request('/access');
  const { id, sector, item, roles } = profile.businesses[0];
  const festival = 'CES27-2365a195cf12e640';
  async function saved(request) {
    return requestPlan({
      requestId: randomUUID(),
      version: cesVersion,
      registrationDate: '2026-12-14',
      visitDays: [{ date: '2027-01-07', availEnd: '22:00' }],
      heldPass: 'none',
      primary: { goal: 'validate', businessId: id, business: { sector, item, roles } },
      targets: [{ kind: 'session', priority: 'nice', refId: festival }],
      ...request,
    });
  }
  const requestPlan = (survey) => request('/plans', { applicationId, version, optionId: 'standard', request: survey });
  const { id: planId } = await saved({ confirmedAccess: [festival] });
  await customer.goto(address + '/consult?plan=' + planId);
  const customerRecord = customer.locator('.history-entry[open] .shared-record');
  const verifyCost = async (root) => {
    const costs = root.locator('.shared-external');
    await costs.getByText('별도 티켓 $100', { exact: true }).waitFor();
    await costs.getByText('주최자 승인 확보로 입력', { exact: true }).waitFor();
    await costs.getByText('저장 일정 밖의 요청 · 외부 행사 합산에 포함', { exact: true }).waitFor();
    assert.match(await costs.locator('.shared-external-total').innerText(), /\$450/);
    assert.ok((await costs.locator('a').count()) > 0);
  };
  await customer.getByText('BNP와 공유할 방문안 확인', { exact: true }).first().click();
  await verifyCost(customerRecord);
  await check(customer, 'external-ticket');

  const { id: caseId } = await request('/consultations', {
    planId, request: '외부 행사 상담 공유 확인', sharePlan: true, investment: false,
  });
  await team.goto(address + '/operator/consultations?id=' + caseId);
  await team.getByText('접수 당시 공유한 방문안').click();
  await verifyCost(team.locator('.shared-record'));
  await check(team, 'external-ticket-staff');

  const snapshot = (await request('/plans')).plans.find((record) => record.id === planId);
  const rendered = await customer.evaluate(async (record) => {
    const { planRecord } = await import('/assets/js/ui/customerHistory.js');
    const { externalTickets: _tickets, withExternal: _total, externalConflicts: _conflicts, release: _release, ...rest } = record;
    const legacy = planRecord({
      ...rest, stops: rest.stops.map(({ evidence, sources, checked, ...stop }) => stop),
    });
    const unsafe = planRecord({
      ...rest,
      stops: [{
        ...rest.stops[0],
        sources: [{ label: '비공개 주소', url: 'https://fixture-user:fixture-pass@example.org/' }],
        evidence: [{ source: { section: '비활성 주소', text: '저장 당시 근거', source: 'data:text/plain,fixture' } }],
      }],
    });
    return {
      legacyText: legacy.textContent,
      legacyLinks: legacy.querySelectorAll('a').length,
      unsafeLinks: unsafe.querySelectorAll('a').length,
      unsafeText: unsafe.textContent,
    };
  }, snapshot);
  assert.match(rendered.legacyText, /\$350/);
  assert.doesNotMatch(rendered.legacyText, /\$450/);
  assert.equal(rendered.legacyLinks, 0);
  assert.equal(rendered.unsafeLinks, 0);
  assert.match(rendered.unsafeText, /주소 확인 필요/);

  const { id: ownedId } = await saved({
    confirmedAccess: [festival], ownedTickets: [festival],
    externalWindows: [{ activityId: festival, start: '13:00', end: '14:00' }],
  });
  await customer.goto(address + '/consult?plan=' + ownedId);
  await customer.locator('.history-entry[open] .shared-preview > summary').click();
  await customerRecord.getByText('기구매 · 추가 입장비 $0', { exact: true }).waitFor();
  await customerRecord.getByText('저장 일정에 포함', { exact: true }).waitFor();
  assert.equal(await customerRecord.locator('.shared-external-total').count(), 0);

  const { id: conflictId } = await saved({
    mode: 'manual',
    targets: [
      { kind: 'session', priority: 'must', refId: 'CES27-4bf36f3305955d0a' },
      { kind: 'session', priority: 'nice', refId: festival },
    ],
  });
  await customer.goto(address + '/consult?plan=' + conflictId);
  await customer.locator('.history-entry[open] .shared-preview > summary').click();
  await customerRecord.getByText('주최자 승인 확인 필요', { exact: true }).waitFor();
  await customerRecord.getByText(/일정 충돌로 합산 제외/).waitFor();
  assert.equal(await customerRecord.locator('.shared-external-total').count(), 0);
}

// A direct choice can be priced even when it does not meet the customer's primary goal.
async function checkManualReview(customer, team, company) {
  await customer.goto(address + '/brief');
  // Start the presentation-only scenario without the booth deliberately added in the previous one.
  await customer.getByText('직접 선택한 활동 1건').click();
  await click(customer, '직접 선택 해제');
  await customer.locator('[name=days][value="2027-01-06"]').check();
  await customer.locator('[name=days][value="2027-01-07"]').uncheck();
  await click(customer, '입력 내용 확인');
  await click(customer, '방문안 다시 계산');
  await customer.getByRole('link', { name: '기업·활동 수정' }).click();
  await customer.getByLabel('방문지 검색').fill('Disposable Car');
  await customer.locator('#pick-session-ey-disposable-car').selectOption('must');
  await customer.locator('[name=manual][value=only]').check();
  await click(customer, '방문안 다시 계산');
  await customer.locator('.verdict-kicker').filter({ hasText: '주목적 미충족' }).waitFor();
  assert.equal(await customer.getByRole('button', { name: '이 방문안 선택' }).count(), 0);
  await click(customer, '검토안 자세히 보기');
  await customer.getByRole('heading', { name: '검토 방문안', exact: true }).waitFor();
  await customer.reload();
  await customer.getByRole('heading', { name: '검토 방문안', exact: true }).waitFor();
  assert.equal(await customer.locator('.stepper [aria-current]').textContent(), '검토 방문안');
  assert.match(await customer.locator('.final-cover').innerText(), /\$350/);
  await check(customer, 'manual-review');
  await click(customer, '상담 신청');
  const submission = customer.locator('.history-entry[open]');
  const verifyRecord = async (root) => {
    await root.locator('.shared-record h3').filter({ hasText: '검토 방문안' }).waitFor();
    assert.match(await root.locator('.shared-record').innerText(), /\$350/);
    assert.match(await root.locator('.shared-stops').innerText(), /Disposable Car/);
    assert.equal(await root.locator('.shared-stops li').count(), 1);
  };
  await submission.locator('.shared-preview > summary').click();
  await verifyRecord(submission);
  assert.equal(await submission.getByLabel(/투자팀에/).isChecked(), false);
  await submission.getByLabel('요청 사항', { exact: true }).fill('검증 파트너 방문 추가 문의');
  await submission.getByLabel(/상담을 위해/).check();
  await submission.getByRole('button', { name: '상담 신청 제출' }).click();
  await submission.locator('.case-receipt').waitFor();
  await customer.reload();
  await submission.locator('.shared-preview > summary').click();
  await verifyRecord(submission);
  const earlier = customer.locator('.history-entry:not([open])');
  assert.match(await earlier.locator('.shared-record h3').textContent(), /최종 방문안/);
  assert.match(await earlier.locator('.shared-stops').textContent(), /dSPACE/);

  await team.getByRole('link', { name: '상담 접수함' }).click();
  await team.locator('.queue-list button').filter({ hasText: company }).filter({ hasText: '신규 접수' }).click();
  await team.getByText('접수 당시 공유한 방문안').click();
  await verifyRecord(team);

  // Reset only the current application draft. Both submissions must remain available.
  await customer.goto(address + '/brief');
  await click(customer, '입력 지우기');
  await click(customer, '지우기');
  await customer.getByText('입력을 지웠습니다.').waitFor();
  assert.equal(await customer.locator('[name=days]:checked').count(), 0);
  await customer.goto(address + '/consult');
  await customer.locator('.history-entry[open] .case-receipt').waitFor();
  assert.equal(await customer.locator('.case-receipt').count(), 2);
}
try {
  for (const width of [1440, 390, 320]) {
    const company = '검증기업 ' + width;
    const email = 'fixture' + width + '@example.org';
    const customer = await open(width, '/apply');
    const team = await open(width, '/operator');
    await customer.getByLabel('업무 이메일').waitFor();
    await check(customer, 'login');
    await checkEmailChange(customer, width, false);
    await checkEmailChange(team, width, true);
    assert.equal(await customer.getByRole('link', { name: '개인정보 처리방침' }).getAttribute('href'), 'https://example.org/privacy');
    await login(customer, email);
    await customer.locator('#apply-company').fill(company);
    await customer.locator('#apply-person').fill('김예시');
    assert.ok((await customer.locator('#apply-email').getAttribute('readonly')) !== null);
    await customer.locator('#apply-job').selectOption('연구개발·기술');
    await customer.locator('#apply-position').fill('기술팀장');
    await click(customer, '기업 특성 입력');
    await customer.locator('#description-0').fill('차량용 센서 기술을 개발합니다.');
    await customer.locator('[name=customerGroups][value=기업]').check();
    await customer.locator('#sector-0').selectOption('S04');
    await customer.locator('[name=roles-0][value=R03]').check();
    await customer.locator('[name=item-0][value=P028]').check();
    await customer.locator('#stage').selectOption('고객 실증');
    await click(customer, '신청 내용 확인');
    await customer.reload();
    await customer.getByRole('button', { name: '이용 신청 제출' }).waitFor();
    await check(customer, 'review');
    await click(customer,'이용 신청 제출');
    await customer.getByText('신청하려면 개인정보 수집·이용 안내에 동의하십시오.').waitFor();
    await customer.locator('#privacy-consent').check();
    await customer.context().setOffline(true);
    await click(customer, '이용 신청 제출');
    await customer.getByText(/서버 응답을 확인하지 못했습니다/).waitFor();
    assert.equal(await customer.getByRole('heading', { name: '검토 중', exact: true }).count(), 0);
    await customer.context().setOffline(false);
    await click(customer, '이용 신청 제출');
    await customer.getByRole('heading', { name: '검토 중', exact: true }).waitFor();
    assert.equal(await customer.getByText('승인 후 화면 체험').count(), 0);
    await customer.goto(address + '/brief');
    await customer.getByRole('heading', { name: '검토 중', exact: true }).waitFor();
    await check(customer, 'pending');
    assert.equal((await customer.request.get(address + '/api/v1/access')).status(), 403);
    assert.equal((await customer.request.get(address + '/api/v1/admin/applications')).status(), 401);
    await customer.goto(address + '/visit-example');
    await customer.locator('.proposal-verdict').waitFor();
    await customer.goto(address + '/purpose');
    await customer.getByRole('heading', { name: '검토 중', exact: true }).waitFor();
    await login(team, staff, true);
    await team.locator('.queue-list').waitFor();
    await team.getByLabel('신청 검색').fill(company);
    await check(team, 'list');
    await team.locator('.queue-list button').filter({ hasText: company }).click();
    await team.getByText('신규 신청', { exact: true }).last().waitFor();
    await team.getByLabel('처리 상태').selectOption('revise');
    await team.getByLabel('신청자', { exact: true }).check();
    await team.getByLabel('고객 안내').fill('이름을 다시 확인하십시오.');
    await check(team, 'decision');
    await click(team, '처리 결과 저장');
    await team.getByText('고객이 보완 내용을 다시 제출하면 검토할 수 있습니다.').waitFor();
    await customer.reload();
    await customer.getByRole('button', { name: '보완하기', exact: true }).waitFor();
    await check(customer, 'revise');
    await click(customer, '보완하기');
    await customer.locator('#apply-person').fill('박예시');
    await click(customer, '기업 특성 입력');
    await click(customer, '신청 내용 확인');
    await customer.locator('#privacy-consent').check();
    await click(customer, '수정 내용 제출');
    await customer.getByRole('heading', { name: '검토 중', exact: true }).waitFor();
    await team.reload();
    await team.locator('.queue-list button').filter({ hasText: company }).click();
    await team.getByText('지난 보완 요청 · 신청자').waitFor();
    await team.getByText('이전 신청서 · 1차').click();
    await team.getByText('김예시', { exact: true }).waitFor();
    await team.getByLabel('처리 상태').selectOption('approved');
    await click(team, '처리 결과 저장');
    await team.getByText('처리가 완료되었습니다.').waitFor();
    await check(team, 'approved');
    await click(customer, '신청 상태 새로고침');
    await customer.getByRole('button', { name: '방문 목적 입력', exact: true }).waitFor();
    if (width < 500) {
      await click(team, '목록으로');
      assert.equal(await team.getByLabel('신청 검색').inputValue(), '');
      await team.getByLabel('진행 상태').selectOption('approved');
      await team.locator('.queue-list button').filter({ hasText: company }).click();
      await click(team, '목록으로');
      assert.equal(await team.getByLabel('진행 상태').inputValue(), 'approved');
    }
    const returning = await open(width, '/apply');
    await login(returning, email);
    await returning.getByRole('button', { name: '방문 목적 입력', exact: true }).waitFor();
    await check(returning, 'customer-approved');
    await click(returning, '방문 목적 입력');
    await returning.locator('[name=goal-0][value=verify]').check();
    await returning.locator('#visit-note').fill('주행 환경별 시험 방법 비교');
    await click(returning, '다음 단계 · 방문 조건');
    await returning.goto(address + '/program');
    await returning.reload();
    await returning.locator('#program-date').selectOption('2027-01-07');
    const session = returning.locator('.program-results article').first();
    const title = await session.locator('h3').innerText();
    await session.locator('button').click();
    await returning.getByText('직접 선택한 활동 1건').click();
    await returning.getByText(title, { exact: true }).waitFor();
    await click(returning, '직접 선택 해제');
    await returning.locator('[name=days][value="2027-01-07"]').check();
    await returning.locator('[name=held][value=none]').check();
    await returning.locator('#party-size').fill('2');
    await returning.locator('#first-visit').selectOption('yes');
    await returning.locator('.visit-extra summary').click();
    await returning.locator('#lodging').fill('숙소 정보 테스트');
    await click(returning, '입력 내용 확인');
    await click(returning, '추천 방문안 보기');
    await returning.locator('.proposal-verdict h1').waitFor();
    assert.match(await returning.locator('.proposal-verdict h1').innerText(), /산업·기술 탐색|dSPACE/);
    assert.equal(await returning.locator('.pc-stop[data-activity-id="booth-dspace"]').count(), 1);
    assert.equal(await returning.locator('[data-course="industry"]').getAttribute('aria-pressed'), 'true');
    await returning.goto(address + '/booths');
    await returning.locator('#pick-booth-dspace').selectOption('nice');
    await click(returning, '방문안 다시 계산');
    assert.equal(await returning.locator('[data-course="direct"]').getAttribute('aria-pressed'), 'true');
    await returning.context().setOffline(true);
    await click(returning, '이 방문안 선택');
    await returning.getByText(/서버 응답을 확인하지 못했습니다/).waitFor();
    assert.equal(new URL(returning.url()).pathname, '/recommend');
    await returning.context().setOffline(false);
    await click(returning, '이 방문안 선택');
    await returning.getByRole('heading', { name: '최종 방문안', exact: true }).waitFor();
    assert.equal(await returning.locator('.stepper [aria-current]').textContent(), '최종 방문안');
    assert.match(await returning.locator('.final-cover').innerText(), /\$350/);
    await customer.goto(address + '/plan');
    await customer.getByRole('heading',{name:'저장한 방문안',exact:true}).waitFor();
    assert.match(await customer.locator('.shared-stops').innerText(), /dSPACE/);
    await click(returning, '상담 신청');
    await check(returning, 'consult-form');
    await returning.getByText('BNP와 공유할 방문안 확인', { exact: true }).click();
    await returning.locator('.shared-stops').waitFor();
    assert.match(await returning.locator('.shared-record h3').innerText(), /최종 방문안/);
    assert.match(await returning.locator('.shared-stops').innerText(), /dSPACE/);
    await checkSharedEvidence(returning.locator('.shared-record'));
    await returning.locator('.shared-record summary').filter({ hasText:'참관 요청 및 기존 일정' }).click();
    assert.match(await returning.locator('.shared-record').innerText(),/주행 환경별 시험 방법 비교/);
    await check(returning, 'share');
    await returning.getByLabel('미팅 준비', { exact: true }).check();
    assert.equal(await returning.getByLabel(/투자팀에/).isChecked(), false);
    await returning.getByLabel('요청 사항', { exact: true }).fill('차량 센서 검증 준비');
    await returning.getByLabel(/상담을 위해/).check();
    await returning.getByLabel(/투자팀에/).check();
    await returning.context().setOffline(true);
    await click(returning, '상담 신청 제출');
    await returning.getByText(/서버 응답을 확인하지 못했습니다/).waitFor();
    assert.equal(await returning.locator('.case-receipt').count(), 0);
    await returning.context().setOffline(false);
    await click(returning, '상담 신청 제출');
    await returning.locator('.case-receipt').waitFor();
    await returning.getByText('투자 검토 요청 접수', { exact: true }).waitFor();
    await check(returning, 'consult-received');
    await click(team, '새로고침');
    await team.clock.install();
    await team.getByRole('link', { name: /새 상담 [0-9]+건 확인/ }).click();
    await team.locator('.queue-list button').filter({ hasText: company }).click();
    await team.getByText('접수 당시 공유한 방문안').click();
    assert.match(await team.locator('.shared-record h3').innerText(), /최종 방문안/);
    assert.match(await team.locator('.shared-stops').innerText(), /dSPACE/);
    await checkSharedEvidence(team.locator('.shared-record'));
    await team.locator('.shared-record summary').filter({ hasText:'참관 요청 및 기존 일정' }).click();
    assert.match(await team.locator('.shared-record').innerText(),/숙소 정보 테스트/);
    await team.getByRole('combobox', { name: '담당자', exact: true }).selectOption({ label: consultant });
    await team.getByRole('combobox', { name: '진행 단계', exact: true }).selectOption('reviewing');
    await team.locator('.queue-detail .ops-verbatim').filter({ hasText: '미팅 준비' }).first().waitFor();
    await team.getByLabel('후속 업무', { exact: true }).fill('방문 기업 관련 후속 메일 준비');
    await team.getByLabel('예정일 · 한국 시각').fill('2026-12-01');
    await team.getByLabel('상담 내부 메모').fill('검증 준비 내부 기록');
    const refreshed = team.waitForResponse(response => response.url().endsWith('/api/v1/admin/consultations'));
    await team.clock.fastForward(61000);
    assert.equal((await refreshed).status(), 200);
    assert.equal(await team.getByLabel('상담 내부 메모').inputValue(), '검증 준비 내부 기록');
    // An expired sign-in returns to the login screen. The unsaved input must survive it.
    const sessions = openDatabase(directory);
    const active = sessions.prepare("SELECT * FROM sessions WHERE portal='operator'").all();
    sessions.exec("UPDATE sessions SET expires=1 WHERE portal='operator'");
    await team.clock.fastForward(61000);
    await team.getByRole('heading', { name: '운영자 로그인', exact: true }).waitFor();
    for (const row of active) sessions.prepare('INSERT OR REPLACE INTO sessions(digest,user_id,portal,expires) VALUES(?,?,?,?)').run(row.digest, row.user_id, row.portal, row.expires);
    sessions.close();
    await team.reload();
    await team.getByText('저장하지 않은 입력을 불러왔습니다. 확인한 뒤 저장하십시오.').waitFor();
    assert.equal(await team.getByLabel('상담 내부 메모').inputValue(), '검증 준비 내부 기록');
    assert.equal(await team.getByLabel('후속 업무', { exact: true }).inputValue(), '방문 기업 관련 후속 메일 준비');
    assert.equal(await team.getByRole('combobox', { name: '진행 단계', exact: true }).inputValue(), 'reviewing');
    await click(team, '처리 내용 저장');
    await team.getByText('처리 이력을 저장했습니다.').waitFor();
    await check(team, 'consultation');
    const assigned = await open(width, '/operator/consultations');
    await login(assigned, consultant, true);
    const assignedRow = assigned.locator('.queue-list button').filter({ hasText: company });
    await assignedRow.click();
    await assigned.locator('.queue-detail a[href^="mailto:"]').filter({ hasText: email }).waitFor();
    assert.equal(await assigned.getByRole('link', { name: '투자 검토' }).count(), 0);
    assert.equal(await assigned.getByRole('link', { name: '이용 신청', exact: true }).count(), 0);
    await assigned.getByLabel('오늘까지 후속 업무').waitFor({ state: 'attached' });
    assert.equal(await assigned.getByLabel('예정일 · 한국 시각').inputValue(), '2026-12-01');
    await assigned.getByLabel('상담 내부 메모').fill('신청자가 공유한 방문안을 검토했습니다.');
    await click(assigned, '처리 내용 저장');
    await assigned.getByText('처리 이력을 저장했습니다.').waitFor();
    await check(assigned, 'assigned-contact');
    await assigned.context().close();
    await team.reload();
    await team.locator('.queue-list button').filter({ hasText: company }).filter({ hasText: '방문 기업 관련 후속 메일 준비' }).click();
    assert.equal(await team.getByLabel('후속 업무', { exact: true }).inputValue(), '방문 기업 관련 후속 메일 준비');
    assert.equal(await team.getByLabel('예정일 · 한국 시각').inputValue(), '2026-12-01');
    assert.equal(await team.getByRole('combobox', { name: '진행 단계', exact: true }).inputValue(), 'reviewing');
    await team.getByRole('link', { name: '기업 이력' }).click();
    await team.locator('.company-ledger summary').filter({ hasText: company }).click();
    const caseLink = team.locator('.company-ledger details[open] a').first();
    const target = await caseLink.getAttribute('href');
    await caseLink.click();
    await team.getByText('접수 당시 공유한 방문안').click();
    assert.equal(new URL(team.url()).search, new URL(target, address).search);
    await team.locator('.shared-record summary').filter({ hasText:'참관 요청 및 기존 일정' }).click();
    assert.match(await team.locator('.shared-record').innerText(), /숙소 정보 테스트/);
    if (width !== 1440) {
      await team.getByRole('link', { name: '기업 이력' }).click();
      await team.locator('.company-ledger summary').filter({ hasText: '검증기업 1440' }).click();
      await team.locator('.company-ledger details[open] a').last().click();
      await team.locator('.queue-detail h2').filter({hasText:'검증기업 1440'}).waitFor();
    }
    await team.getByRole('link', { name: '투자 검토' }).click();
    await team.locator('.queue-list button').filter({ hasText: company }).click();
    await team.getByRole('combobox', { name: '담당자', exact: true }).selectOption({ label: staff });
    await team.getByRole('combobox', { name: '진행 단계', exact: true }).selectOption('reviewing');
    await team.getByLabel('관심도').selectOption('high');
    await team.getByLabel('후속 업무', { exact: true }).fill('기술 자료 검토');
    await team.getByLabel('예정일 · 한국 시각').fill('2027-01-02');
    await team.getByLabel('투자 검토 메모').fill('투자팀 전용 기록 검증');
    await click(team, '처리 내용 저장');
    await team.getByText('처리 이력을 저장했습니다.').waitFor();
    await check(team, 'invest');
    assert.doesNotMatch(await team.locator('main').innerText(),/숙소 정보 테스트|주행 환경별 시험 방법 비교/);
    await returning.reload();
    await returning.getByText('상담 내역 · 검토 중').waitFor();
    assert.doesNotMatch(
      await returning.locator('main').innerText(),
      /투자팀 전용 기록 검증|검증 준비 내부 기록/,
    );
    await click(returning, '투자 검토 요청 철회');
    await returning.getByText('상담 내역 · 검토 중').waitFor();
    await returning.getByText('투자 검토 요청을 철회했습니다.').waitFor();
    const removed = team.waitForResponse(response => response.url().endsWith('/api/v1/admin/investments'));
    await team.clock.fastForward(61000);
    assert.equal((await removed).status(), 200);
    await team.locator('.queue-list button').filter({ hasText: company }).waitFor({ state:'detached' });
    assert.equal(await team.locator('.queue-detail h2').count(), 0);
    await checkManualReview(returning, team, company);
    await returning.goto(address + '/operator');
    await returning.getByRole('heading', { name: '운영자 로그인', exact: true }).waitFor();
    await returning.goto(address + '/apply');
    const secondTab = await returning.context().newPage();
    await secondTab.goto(address + '/consult');
    await secondTab.locator('.history-entry[open] .case-receipt').waitFor();
    assert.equal(await secondTab.locator('.case-receipt').count(), 2);
    if (width === 1440 || width === 390) await checkSharedExternal(returning, team);
    await click(returning, '로그아웃');
    await secondTab.getByText('인증번호 받기', { exact: true }).waitFor({ timeout: 6000 });
    assert.equal(await secondTab.locator('.case-receipt').count(), 0);
    await secondTab.close();
    await returning.getByText('인증번호 받기', { exact: true }).waitFor();
    assert.ok(
      await returning.evaluate(
        () => !Object.keys(sessionStorage).some((k) => /^cesbrief\.v1\.[a-f0-9-]{36}\./.test(k)),
      ),
    );
    for (const page of [customer, team, returning]) await page.context().close();
    console.log(
      width,
      '고객 신청 → 보완 → 재제출 → 승인 → 자동 최종안과 수동 검토안 → 상담 이력 및 투자 철회 확인',
    );
  }
  for (const width of [1440, 390]) {
    const editor = await open(width, '/operator/events');
    const reviewer = await open(width, '/operator/events');
    editor.setDefaultTimeout(15000);
    reviewer.setDefaultTimeout(15000);
    await login(editor, staff, true);
    const price = width === 1440 ? 'Standard' : 'Premium';
    await editor
      .locator('.queue-list button')
      .filter({ hasText: price })
      .filter({ hasText: '2027-01-09' })
      .first()
      .click();
    await editor.getByLabel('변경할 금액 · USD').fill(width === 1440 ? '371' : '1771');
    await editor.getByLabel('공식 출처 주소').fill('https://example.org/fixture');
    await editor.getByLabel('원문 표·쪽·문단').fill('가상 검수 표');
    await editor.getByLabel('확인일').fill('2026-12-14');
    await editor.getByLabel('변경 사유').fill('가격 비교 검수');
    await click(editor, '변경 전후 비교');
    await editor.locator('.event-impact').waitFor({ timeout: 40000 });
    await check(editor, 'event-change');
    await click(editor, '검토 요청 제출');
    await editor.waitForURL('**/operator/events?tab=pending', { timeout: 40000 });
    await editor.getByText('다른 자료 담당자가 승인할 수 있습니다.').waitFor({ state: 'attached' });
    const pending = editor.locator('.queue-list button').filter({ hasText: price });
    await pending.first().click();
    assert.equal(await editor.getByText('변경안 승인').count(), 0);
    await login(reviewer, approver, true);
    await click(reviewer, '검토 대기 1건');
    await reviewer.waitForURL('**/operator/events?tab=pending');
    await reviewer.goBack();
    await reviewer.getByRole('button', {name:'현재 자료', pressed:true}).waitFor();
    await reviewer.goForward();
    await reviewer.locator('.queue-list button').filter({ hasText: price }).first().click();
    await reviewer.getByLabel('처리 사유').fill('별도 계정으로 검수');
    await click(reviewer, '변경안 승인');
    await reviewer.waitForURL('**/operator/events?tab=history');
    await reviewer.locator('.queue-list button').filter({ hasText: price }).first().click();
    await reviewer.getByText('데이터 담당자용 파일 저장').waitFor();
    await check(reviewer, 'event-approved');
    const file = reviewer.waitForEvent('download');
    await click(reviewer, '데이터 담당자용 파일 저장');
    const contents = JSON.parse(readFileSync(await (await file).path(), 'utf8'));
    assert.equal(contents.proposal.after, width === 1440 ? '371' : '1771');
    assert.ok(!JSON.stringify(contents).includes(approver));
    await editor.close();
    await reviewer.close();
    console.log(width, '자료 비교 · 독립 승인 · 인계 파일 확인');
  }
  assert.equal(errors.length, 0);
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
  api.close();
  rmSync(directory, { recursive: true, force: true });
}
