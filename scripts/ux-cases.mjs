import { createRequire } from 'node:module';
import { strict as assert } from 'node:assert';
import { mkdirSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const base = process.env.UX_BASE || 'http://127.0.0.1:47684';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
const errors = [];
mkdirSync('artifacts/mobile', { recursive: true });
try {
  for (const width of [390, 1440])
    for (const scenario of ['robot', 'audio', 'multi', 'pass', 'unpriced', 'unknown']) {
      if (process.env.CASES && !process.env.CASES.split(',').includes(scenario)) continue;
      const page = await browser.newPage({
        viewport: { width, height: 854 },
        isMobile: width === 390,
        hasTouch: width === 390,
        deviceScaleFactor: width === 390 ? 1 : 0.75,
      });
      await page.addInitScript(() => { window.__CES_TEST_FORMS__ = true; });
      page.setDefaultTimeout(process.env.UX_BASE ? 15000 : 5500);
      page.on('pageerror', (e) => errors.push(e.name));
      const $ = (s) => page.locator(s),
        click = (t) => {
          const e = page.getByText(t, { exact: true }).first();
          return width === 390 ? e.tap() : e.click();
        };
      const select = (name, v) =>
        $('input[name="' + name + '"][value="' + v + '"]')
          .first()
          .check();
      const text = () => $('main').innerText();
      async function snapshot(name) {
        await page.evaluate(() => document.fonts.ready);
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
          false,
          name,
        );
        await page.screenshot({ path: 'artifacts/mobile/' + width + '-' + name + '.png' });
      }
      async function checkProposal() {
        await $('.proposal-report').waitFor();
        const top = await $('.pass-verdict').innerText();
        await snapshot(scenario + '-proposal');
        if (scenario === 'robot') {
          assert.match(top, /판매 대행사/);
          assert.ok(await $('.route-day .pc-stop').count());
          assert.match(top,/판매 대행 가능 여부는 확인되지 않았습니다/);
          assert.ok(await $('.course-picker button').count() >= 2);
          return;
        }
        assert.equal(await $('.itinerary-heading').count(), 1);
        assert.equal(await $('.visit-question').count(), scenario === 'multi' ? 2 : 1);
        if (scenario === 'audio' || scenario === 'multi') {
          assert.match(top, /Whispp|Analog Devices|SoundHound/);
          assert.equal(await $('.proposal-verdict a').count(), 0);
          assert.match(top, scenario === 'audio' ? /보유 패스/ : /추천 패스/);
        } else {
          assert.doesNotMatch(top, /BNP 추천|추천 패스/);
          assert.equal(await $('.proposal-verdict a').count(), 1);
          if (scenario === 'unpriced') assert.match(top, /추가금 미확인/);
          if (scenario === 'pass') assert.match(top, /상한/);
          if (scenario === 'unknown') assert.match(await text(), /보유권/);
        }
      }
      async function compare() {
        if (width <= 600) await $('.step-toggle').tap();
        await page.getByRole('link', { name: '패스 비교', exact: true }).click();
        await $('.pass-report').waitFor();
        assert.equal(
          await $('.pass-row[aria-pressed=true]').count(),
          ['multi', 'audio'].includes(scenario) ? 0 : 1,
        );
        await snapshot(scenario + '-table');
      }
      async function apply() {
        await page.goto(base + '/apply');
        await $('#apply-company').fill('예시 기업');
        await $('#apply-person').fill('한예시');
        await $('#apply-email').fill('company@example.com');
        await $('#apply-job').selectOption('사업개발·영업');
        await $('#apply-position').fill('사업개발팀장');
        await click('기업 특성 입력');
        await $('#description-0').fill('제품 개발과 설계');
        await select('customerGroups','기업');
        await $('#sector-0').selectOption(scenario === 'robot' ? 'S03' : 'S02');
        await select('roles-0', 'R01');
        await $('input[name=item-0]').first().check();
        await $('#stage').selectOption('시제품 완성');
        if (scenario === 'multi') {
          await click('다른 사업 추가');
          await $('#description-1').fill('차량용 센서 개발');
          await $('#sector-1').selectOption('S04');
          await select('roles-1', 'R03');
          await select('item-1', 'P028');
        }
        await click('신청 내용 확인');
        await click('이용 신청 제출');
        await click('승인 후 화면 체험');
        await click('방문 목적 입력');
      }
      try {
        await apply();
        async function propose() {
          await click('다음 단계 · 방문 조건');
          await select('days', '2027-01-07');
          await select('held', scenario === 'audio' ? 'standard' : scenario === 'unknown' ? 'unknown' : 'none');
          if (scenario === 'multi') await select('days', '2027-01-06');
          if (scenario === 'pass') {
            await select('fee', 'amount');
            await $('#policy').selectOption('limit');
            await click('입력 내용 확인');
            assert(await $('#limit').evaluate((e) => !e.validity.valid));
            await $('#limit').fill('0');
          }
          await click('입력 내용 확인');
          await click('추천 방문안 보기');
        }
        if (scenario === 'robot') {
          await select('goal-0', 'sales');
          await $('#sub-0').selectOption('distribute');
          await select('target-0', 'physical-ai');
          await select('market-0', '미국');
          await propose();
          await checkProposal();
          assert.match(await text(), /판매 대행사/);
          assert.doesNotMatch(await text(), /구매를 권합니다|이 방문안 선택|방문일을 확인/);
          if (width <= 600) await $('.step-toggle').tap();
          await page.getByRole('link', { name: '패스 비교', exact: true }).click();
          assert.equal(await $('.pass-row').count(), 0);
          assert.match(await text(), /판매 대행사/);
        } else if (scenario === 'unpriced' || scenario === 'unknown') {
          await select('goal-0', 'trends');
          await click('발표 주제 전체 보기 · 검색');
          await select('topic-0', scenario === 'unpriced' ? 'Food Tech' : 'Robotics');
          await propose();
          await checkProposal();
          await compare();
          const recommendation = await $('.pass-verdict').innerText();
          assert.doesNotMatch(recommendation, /구매를 권합니다|BNP 추천/);
          if (scenario === 'unpriced') {
            assert.match(recommendation, /가격 확인/);
            assert.match(await $('.shared-visits').innerText(),width<=600?/모든 패스에서 같은 일정/:/패스를 바꿔도 같은 일정/);
            assert.equal(await $('.pass-row').count(), 2);
            await $('[data-pass-choice=premium]').click();
            assert.match(await $('.pc-selected').innerText(), /차액 확인 필요/);
            assert.equal(await $('.pass-verdict').innerText(), recommendation);
          } else {
            assert.match(recommendation, /보유/);
            assert.doesNotMatch(await text(), /이 방문안 선택/);
          }
        } else if (scenario === 'pass') {
          await select('goal-0', 'trends');
          await click('발표 주제 전체 보기 · 검색');
          await select('topic-0', 'Robotics');
          await propose();
          await checkProposal();
          assert.doesNotMatch(await text(), /이 방문안 선택|구매를 권합니다/);
          assert.match(await text(), /상한/);
          await compare();
          assert.match(await $('.pass-verdict').innerText(), /상한/);
          assert.doesNotMatch(await text(), /이 방문안 선택|구매를 권합니다/);
          await page.goto(base + '/brief');
          await select('fee', 'undecided');
          await click('입력 내용 확인');
          await click('방문안 다시 계산');
          await page.getByRole('link', { name: '패스별 비교', exact: true }).first().click();
          const hero = await $('.pass-verdict').innerText();
          assert.match(await $('.shared-visits').innerText(), /15:00/);
          assert.doesNotMatch(await $('.shared-visits').innerText(), /dSPACE/);
          await snapshot('robotics');
          await $('[data-pass-choice=premium]').click();
          assert.equal(await $('.pass-verdict').innerText(), hero);
          assert.match(await $('.pc-diff').innerText(), /1,400/);
          assert.match(await $('.transfer-notice').innerText(), /15:00.*캠퍼스 간 이동.*확인 필요/);
          assert.match(await text(), /1,750/);
          await click('이 방문안 선택');
          await page.reload();
          assert.match(await $('.final-cover').innerText(), /Premium/);
          await click('패스 비교로 돌아가기');
          await $('[data-pass-choice=standard]').click();
          await page.goto(base + '/plan');
          assert.match(await $('.final-cover').innerText(), /Premium/);
          await page.pdf({ path: 'artifacts/mobile/print-' + width + '.pdf', format: 'A4' });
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
          await propose();
          await checkProposal();
          assert.match(await text(), /Whispp/);
          if (scenario === 'multi') {
            assert.match(await $('.route-day').first().innerText(), /dSPACE/);
            if (width <= 600) await $('.date-picker button').last().tap();
            assert.match(await text(), /SoundHound AI/);
            assert.equal(await $('.pc-selected>section.route-day[aria-label]').count(), 2);
          } else {
            assert.match(await $('.ux-amount').innerText(), /^\$0/);
            assert.match(await text(), /60822/);
          }
          await compare();
          assert.match(
            (await $('.pc-timeline').first().innerText()) + (await $('.pc-timeline').last().innerText()),
            /Whispp/,
          );
          if (scenario === 'audio') {
            assert.equal(await $('.pass-row').count(), 0);
            assert.match(await $('.pass-verdict').innerText(), /보유 패스/);
            assert.match(await $('.verdict-cost strong').innerText(), /^\$0/);
            assert.equal(await $('.shared-visits').count(), 0);
          } else {
            assert.equal(await $('.route-day').count(), 2);
            if (width <= 600) {
              assert.equal(await $('.route-day:visible').count(), 1);
              await $('.date-picker button').last().tap();
              assert.match(await $('.route-day:visible').innerText(), /SoundHound AI/);
            }
            assert.match(await $('.verdict-cost strong').innerText(), /^\$350/);
            assert.match(await $('.route-day').first().innerText(), /dSPACE/);
          }
          await click('이 방문안 선택');
          await page.reload();
          if (width <= 600 && scenario === 'multi') {
            assert.equal(await $('.route-day:visible').count(), 1);
            await $('.date-picker button').last().tap();
            await page.reload();
            assert.match(await $('.pc-field-stop:visible').innerText(), /SoundHound AI/);
            await $('.date-picker button').first().tap();
            assert.match(await $('.pc-field-stop:visible').innerText(), /dSPACE/);
            await click('다음 방문지');
            assert.match(await $('.pc-field-stop:visible').innerText(), /Whispp/);
          }
          assert.match(await $('.final-cover').innerText(), scenario === 'audio' ? /\$0/ : /\$350/);
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
        await snapshot(scenario + '-last');
        console.log(width, scenario, 'ok');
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
