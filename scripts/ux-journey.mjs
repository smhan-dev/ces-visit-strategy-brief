import { createRequire } from 'node:module';
import { strict as assert } from 'node:assert';
import { mkdirSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const base = process.env.UX_BASE || 'http://127.0.0.1:47684';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
const errors = [];
mkdirSync('artifacts/mobile', { recursive: true });
try {
  for (const width of (process.env.WIDTHS || '390,1440,320,768').split(',').map(Number)) {
    const page = await browser.newPage({
      viewport: { width, height: 880 },
      isMobile: width <= 600,
      hasTouch: width <= 600,
      deviceScaleFactor: width > 1000 ? 0.72 : 1,
      forcedColors: width === 768 ? 'active' : 'none',
    });
    await page.addInitScript(() => { window.__CES_TEST_FORMS__ = true; });
    page.setDefaultTimeout(process.env.UX_BASE ? 12000 : 4500);
    page.on('pageerror', (e) => errors.push(e.message.slice(0, 80)));
    const $ = (s) => page.locator(s),
      click = async (text) => {
        const el = page.getByText(text, { exact: true }).first();
        return width <= 600 ? el.tap() : el.click();
      };
    const labels = ['방문 목적', '방문 조건', '추천 방문안', '패스 비교', '최종 방문안'];
    async function openStep(index) {
      assert.deepEqual(await $('.stepper li').allTextContents(), labels);
      if (width <= 600) await $('.step-toggle').tap();
      const item = $('.stepper li').nth(index).locator('a,button');
      if (width <= 600) await item.tap();
      else await item.click();
      assert.equal(await $('.stepper li[aria-current]').innerText(), labels[index]);
      if (width <= 600) assert.equal(await $('.step-toggle strong').innerText(), labels[index]);
      if (index === 4) assert.equal(new URL(page.url()).pathname, '/plan');
      assert(await $('main h1').isVisible());
    }
    async function check(name) {
      await page.evaluate(() => document.fonts.ready);
      const w = await page.evaluate(() => document.documentElement.scrollWidth);
      if (w > width + 1) errors.push(name + ' ' + width + ' overflow ' + w);
      await page.screenshot({ path: 'artifacts/mobile/' + width + '-' + name + '.png' });
    }
    try {
      await page.goto(base + '/');
      await check('start');
      await click('방문 계획 신청');
      await check('apply');
      await $('#apply-company').fill('센서 연구소');
      await $('#apply-person').fill('김예시');
      await $('#apply-email').fill('demo@example.com');
      await $('#apply-position').fill('연구소장');
      await $('#apply-job').selectOption('연구개발·기술');
      assert.equal(await $('#sector-0').count(), 0);
      await click('기업 특성 입력');
      await click('이전 단계');
      assert.equal(await $('#apply-company').inputValue(), '센서 연구소');
      await click('기업 특성 입력');
      await $('#sector-0').selectOption('S04');
      await click('부품·소재 공급');
      await click('차량용 센서');
      await $('#description-0').fill('차량용 센서를 개발합니다.');
      await $('[name=customerGroups][value=기업]').check();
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
        await click('기업 특성 입력');
        await click('신청 내용 확인');
        await click('이용 신청 제출');
        await click('운영자 승인 미리보기');
        await click('이용 승인');
        await click('승인된 고객 화면 열기');
      } else await click('승인 후 화면 체험');
      await click('방문 목적 입력');
      await click('시험·검증·인증');
      await check('purpose');
      await page.reload();
      assert((await $('main').innerText()).includes('시험 대상 · 차량용 센서'));
      await click('다음 단계 · 방문 조건');
      await check('conditions');
      if (process.env.STAGE === 'apply') continue;
      await page.locator('[name=days][value="2027-01-07"]').check();
      await page.locator('[name=held][value=none]').check();
      await click('입력 내용 확인');
      await check('confirmation');
      await click('추천 방문안 보기');
      await check('recommend');
      assert.equal(await $('.pc-stop[data-activity-id="booth-dspace"]').count(), 1);
      // Check the single-stop option separately from the expanded industry itinerary.
      await $('.course-option[data-course=direct]').click();
      assert.match(await $('.proposal-verdict h1').innerText(), /dSPACE/);
      assert.match(await $('.visit-question').innerText(), /센서/);
      assert.equal(await $('.route-day .pc-stop').count(), 1);
      assert.equal(await $('.proposal-verdict a').count(), 0);
      assert((await $('main').innerText()).includes('dSPACE'));
      await openStep(4);
      assert(await $('.plan-pending').isVisible());
      assert.equal(await $('.final-cover').count(), 0);
      await openStep(2);
      await click('이 방문안 선택');
      await openStep(1);
      await click('입력 내용 확인');
      await click('방문안 다시 계산');
      await openStep(4);
      assert.match(await $('.final-cover').innerText(), /Standard/);
      await page.reload();
      await check('final');
      assert.equal(await $('main h1').innerText(), '최종 방문안');
      assert.match(await $('.map-selection a').getAttribute('href'), /floorplan.*hallID=NN/);
      await click('패스 비교로 돌아가기');
      await click('기업·활동 수정');
      await check('editor');
      await click('발표·행사');
      assert.equal(await $('#pick-booth-dspace').count(), 0);
      await click('추천·지정');
      await $('#pick-booth-dspace').selectOption('must');
      await click('방문안 다시 계산');
      assert.match(await $('.pc-stop').first().innerText(), /필수 방문/);
      labels.splice(0,2,'방문 조건','방문 목적');
      await page.goto(base + '/example');
      await check('compare');
      const priceColumns = await $('.pc-price').evaluateAll((es) =>
        es.map((e) => Math.round(e.getBoundingClientRect().left)),
      );
      assert.equal(new Set(priceColumns).size, 1, '패스별 금액 열 불일치');
      assert.equal(await $('.pass-row').count(), 3);
      assert.match(await $('.shared-visits').innerText(), /dSPACE/);
      assert.match(await $('[data-pass-choice=premium]').innerText(), /1,400/);
      await $('[data-pass-choice=tracks]').click();
      await check('tracks');
      assert.equal(await $('.pc-choices').locator('[aria-pressed=true]').count(), 1);
      assert.match(await $('.switch-event').first().innerText(), /W218/);
      assert.match(await $('.pc-selected').innerText(), /이동시간 확인 필요/);
      if (width <= 600) await $('button[data-mode=places]').tap();
      await $('.place-list [data-stop="2"]').click();
      assert.equal(await $('.pc-timeline [data-stop="2"]').getAttribute('aria-pressed'), 'true');
      await $('[data-pass-choice=premium]').click();
      assert.match(await $('.pc-diff').innerText(), /1,400/);
      await $('[data-pass-choice=standard]').click();
      await click('이 방문안 선택');
      await page.reload();
      await openStep(0);
      await check('example-dates');
      await openStep(1);
      await check('example-purpose');
      await openStep(4);
      assert.match(await $('.final-cover').innerText(), /Standard/);
      await check('example-final');
      if (width <= 600) {
        assert(await $('.pc-field-stop').isVisible());
        assert(!(await $('.pc-timeline').isVisible()));
        await $('button[data-mode=agenda]').tap();
        assert(await $('.pc-timeline').isVisible());
        await check('all-stops');
      }
      assert.match(await $('.pc-timeline').innerText(), /W232/);
      if (width <= 600) {
        await $('button[data-mode=field]').tap();
        await click('다음 방문지');
        await check('next');
        assert.match(await $('.pc-field-stop').innerText(), /4401/);
        // A static host may redirect /plan to /plan/ on reload, replacing the history entry.
        await page.evaluate(() => window.history.replaceState(null, ''));
        await page.reload();
        assert.match(await $('.pc-field-stop').innerText(), /4401/);
        await $('button[data-mode=places]').tap();
        assert.match(await $('.map-selection').innerText(), /4401/);
        await check('place');
        await $('.phone-export summary').tap();
        const [file] = await Promise.all([page.waitForEvent('download'), click('파일 저장')]);
        const { readFileSync } = await import('node:fs');
        const saved = readFileSync(await file.path(), 'utf8');
        for (const token of ['W232', '4401', '이동시간 확인 필요', '현장 질문', '$350'])
          assert(saved.includes(token), token);
        assert(!saved.includes('demo@example.com'));
        await file.delete();
      }
      await page.goto(base + '/apply');
      labels.splice(0,2,'방문 목적','방문 조건');
      await click('방문 목적 입력');
      await click('다음 단계 · 방문 조건');
      assert(await $('[name=days][value="2027-01-07"]').isChecked());
      await click('방문일 미정');
      await click('입력 내용 확인');
      await click('방문안 다시 계산');
      await check('suggested');
      assert.doesNotMatch(await $('.proposal-verdict').innerText(), /BNP 추천/);
      await $('.suggested-dates button').first().click();
      assert.equal(await $('.suggested-dates').count(), 0);
      await openStep(1);
      await click('입력 지우기');
      await check('clear');
      await click('취소');
      assert(await $('[name=days]:checked').count());
      await click('입력 지우기');
      await click('지우기');
      await page.reload();
      assert.equal(await $('[name=days]:checked').count(), 0);
      assert.match(await $('.planner-heading').innerText(), /센서 연구소/);
      labels.splice(0,2,'방문 조건','방문 목적');
      await page.goto(base + '/example');
      await openStep(4);
      assert.match(await $('.final-cover').innerText(), /Standard/);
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
