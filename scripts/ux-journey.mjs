import { createRequire } from 'node:module';
import { strict as assert } from 'node:assert';
import { mkdirSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const base = process.env.UX_BASE || 'http://127.0.0.1:47684';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
const errors = [];
mkdirSync('artifacts/ux4', { recursive: true });
try {
  for (const width of (process.env.WIDTHS || '390,1440,320,768').split(',').map(Number)) {
    const page = await browser.newPage({
      viewport: { width, height: 880 },
      deviceScaleFactor: width > 1000 ? 0.72 : 1,
      forcedColors: width === 768 ? 'active' : 'none',
    });
    page.setDefaultTimeout(3500);
    page.on('pageerror', (e) => errors.push(e.message.slice(0, 80)));
    const $ = (s) => page.locator(s),
      click = async (text) => page.getByText(text, { exact: true }).first().click();
    async function check(name) {
      await page.evaluate(() => document.fonts.ready);
      const w = await page.evaluate(() => document.documentElement.scrollWidth);
      if (w > width + 1) errors.push(name + ' ' + width + ' overflow ' + w);
      await page.screenshot({ path: 'artifacts/ux4/' + width + '-' + name + '.png' });
    }
    try {
      await page.goto(base + '/');
      await check('start');
      await click('방문 계획 신청');
      await $('#apply-company').fill('센서 연구소');
      await $('#apply-person').fill('김예시');
      await $('#apply-email').fill('demo@example.com');
      await $('#apply-job').selectOption('연구개발·기술');
      await $('#sector-0').selectOption('S04');
      await click('부품·소재 공급');
      await click('차량용 센서');
      await $('#stage').selectOption('고객 실증');
      await check('company');
      await page.reload();
      assert(await $('[value=P028]').isChecked());
      await click('신청 내용 확인');
      await check('review');
      await click('이용 신청 제출');
      await check('pending');
      if (width === 390 || width === 1440) {
        await click('운영자 승인 미리보기');
        await check('ops');
        await $('#reason').fill('신청자 성명을 확인하십시오.');
        await click('보완 요청');
        await click('신청 내역 확인');
        await click('보완하기');
        await $('#apply-person').fill('한예시');
        await click('신청 내용 확인');
        await click('이용 신청 제출');
        await click('운영자 승인 미리보기');
        await click('이용 승인');
        await click('승인된 고객 화면 열기');
      } else await click('승인 후 화면 체험');
      await click('방문 조건 입력');
      await check('conditions');
      if (process.env.STAGE === 'apply') continue;
      await page.locator('[name=days][value="2027-01-07"]').check();
      await page.locator('[name=held][value=none]').check();
      await click('다음 단계 · 방문 목적');await click('시험·검증·인증');await check('purpose');
      await page.reload();assert((await $('main').innerText()).includes('시험 대상 · 차량용 센서'));
      await click('추천 방문안 보기');await check('recommend');
      assert((await $('main').innerText()).includes('dSPACE'));
      // recommendation
    } catch (e) {
      console.log(
        'failure',
        width,
        errors,
        (
          await $('main')
            .innerText()
            .catch(() => '')
        ).slice(-380),
      );
      throw e;
    } finally {
      await page.close();
    }
  }
  assert.deepEqual(errors, []);
  console.log('all journeys passed');
} finally {
  await browser.close();
}
