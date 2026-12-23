// Run against the local UI build with a fresh, synthetic application for each scenario.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH });
const base = 'http://127.0.0.1:' + (process.env.PORT || '47684');
const out = 'artifacts/engine12';
mkdirSync(out, { recursive: true });
let failures = 0;
const cases = [
  'singapore',
  'us',
  'japan',
  'partial',
  'noLocation',
  'discount',
  'training',
  'battery',
  'external',
  'conflict',
  'movement',
  'stale',
  'smart',
  'ownedTraining',
  'soft',
  'sameRoom',
  'shared',
  'registrant',
  'approvedOnly',
  'ticketOnly',
  'sameStage',
  'lateMust',
  'healthDays',
  'warehouse',
  'pitch',
  'buyer',
  'fpga',
  'preOpening',
];
try {
  for (const width of (process.env.WIDTHS || '390,1440').split(',').map(Number))
    for (const name of process.env.CASES?.split(',') || cases) {
      const page = await browser.newPage({
        viewport: { width, height: 880 },
        isMobile: width <= 600,
        hasTouch: width <= 600,
      });
      await page.addInitScript(() => { window.__CES_TEST_FORMS__ = true; });
      page.setDefaultTimeout(5500);
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.name));
      const $ = (s) => page.locator(s),
        body = () => $('main').innerText();
      const click = async (el) => (width <= 600 ? el.tap() : el.click());
      const press = (t) => click(page.getByText(t, { exact: true }).first());
      const checksExport = width <= 600 && ['healthDays', 'lateMust', 'buyer', 'pitch', 'fpga'].includes(name);
      if (checksExport) {
        await page.addInitScript(() => {
          Object.defineProperty(navigator, 'share', {
            value: async (data) => {
              window.capturedPlanShare = data;
            },
          });
        });
      }
      async function checkExport(heading) {
        if (!checksExport) return;
        const title = 'CES 2027 · ' + heading;
        await click($('.phone-export summary'));
        const [file] = await Promise.all([page.waitForEvent('download'), press('파일 저장')]);
        assert.equal(file.suggestedFilename(), title + '.txt');
        const saved = readFileSync(await file.path(), 'utf8').replace(/^\uFEFF/, '');
        assert.equal(saved.split('\n')[0], title);
        await file.delete();
        if (name === 'buyer') assert.match(saved, /구매 의향은 확인되지 않았습니다/);
        if (name === 'pitch') assert.match(saved, /피칭 참여 기회는 별도 확인/);
        if (name === 'fpga') assert.match(saved, /FPGA/);
        await press('공유하기');
        await page.waitForFunction(() => !!window.capturedPlanShare);
        assert.deepEqual(await page.evaluate(() => window.capturedPlanShare), { title, text: saved });
        console.log('EXPORT', width, title);
      }
      const pick = async (k, v) => {
        const el = $('input[name="' + k + '"][value="' + v + '"]').first();
        if (!(await el.count())) {
          const group = $('details:has(#' + k + '-search)');
          if (await group.count()) await click(group.locator('summary'));
        }
        await el.check();
      };
      async function step(i) {
        if (width <= 600) await click($('.step-toggle'));
        await click($('.stepper li').nth(i).locator('a,button'));
      }
      async function shot(stage) {
        await page.evaluate(() => document.fonts.ready);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'overflow');
        await page.screenshot({ path: out + '/' + width + '-' + name + '-' + stage + '.png' });
      }
      async function apply() {
        await page.goto(base + '/apply');
        await $('#apply-company').fill('기업 연구소');
        await $('#apply-person').fill('한예시');
        await $('#apply-email').fill('test@example.com');
        await $('#apply-job').selectOption('사업개발');
        await $('#apply-position').fill('사업개발팀 매니저');
        await press('기업 특성 입력');
        await $('#description-0').fill('기업용 기기와 소프트웨어를 개발합니다.');
        await pick('customerGroups','기업');
        if (name === 'warehouse') {
          await $('#sector-0').selectOption('S09');
          await pick('roles-0', 'R08');
          await pick('item-0', 'P161');
        } else {
          await $('#sector-0').selectOption('S02');
          await pick('roles-0', 'R01');
          await $('input[name=item-0]').first().check();
        }
        await $('#stage').selectOption('시제품 완성');
        for (const t of ['신청 내용 확인', '이용 신청 제출', '승인 후 화면 체험', '방문 목적 입력'])
          await press(t);
      }
      const external = 'CES27-2365a195cf12e640';
      const pm = 'CES27-4bf36f3305955d0a';
      const training = 'CES27-4fa390b2900577d4';
      try {
        await apply();
        const date = name === 'preOpening' ? '05' : ['training', 'ownedTraining'].includes(name) ? '09' : name === 'smart' ? '06' : '07';
        if (name === 'pitch') {
          await pick('goal-0','fund');
          await $('#sub-0').selectOption('pitch');
        } else if (name === 'preOpening') {
          await pick('goal-0','trends');
          await pick('topic-0','Artificial Intelligence');
        } else if (name === 'buyer' || name === 'fpga') {
          await pick('goal-0','sales');
          await $('#sub-0').selectOption(name === 'buyer' ? 'buy' : 'distribute');
          if (await page.getByText('대상 변경', {exact:true}).count()) await press('대상 변경');
          await pick('target-0',name === 'buyer' ? 'battery' : 'computing');
          await pick('market-0',name === 'buyer' ? '미국' : '일본');
        } else if (['singapore', 'us', 'japan', 'partial', 'noLocation'].includes(name)) {
          await pick('goal-0', 'sales');
          await $('#sub-0').selectOption('distribute');
          if (await page.getByText('대상 변경', { exact: true }).count()) await press('대상 변경');
          await pick('target-0', name === 'noLocation' ? 'computing' : 'audio');
          if (name === 'us' || name === 'noLocation') await pick('market-0', '미국');
          if (name === 'japan' || name === 'partial') await pick('market-0', '일본');
          if (['singapore', 'partial'].includes(name)) await pick('market-0', '싱가포르');
        } else if (name === 'warehouse') {
          await pick('goal-0', 'partner');
          await $('#sub-0').selectOption('integrate');
          await pick('target-0', 'iot');
          await $('#use-0').selectOption({ label: '창고 운영' });
        } else if (name === 'healthDays') {
          await pick('goal-0', 'trends');
          await pick('category-0', '1|198');
          await press('방문 방식 조정');
          await $('#preference').selectOption('booth');
          await $('#density').selectOption('variety');
        } else if (name === 'battery') {
          await pick('goal-0', 'verify');
          if (await page.getByText('대상 변경', { exact: true }).count()) await press('대상 변경');
          await pick('target-0', 'battery');
          await $('#standard-0').selectOption('IEC 62133-2');
        } else if (name === 'training' || name === 'ownedTraining') {
          await pick('goal-0', 'trends');
          await pick('topic-0', 'Artificial Intelligence');
        } else {
          await pick('goal-0', 'partner');
          await $('#sub-0').selectOption('integrate');
          await pick('target-0', 'audio');
        }
        await press('다음 단계 · 방문 조건');
        if (name === 'preOpening') await press('사전 행사 · 미디어 데이');
        await pick('days', '2027-01-' + date);
        if (name === 'healthDays') for (const day of ['06', '08', '09']) await pick('days', '2027-01-' + day);
        if (name === 'lateMust') {
          await $('#hours-2027-01-07').selectOption('custom');
          await $('#start-2027-01-07').fill('09:00');
          await $('#end-2027-01-07').fill('17:00');
        }
        await pick('held', name === 'ownedTraining' ? 'standard' : 'none');
        if (['discount', 'external', 'ticketOnly', 'ownedTraining', 'soft', 'smart'].includes(name)) {
          const extra = $('details:has(#registration)');
          if (!await extra.evaluate(element => element.open)) await click(extra.locator('summary'));
          if (['discount', 'soft', 'smart'].includes(name)) {
            if (name !== 'smart') await $('#delegation').selectOption('secured');
            await pick('fee', 'amount');
            await $('#limit').fill(name === 'smart' ? '350' : '349');
            await $('#policy').selectOption(name === 'soft' ? 'target' : 'limit');
          } else await pick('tickets', name === 'ownedTraining' ? training : external);
        }
        await press('입력 내용 확인');
        await press('추천 방문안 보기');
        await shot('recommend');
        if (name === 'preOpening') {
          const overview = $('.course-option[data-course=overview]');
          if (await overview.count()) await click(overview);
          assert.ok(await $('.pc-stop').count());
          assert.match(await body(),/발표 일정/);
          assert.doesNotMatch(await $('.pc-stop').first().innerText(),/방문 제안/);
        } else if (['buyer','pitch','fpga'].includes(name)) {
          const limit = name === 'buyer' ? /구매 의향은 확인되지 않았습니다/
            : name === 'pitch' ? /피칭 참여 기회는 별도 확인/ : /일본 시장에서 고객사 제품/;
          assert.match(await body(),limit);
          if (name === 'fpga') {
            assert.match(await $('main').textContent(), /FPGA/);
            assert.match(await $('.proposal-verdict').innerText(), /거래 조건 문의 후보 · Kaga Fei/i);
          }
          if (name === 'pitch') assert.match(await $('main').textContent(), /투자·벤처캐피털/);
          await step(3);
          assert.doesNotMatch(await body(), /구매를 권합니다|이 방문안 선택/);
          await press('검토안 자세히 보기');
          await page.reload();
          assert.equal(await $('h1').innerText(),'검토 방문안');
          assert.match(await $('main').textContent(),limit);
          await checkExport('검토 방문안');
        } else if (name === 'japan' || name === 'noLocation') {
          const visits = () => $('.pc-stop').evaluateAll(stops => stops.map(s => s.dataset.activityId));
          const initial = await visits();
          assert.ok(initial.length > 0);
          assert.match(await body(), name === 'japan' ? /일본/ : /미국/);
          if (name === 'noLocation') assert.match(await $('main').textContent(), /TD Synnex/);
          assert.doesNotMatch(await body(), /추천 패스|구매를 권합니다|이 방문안 선택/);
          assert.ok(await $('.course-picker button').count() >= 2);
          assert.ok(await $('.course-reason').count() > 0);
          assert.ok(await $('.pc-stop a[href^="https:"]').count() > 0);
          const alternative = $('.course-option[data-course=overview]');
          await click(alternative);
          await $('.course-option[data-course=overview][aria-pressed=true]').waitFor();
          const changed = await visits();
          assert.ok(changed.length && JSON.stringify(initial.slice().sort()) !== JSON.stringify(changed.slice().sort()));
          await shot('overview');
          await page.reload();
          await $('.pc-stop').first().waitFor();
          assert.deepEqual(await visits(), changed);
          await step(3);
          assert.deepEqual(await visits(), changed);
          assert.doesNotMatch(await body(), /구매를 권합니다|이 방문안 선택/);
          await press('검토안 자세히 보기');
          await page.reload();
          assert.equal(await $('h1').innerText(), '검토 방문안');
          assert.match(await $('.final-cover').textContent(), /CES 종합 관람/);
          assert.deepEqual(await visits(), changed);
        } else if (name === 'warehouse') {
          assert.match(await body(), /창고 운영/);
          assert.doesNotMatch(await $('main').textContent(), /P161/);
          assert.equal(
            await page.evaluate(
              () =>
                JSON.parse(sessionStorage.getItem('cesbrief.v1.ces2027.answers.submitted')).request.primary
                  .requiredUse,
            ),
            'P161',
          );
        } else if (name === 'healthDays') {
          async function verifyDays() {
            assert.deepEqual(
              await $('.route-day').evaluateAll((days) =>
                days.map((d) => d.querySelectorAll('.pc-stop').length),
              ),
              [5, 5, 5, 5],
            );
            const list = await $('.pc-stop').evaluateAll((rows) => rows.map((r) => r.dataset.activityId));
            assert.equal(new Set(list).size, 20);
            return list;
          }
          const planned = await verifyDays();
          assert.match(await $('.ux-amount').innerText(), /^\$350/);
          await step(3);
          assert.deepEqual(await verifyDays(), planned);
          await press('이 방문안 선택');
          await page.reload();
          assert.deepEqual(await verifyDays(), planned);
          assert.match(await $('.final-cover').innerText(), /\$350/);
          await checkExport('최종 방문안');
        } else if (name === 'ownedTraining') {
          assert.match(await body(), /기구매 티켓/);
          assert.match(await $('.ux-amount').innerText(), /^\$0/);
          await press('이 방문안 선택');
          assert.match(await $('.final-cover').innerText(), /\$0/);
        } else if (name === 'soft') {
          assert.match(await body(), /일반 등록 시 희망액보다 \$1/);
          await step(3);
          assert.match(await body(), /일반 등록.*\$350/);
          assert.doesNotMatch(await body(), /\$-\d/);
        } else if (name === 'discount') {
          assert.match(await body(), /일반 등록.*\$350/);
          assert.match(await body(), /일반 등록 시 상한보다 \$1 /);
          assert.doesNotMatch(await body(), /이 방문안 선택|\$-\d/);
          await step(3);
          assert.match(await body(), /일반 등록.*\$350/);
          await click($('.phone-confirm'));
          assert.match(await body(), /일반 등록.*\$350/);
        } else if (name === 'training') {
          // General admission still provides a tour. Paid training remains opt-in.
          assert.ok(await $('.pc-stop').count() > 0);
          assert.equal(await $('.pc-stop[data-activity-id="' + training + '"]').count(), 0);
          assert.match(await $('.ux-amount').innerText(), /^\$350/);
          assert.doesNotMatch(await body(), /이 방문안 선택|추천 패스/);
          assert.match(await body(), /교육/);
          await press('교육 선택하기');
          await $('#pick-' + training).selectOption('must');
          await press('방문안 다시 계산');
          assert.match(await body(), /495/);
          assert.equal(await $('.pc-stop[data-activity-id="' + training + '"]').count(), 1);
        } else if (
          [
            'external',
            'conflict',
            'movement',
            'sameRoom',
            'smart',
            'shared',
            'registrant',
            'approvedOnly',
            'ticketOnly',
            'sameStage',
            'lateMust',
          ].includes(name)
        ) {
          await press('기업·활동 수정');
          const target = async (id, priority) => {
            await page.locator('[aria-label="방문지 검색"]').fill(
              await page.evaluate(async (id) => {
                const { CES_DATASET } = await import('/assets/js/events/ces2027/program.js');
                return CES_DATASET.activities.find((a) => a.id === id).facts.title;
              }, id),
            );
            await $('#pick-' + id).selectOption(priority);
          };
          if (name === 'lateMust') await target('CES27-6feffd08e114d939', 'must');
          else if (name === 'sameStage') {
            await target('CES27-1903f31948831090', 'must');
            await target('CES27-be013a98d0fea1bf', 'must');
          } else if (name === 'approvedOnly' || name === 'ticketOnly') {
            await target(external, 'must');
            if (name === 'approvedOnly') await $('#access-' + external).selectOption('yes');
          } else if (name === 'smart') await target('CES27-d7c5a1967b1699e6', 'must');
          else if (name === 'sameRoom') {
            await target('CES27-3f5258f49d1b02b4', 'must');
            await target(pm, 'must');
          } else if (name === 'shared' || name === 'registrant') {
            await target('ces27-exhibit-M-1-62100', 'must');
            if (name === 'registrant') {
              await press('부스 전체 · 기업 지정');
              await pick('occupant-ces27-exhibit-M-1-62100', 'ces27/0014V00003NBBl1QAH/M/1/62100');
            }
          } else if (name === 'movement') {
            await target('booth-dspace', 'must');
            await target('ces27-exhibit-M-1-60822', 'must');
          } else {
            await target(external, name === 'external' ? 'must' : 'nice');
            if (name === 'external') await $('#access-' + external).selectOption('yes');
            else await target(pm, 'must');
          }
          if (!['lateMust', 'approvedOnly', 'ticketOnly'].includes(name)) await pick('manual', 'only');
          await press('방문안 다시 계산');
          if (name === 'lateMust') {
            assert.match(await $('.pc-stop').first().innerText(), /09:.*[\s\S]*(Analog Devices|Whispp|Legato|SoundHound)/);
            assert.equal(
              await $('.pc-stop').last().getAttribute('data-activity-id'),
              'CES27-6feffd08e114d939',
            );
            assert.match(await body(), /이동시간.*확인/);
            await step(3);
            assert.doesNotMatch(await body(), /구매를 권합니다|이 방문안 선택/);
            await press('검토안 자세히 보기');
            assert.equal(await $('h1').innerText(), '검토 방문안');
            await checkExport('검토 방문안');
          } else if (name === 'sameStage') {
            assert.equal(await $('.pc-stop').count(), 2);
            assert.match(await $('.pc-stop').last().innerText(), /이동시간 0분/);
            assert.doesNotMatch(await body(), /이동시간 확인 필요/);
          } else if (name === 'approvedOnly' || name === 'ticketOnly') {
            if (name === 'approvedOnly') assert.match(await body(), /주최자 승인과 별도로 외부 행사 티켓/);
            else assert.match(await body(), /기구매.*주최자 승인 확인 필요/);
            assert.equal(await $('[data-activity-id="' + external + '"]').count(), 0);
            assert.doesNotMatch(await body(), /이 방문안 선택/);
            await step(3);
            assert.doesNotMatch(await body(), /구매를 권합니다|이 방문안 선택/);
          } else if (name === 'smart') {
            await step(3);
            await click($('[data-pass-choice=tracks]'));
            assert.match(await body(), /개별 판매 상품.*Power Moves/);
            assert.doesNotMatch(await body(), /이 방문안 선택|\$-\d/);
          } else if (name === 'sameRoom') {
            assert.equal(await $('.pc-stop').count(), 2);
            assert.doesNotMatch(await body(), /이동시간 확인 필요/);
          } else if (name === 'registrant') {
            assert.match(await body(), /주목적 미충족/);
            assert.match(await $('.pc-stop').textContent(), /LeydenJar/);
            assert.doesNotMatch(await $('.pc-stop').textContent(), /Legato/);
            await step(3);
            assert.doesNotMatch(await body(), /구매를 권합니다|이 방문안 선택/);
            await press('검토안 자세히 보기');
            await page.reload();
            assert.equal(await $('h1').innerText(), '검토 방문안');
            assert.match(await $('.final-cover').textContent(), /LeydenJar/);
            assert.doesNotMatch(await $('.pc-stop').textContent(), /Legato/);
          } else if (name === 'shared') {
            assert.equal(await $('.pc-stop').count(), 1);
            assert.match(await $('main').textContent(), /LeydenJar/);
            assert.match(await $('main').textContent(), /Legato/);
          } else if (name === 'external') {
            assert.match(await body(), /보유 외부 행사 티켓/);
            assert.match(await body(), /\$0/);
            await step(3);
            assert.doesNotMatch(await body(), /구매를 권합니다/);
            await press('기업·활동 수정');
            await $('#end-' + external).fill('14:00');
            await press('방문안 다시 계산');
            assert.match(await $('.pc-stop .pc-time').innerText(), /13:00–14:00/);
          } else if (name === 'conflict') {
            assert.match(await body(), /겹쳐 합계에서 제외/);
            assert.doesNotMatch(await body(), /\$450/);
          } else {
            assert.match(await body(), /이동시간.*확인/);
            assert.doesNotMatch(await body(), /이 방문안 선택/);
          }
        } else {
          const expected = { battery: /14116/, stale: /Whispp/, us: /30821/ }[name] ?? /30632/;
          assert.match(await body(), expected);
          if (name === 'partial') {
            assert.match(await $('.scope-rows').innerText(), /일본.*[\s\S]*확인/);
            assert.match(await $('.scope-rows').innerText(), /싱가포르.*[\s\S]*일정 포함/);
          }
          await step(3);
          assert.match(await body(), expected);
          await press('이 방문안 선택');
          await page.reload();
          assert.match(await $('main').textContent(), expected);
          if (name === 'stale') {
            await page.evaluate(() => {
              const k = 'cesbrief.v1.itinerary.own',
                v = JSON.parse(sessionStorage.getItem(k));
              v.version = JSON.stringify({ ...JSON.parse(v.version), snapshot: 'previous' });
              sessionStorage.setItem(k, JSON.stringify(v));
            });
            await page.reload();
            assert.match(await body(), /행사 자료가 변경/);
            assert.match(await body(), expected);
            assert.equal(await $('.final-cover').count(), 0);
            await press('최신 자료로 방문 조건 확인');
            assert(await $('[name=days]:checked').count());
            await press('입력 내용 확인');
            await press('추천 방문안 보기');
            assert.match(await body(), expected);
          }
        }
        await shot('last');
        assert.deepEqual(errors, []);
        console.log('PASS', width, name);
      } catch (e) {
        failures++;
        console.log(
          'FAIL',
          width,
          name,
          errors,
          e.message.slice(0, 150),
          (await body().catch(() => '')).slice(0, 190),
        );
      } finally {
        await page.close();
      }
    }
} finally {
  await browser.close();
}
if (failures) process.exitCode = 1;
