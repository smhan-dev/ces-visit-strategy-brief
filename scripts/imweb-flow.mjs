// Exercise the exact widget snippet in a page with its own styles and URL.
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { directory } from './current-ces-directory.mjs';
import { readFileSync } from 'node:fs';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const output = 'artifacts/imweb';
const snippet = readFileSync(output + '/planner-widget.txt', 'utf8');
const menus = JSON.parse(readFileSync(output + '/menus.json','utf8'));
const host = createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(`<!DOCTYPE html><meta name="viewport" content="width=device-width, initial-scale=1">
    <style>body{margin:0}button,input{display:none!important}</style><script>var MEMBER_UID='virtual-member'</script><header>BNP HOST</header>${snippet}`);
});
await new Promise(resolve => host.listen(0, '127.0.0.1', resolve));
const recorded = snippet.includes(' data-record="');
const url = 'http://127.0.0.1:' + host.address().port + menus.planner;
const browser = await chromium.launch({executablePath:process.env.CHROME_PATH});
try {
  for (const width of [1280,1440,390,320]) {
    const paid = width === 1280;
    const address = paid ? pathToFileURL(resolve(output,'planner-preview.html')).href : url;
    const page = await browser.newPage({viewport:{width,height:900}, isMobile:width<600, hasTouch:width<600});
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message.slice(0,180)));
    await page.route('**/*', route => {
      if (route.request().url() === address && route.request().frame() === page.mainFrame()) return route.continue();
      const target = new URL(route.request().url());
      if (route.request().method()==='GET' && target.origin === new URL(url).origin &&
          route.request().resourceType()==='fetch' && target.pathname === new URL(url).pathname)
        return route.fulfill({contentType:'text/html',body:"<div id=\"bnp-ces-2027\"></div><script>JSON.parse(atob('"+Buffer.from(JSON.stringify({MEMBER_UID:'virtual-member'})).toString('base64')+"'))</script>"});
      errors.push('unexpected request: ' + route.request().resourceType());
      return route.abort();
    });
    await page.goto(address);
    const frame = page.frameLocator('iframe');
    const find = selector => frame.locator(selector);
    const click = text => frame.getByText(text,{exact:true}).filter({visible:true}).first().click();
    async function check(stage) {
      assert.equal(page.url(),address);
      assert.deepEqual(errors,[]);
      assert.ok(await find('body').evaluate(el=>el.scrollWidth <= el.clientWidth+1), stage + ' overflow');
      await page.screenshot({path:output+'/'+width+'-'+stage+'.png'});
    }
    try {
      await find('h1').waitFor();
      assert.equal(await find('.record-consent-page').count(), 0);
      await find('#company').waitFor();
      assert.equal(await find('#edition-name,[name=goal-0]').count(), 0);
      assert.equal(await frame.getByText('행사 소개',{exact:true}).getAttribute('href'),menus.intro);
      if (width === 1440) {
        await click('전체 일정');
        await find('#program-date').waitFor();
        await page.evaluate(() => history.back());
        await find('#program-date').waitFor({state:'detached'});
        await find('#company').waitFor();
        await page.evaluate(() => history.forward());
        await find('#program-date').waitFor();
        await click('전시사 명부 검색');
        await find('.directory-list a').first().waitFor();
        const all = await find('#exhibitors').evaluate((panel, expected) => {
          const rows = [];
          const next = panel.querySelector('.result-pages button:last-child');
          do {
            for (const a of panel.querySelectorAll('.directory-list a'))
              rows.push([new URL(a.href).searchParams.get('exhid'), a.textContent]);
            if (next.disabled) break;
            next.click();
          } while (rows.length < expected);
          return rows;
        }, directory.exhibitors.length);
        assert.deepEqual(all, directory.exhibitors.map(row => [row.exhibitor_id, row.official_name]));
        console.log('전시사 등록 번호·이름·순서 대조', all.length);
        await find('#directory-query').fill('dSPACE');
        await find('.directory-list a').first().waitFor();
        await click('기업 정보');
      }
      await find('#company').waitFor();
      if (width === 1440) assert.equal(await find('.site-header .product').innerText(), 'CES 2027');
      assert.equal(await find('[name=business-role]').count(), 0);
      assert.equal(await find('.profile-fields .question-row').count(), 2);
      assert.deepEqual(await find('.ux-form-actions').evaluate(actions => [
        getComputedStyle(actions.previousElementSibling.lastElementChild).borderBottomWidth,
        getComputedStyle(actions).borderTopWidth,
      ]), ['0px','1px']);
      await check('company');
      await find('#company').fill('  ');
      await click('방문 목적 입력');
      assert.ok(await find('#company').evaluate(el=>el.validity.patternMismatch));
      await find('#company').fill('검수기업');
      const technical = width === 390;
      if (technical) {
        await find('#company').fill('한빛센서');
        await find('#sector').selectOption('S04');
        await find('[data-item="P028"]').click();
        assert.equal(await find('#item-query').inputValue(), '차량용 센서');
      }
      await click('방문 목적 입력');
      await find('[name=goal-0]').first().waitFor();
      await check('purpose');
      await find('[name=goal-0][value=' + (technical?'verify':'general') + ']').check();
      if (technical) {
        await click('방문 목적 추가');
        await find('[name=goal-1][value=trends]').check();
        await find('[name=category-1][value="1|224"]').first().check();
      }
      await click('다음 단계 · 방문 조건');
      await find('#must-search').waitFor();
      assert.deepEqual(await find('#must-search').evaluate(el => [
        getComputedStyle(el.closest('.question-row')).borderBottomWidth,
        getComputedStyle(el.closest('form').querySelector('.ux-form-actions')).borderTopWidth,
      ]), ['0px', '1px']);
      if (technical || paid) await find('[name=days][value="2027-01-06"]').check();
      await find('[name=days][value="2027-01-07"]').check();
      await find('[name=held][value=' + (technical?'standard':'none') + ']').check();
      if (technical) {
        await find('#must-search').fill('dSPACE');
        await find('.must-options button').first().click();
        await click('시간 비워 두기');
        await find('#hold-start-0').fill('09:00');
        await find('#hold-end-0').fill('08:00');
        await click('입력 내용 확인');
        assert.match(await find('.ux-error').innerText(),/기존 일정/);
        await find('#hold-end-0').fill('12:00');
      }
      if (paid) {
        await find('#must-search').fill('SDV at Scale');
        await find('.must-options button').first().click();
      }
      await click('입력 내용 확인');
      await check('review');
      assert.equal(await find('.visit-preparation').count(), 0);
      assert.match(await find('.registration-note').innerText(), /만 18세/);
      assert.match(await find('.registration-note a').getAttribute('href'), /^https:\/\/www\.ces\.tech\//);
      assert.doesNotMatch(await find('main').innerText(), /1인 정가|전시 개장 전|전시 09:00/);
      const consent = find('#record-consent');
      assert.equal(await consent.count(), recorded && !paid ? 1 : 0);
      if (recorded && !paid) assert.ok(!await consent.isChecked());
      await click('추천 방문안 보기');
      await find('.pc-stop').first().waitFor();
      await check('recommended');
      assert.match(await find('.route-day[aria-label="2027-01-07"] > h2').textContent(), /전시 09:00–18:00/);
      if (technical || paid) assert.match(await find('.route-day[aria-label="2027-01-06"] > h2').textContent(), /전시 10:00–18:00/);
      if (width === 1440) {
        await page.reload();
        await click('내 방문안');
        await find('.pc-stop').first().waitFor();
      }
      if (width < 600) await find('.step-toggle').click();
      await click('패스 비교');
      await find('.pc-stop').first().waitFor();
      if (paid) {
        await find('[data-pass-choice=tracks]').click();
        assert.match(await find('main').innerText(), /추가금|미확인/);
        assert.equal(await frame.getByText('이 방문안 선택',{exact:true}).filter({visible:true}).count(),0);
        await find('[data-pass-choice=premium]').click();
      }
      await check('comparison');
      await click('이 방문안 선택');
      await find('.print-plan').waitFor({state:'attached'});
      const text = await find('.print-plan').textContent();
      assert.match(text,/방문 근거와 현장 질문/);
      assert.match(text,technical?/dSPACE/:paid?/1,750/:/350/);
      if (paid) assert.match(text,/SDV at Scale/);
      if (technical) assert.match(text,/한빛센서/);
      assert.doesNotMatch((await find('.ux-purpose').innerText()).trim(), /^·/);
      const contact = process.env.IMWEB_CONTACT_URL?.trim();
      const link = frame.getByRole('link',{name:'BNP 상담 신청',exact:true});
      assert.equal(await link.count(), contact ? 1 : 0);
      if (contact) assert.ok((await link.getAttribute('href')) === new URL(contact).href);
      await check('final');
      if (width === 320) {
        // Some in-app browsers throw on window.open instead of returning null.
        await find('body').evaluate(() => {
          const print = window.print, open = window.open;
          window.open = () => { throw new DOMException('Popup blocked'); };
          window.print = () => {
            document.body.dataset.inlinePrint = 'yes';
            window.open = open;
            window.print = print;
          };
        });
        await click('인쇄 / PDF 저장');
        assert.equal(await find('body').getAttribute('data-inline-print'), 'yes');
      }
      // Capture the native dialog request and render the same document with Chrome's PDF backend.
      await find('body').evaluate(el => {
        const win = el.ownerDocument.defaultView;
        const open = win.open.bind(win);
        win.open = (...args) => {
          const popup = open(...args);
          popup.print = () => { popup.document.body.dataset.printRequested = 'yes'; };
          return popup;
        };
      });
      const [paper] = await Promise.all([page.waitForEvent('popup'), click('인쇄 / PDF 저장')]);
      await paper.locator('.brief-row').first().waitFor();
      assert.equal(await paper.locator('body').getAttribute('data-print-requested'),'yes');
      assert.equal(await paper.locator('.print-plan').textContent(),text);
      const pdf = await paper.pdf({preferCSSPageSize:true,printBackground:true,path:output+'/'+width+'.pdf'});
      assert.ok(pdf.length>10000);
      console.log(width, await paper.locator('.brief-row').count(), 'stops', pdf.length, 'PDF bytes');
      await paper.close();
      // Printing the surrounding page must not be limited to the visible iframe.
      if (technical || paid) {
        const hostPdf = await page.pdf({preferCSSPageSize:true,printBackground:true,path:output+'/'+width+'-host.pdf'});
        const pages = hostPdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length ?? 0;
        assert.ok(pages >= 4, '두 날짜의 시간표와 근거 부록을 확인하십시오.');
        await page.locator('#bnp-ces-paper').waitFor({state:'detached'});
        assert.equal(await find('.print-plan').textContent(), text);
      }
      await page.reload();
      await click('내 방문안');
      await find('.print-plan').waitFor({state:'attached'});
      assert.equal(await find('.print-plan').textContent(),text);
      if (width === 1440) {
        await click('방문 목적');
        await click('기업 정보 설정');
        await find('#item-query').fill('센서');
        assert.ok(await find('[data-item=P028]').count() === 1);
        await find('#item-query').fill('');
        await find('#company').fill('검수법인');
        await click('방문 목적 입력');
        await click('최종 방문안');
        await find('.print-plan').waitFor({state:'attached'});
        assert.match(await find('.ux-purpose').innerText(), /^검수법인 · /);
      }
      if (technical) {
        await find('body').evaluate(() => {
          const prefix = 'bnp.imweb.ces27.'+ JSON.parse(sessionStorage.getItem('bnp.imweb.ces27.member'))+'.1.';
          const ed = JSON.parse(sessionStorage.getItem(prefix+'edition.own'));
          ed.snapshot = '0000000000000000';
          sessionStorage.setItem(prefix+'edition.own', JSON.stringify(ed));
          const sub = JSON.parse(sessionStorage.getItem(prefix+'ces2027.answers.submitted'));
          sub.request.version.snapshot = '0000000000000000';
          sessionStorage.setItem(prefix+'ces2027.answers.submitted', JSON.stringify(sub));
        });
        await page.reload();
        await click('최신 자료로 방문 조건 확인');
        await click('입력 내용 확인');
        assert.match(await find('main').innerText(), /한빛센서/);
      }
      if (width === 1440) {
        // Clearing shared devices must still erase the profile preserved on data updates.
        await click('방문 목적');
        await click('입력 지우기');
        await find('#clear-confirm .reset-accept').click();
        await find('#company').waitFor();
        assert.match(await find('main').innerText(), /입력을 지웠습니다\./);
        assert.ok(await find('body').evaluate(() =>
          !Object.keys(sessionStorage).some(key => key.startsWith('bnp.imweb.ces27.') &&
            /\.(businessProfile|draft.own|itinerary.own|ces2027.answers.submitted)$/.test(key))));
        // Entering a new company without reloading must not leak the cleared notice onto /purpose.
        await find('#company').fill('재입력기업');
        await click('방문 목적 입력');
        await find('[name=goal-0][value=general]').waitFor();
        assert.doesNotMatch(await find('main').innerText(), /입력을 지웠습니다\./);
        await click('입력 지우기');
        await find('#clear-confirm .reset-accept').click();
        await find('#company').waitFor();
        // Direct navigation to #/review without a company must return to company setup.
        await find('body').evaluate(() => {
          const m = JSON.parse(sessionStorage.getItem('bnp.imweb.ces27.member'));
          const prefix = 'bnp.imweb.ces27.' + m + '.1.';
          sessionStorage.setItem(prefix + 'ces2027.answers', JSON.stringify({
            travel: { party: '1', attendeeRoles: [], firstVisit: 'unknown', total: '', lodging: '', support: '', note: '', blockedTimes: [] },
            windows: [{ date: '2027-01-07', range: 'full', start: '09:00', end: '17:00' }],
            unknown: false, count: '', pass: 'none', tracks: [], tickets: [], fee: 'undecided', amount: '', policy: 'target',
            date: '2026-12-24', delegation: 'none', preference: '', density: '',
            goals: [{ kind: 'general', standard: '', requiredUse: '', explicitUse: true, businessId: 'imweb', item: '', role: '', goal: 'trends', products: [], topics: ['general'], categories: [], markets: [], custom: false, marketFree: false, undecided: false }],
          }));
          location.hash = '#/review';
          window.dispatchEvent(new PopStateEvent('popstate'));
        });
        await find('#company').waitFor();
        await find('body').evaluate(() => {
          const m = JSON.parse(sessionStorage.getItem('bnp.imweb.ces27.member'));
          sessionStorage.removeItem('bnp.imweb.ces27.' + m + '.1.ces2027.answers');
        });
        await page.reload();
        await click('전체 일정');
        await find('#program-date').selectOption('2027-01-08');
        await frame.getByRole('button',{name:'방문 계획에 담기'}).first().click();
        assert.equal(await find('.record-consent-page').count(), 0);
        await find('#company').fill('일정 선택 기업');
        await click('방문 목적 입력');
        await find('[name=goal-0][value=general]').waitFor();
        assert.match(await find('main').innerText(),/직접 선택한 활동/);
        await page.evaluate(() => history.back());
        await find('#company').waitFor();
        await page.evaluate(() => history.back());
        await find('#program-date').waitFor();
        await page.evaluate(() => history.back());
        await find('#company').waitFor();
        // In-app browsers that prohibit history writes must keep navigation inside the widget.
        await find('body').evaluate(() => {
          history.pushState = history.replaceState = () => {throw new DOMException('No History API')};
        });
        await click('전체 일정');
        await find('#program-date').waitFor();
        await click('기업 정보');
        await find('#company').waitFor();
        assert.equal(page.url(), address);
      }
      assert.deepEqual(errors,[]);
    } catch (error) {
      console.error(width,errors, (await find('body').innerText({timeout:1000}).catch(()=>'' )).slice(-420));
      throw error;
    } finally { await page.close(); }
  }
} finally {
  await browser.close();
  host.close();
}
