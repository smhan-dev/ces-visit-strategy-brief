import { strict as assert } from 'node:assert';
import { createRequire } from 'node:module';
import { mkdtempSync, readdirSync, readFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApi } from '../server/api.mjs';
import { changeStaff } from '../server/auth.mjs';
import { openDatabase } from '../server/database.mjs';
import { startServer } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
const directory = mkdtempSync(join(tmpdir(), 'operator-e2e-'));
const staff = 'reviewer@example.org',
  password = randomUUID();
const db = openDatabase(directory);
await changeStaff(db, staff, password);
db.close();
const api = createApi(directory);
const server = await startServer(0, '127.0.0.1', api);
const address = 'http://127.0.0.1:' + server.address().port;
const inbox = join(directory, 'mail');
const errors = [];
const click = (p, label) => p.getByRole('button', { name: label, exact: true }).click();

async function open(width, path) {
  const page = await browser.newPage({ viewport: { width, height: 890 }, hasTouch: width < 500 });
  page.setDefaultTimeout(4500);
  page.on('pageerror', () => errors.push('pageerror'));
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto(address + path);
  return page;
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
try {
  for (const width of [1440, 390, 320]) {
    const company = '검증기업 ' + width;
    const email = 'fixture' + width + '@example.org';
    const customer = await open(width, '/apply');
    const team = await open(width, '/operator');
    await customer.getByLabel('업무 이메일').waitFor();
    await check(customer, 'login');
    await login(customer, email);
    await customer.locator('#apply-company').fill(company);
    await customer.locator('#apply-person').fill('김예시');
    assert.ok((await customer.locator('#apply-email').getAttribute('readonly')) !== null);
    await customer.locator('#apply-job').selectOption('연구개발·기술');
    await click(customer, '기업 특성 입력');
    await customer.locator('#sector-0').selectOption('S04');
    await customer.getByText('부품·소재 공급', { exact: true }).first().click();
    await customer.getByText('차량용 센서', { exact: true }).first().click();
    await customer.locator('#stage').selectOption('고객 실증');
    await click(customer, '신청 내용 확인');
    await customer.reload();
    await customer.getByRole('button', { name: '이용 신청 제출' }).waitFor();
    await check(customer, 'review');
    await click(customer, '이용 신청 제출');
    await customer.getByRole('heading', { name: '검토 중', exact: true }).waitFor();
    assert.equal(await customer.getByText('승인 후 화면 체험').count(), 0);
    await customer.goto(address + '/brief');
    await customer.getByRole('heading', { name: '검토 중', exact: true }).waitFor();
    await check(customer, 'pending');
    await login(team, staff, true);
    await team.locator('.queue-list').waitFor();
    await team.getByLabel('신청 검색').fill(company);
    await check(team, 'list');
    await team.locator('.queue-list button').filter({ hasText: company }).click();
    await team.getByLabel('처리 상태').selectOption('revise');
    await team.getByLabel('신청자', { exact: true }).check();
    await team.getByLabel('고객 안내').fill('이름을 다시 확인하십시오.');
    await check(team, 'decision');
    await click(team, '처리 결과 저장');
    await team.getByText('고객이 보완 내용을 다시 제출하면 검토할 수 있습니다.').waitFor();
    await customer.reload();
    await click(customer, '보완하기');
    await customer.locator('#apply-person').fill('박예시');
    await click(customer, '기업 특성 입력');
    await click(customer, '신청 내용 확인');
    await click(customer, '수정 내용 제출');
    await customer.getByRole('heading', { name: '검토 중', exact: true }).waitFor();
    await team.reload();
    await team.locator('.queue-list button').filter({ hasText: company }).click();
    await team.getByText('이전 신청서 · 1차').click();
    await team.getByText('김예시', { exact: true }).waitFor();
    await team.getByLabel('처리 상태').selectOption('approved');
    await click(team, '처리 결과 저장');
    await team.getByText('처리가 완료되었습니다.').waitFor();
    await check(team, 'approved');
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
    await click(returning, '방문 조건 입력');
    await returning.locator('[name=days][value="2027-01-07"]').check();
    await returning.locator('[name=held][value=none]').check();
    await click(returning, '다음 단계 · 방문 목적');
    await returning.getByText('시험·검증·인증', { exact: true }).first().click();
    await click(returning, '추천 방문안 보기');
    await returning.locator('.proposal-verdict h1').waitFor();
    assert.match(await returning.locator('.proposal-verdict h1').innerText(), /dSPACE/);
    await returning.goto(address + '/operator');
    await returning.getByRole('heading', { name: '운영자 로그인', exact: true }).waitFor();
    await returning.goto(address + '/apply');
    await click(returning, '로그아웃');
    await returning.getByText('인증번호 받기', { exact: true }).waitFor();
    for (const page of [customer, team, returning]) await page.close();
    console.log(width, '고객 신청 → 별도 담당자 보완 → 재제출 → 승인 → 새 브라우저 로그인 및 추천 확인');
  }
  assert.equal(errors.length, 0);
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
  api.close();
  rmSync(directory, { recursive: true, force: true });
}
