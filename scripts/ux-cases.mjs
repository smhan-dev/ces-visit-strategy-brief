import { createRequire } from 'node:module';
import { strict as assert } from 'node:assert';
import { mkdirSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const base = process.env.UX_BASE || 'http://127.0.0.1:47684';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
const errors = [];
mkdirSync('artifacts/ux5', { recursive: true });
try {
  for (const scenario of ['robot', 'audio', 'multi', 'pass']) {
    const page = await browser.newPage({
      viewport: { width: scenario === 'multi' ? 1440 : 390, height: 854 },
      deviceScaleFactor: 1,
    });
    page.setDefaultTimeout(4000);
    page.on('pageerror', (e) => errors.push(e.name));
    const $ = (s) => page.locator(s),
      click = (t) => page.getByText(t, { exact: true }).first().click();
    const select = (name, v) =>
      $('input[name="' + name + '"][value="' + v + '"]')
        .first()
        .check();
    const text = () => $('main').innerText();
    async function apply() {
      await page.goto(base + '/apply');
      await $('#apply-company').fill('예시 기업');
      await $('#apply-person').fill('한예시');
      await $('#apply-email').fill('company@example.com');
      await $('#apply-job').selectOption('사업개발·영업');
      await click('기업 특성 입력');
      await $('#sector-0').selectOption(scenario === 'robot' ? 'S03' : 'S02');
      await select('roles-0', 'R01');
      await $('input[name=item-0]').first().check();
      await $('#stage').selectOption('시제품 완성');
      if (scenario === 'multi') {
        await click('다른 사업 추가');
        await $('#sector-1').selectOption('S04');
        await select('roles-1', 'R03');
        await select('item-1', 'P028');
      }
      await click('신청 내용 확인');
      await click('이용 신청 제출');
      await click('승인 후 화면 체험');
      await click('방문 조건 입력');
    }
    try {
      await apply();
      await select('days', '2027-01-07');
      await select('held', scenario === 'audio' ? 'standard' : 'none');
      if (scenario === 'multi') await select('days', '2027-01-06');
      if (scenario === 'pass') {
        await select('fee', 'amount');
        await $('#policy').selectOption('limit');
        await click('다음 단계 · 방문 목적');
        assert(await $('#limit').evaluate((e) => !e.validity.valid));
        await $('#limit').fill('0');
      }
      await click('다음 단계 · 방문 목적');
      if (scenario === 'robot') {
        await select('goal-0', 'sales');
        await $('#sub-0').selectOption('distribute');
        await select('target-0', 'physical-ai');
        await select('market-0', '미국');
        await click('추천 방문안 보기');
        assert.match(await text(), /판매 대행사/);
        assert.doesNotMatch(await text(), /구매를 권합니다|이 방문안 선택|방문일을 확인/);
      } else if (scenario === 'pass') {
        await select('goal-0', 'trends');
        await click('관심 주제 전체 보기 · 검색');
        await select('topic-0', 'Robotics');
        await click('추천 방문안 보기');
        assert.doesNotMatch(await text(), /이 방문안 선택|구매를 권합니다/);
        assert.match(await text(), /상한/);
        await page.goto(base + '/brief');
        await select('fee', 'undecided');
        await click('다음 단계 · 방문 목적');
        await click('방문안 다시 계산');
        await page.getByRole('link', { name: '패스별 비교', exact: true }).first().click();
        await $('[data-pass-choice=premium]').click();
        assert.match(await text(), /1,750/);
        await click('이 방문안 선택');
        await page.reload();
        assert.match(await $('.final-cover').innerText(), /Premium/);
        await click('패스 비교로 돌아가기');
        await $('[data-pass-choice=standard]').click();
        await page.goto(base + '/plan');
        assert.match(await $('.final-cover').innerText(), /Premium/);
        await page.pdf({ path: 'artifacts/ux5/print.pdf', format: 'A4' });
      } else {
        await select('goal-0', 'partner');
        await $('#sub-0').selectOption('integrate');
        if (!(await $('input[value=audio]').count())) await click('통합할 기술 전체 보기 · 검색');
        await select('target-0', 'audio');
        if (scenario === 'multi') {
          await click('방문 목적 추가');
          await $('#biz-1').selectOption({ index: 2 });
          await select('goal-1', 'verify');
          assert.match(await text(), /시험 대상 · 차량용 센서/);
        }
        await click('추천 방문안 보기');
        assert.match(await text(), /Whispp/);
        if (scenario === 'multi') {
          assert.match(await text(), /dSPACE/);
          assert.equal(await $('.pc-selected>section[aria-label]').count(), 2);
        } else {
          assert.match(await $('.ux-amount').innerText(), /^\$0/);
          assert.match(await text(), /60822/);
        }
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      await page.screenshot({ path: 'artifacts/ux5/' + scenario + '.png' });
      console.log(scenario, 'ok');
    } catch (e) {
      console.log('failure', scenario, (await text()).slice(0, 440), errors);
      throw e;
    } finally {
      await page.close();
    }
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
