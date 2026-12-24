// Test the shipped snippets against a local host with separate page and form checks.
// This does not certify the live Imweb site's configuration.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { gunzipSync } from 'node:zlib';
import { preview } from './imweb-preview.mjs';

const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const dir = 'artifacts/imweb/';
const inspect = name => {
  const text = readFileSync(dir+name+'-widget.txt','utf8');
  assert.ok(text.length <= 1_000_000);
  const encoded = text.match(/const encoded = '([\w-]+)'/)[1];
  return text + gunzipSync(Buffer.from(encoded,'base64url')).toString('utf8');
};
const intro = inspect('intro');
const planner = inspect('planner');
for (const value of ['ces-directory','bnp-ces-2027','SITE_FORM','MEMBER_UID','record-consent','dSPACE','ces27-exhibit-', 'sessionStorage'])
  assert.ok(!intro.includes(value), 'Public artifact contains ' + value);
assert.ok(planner.includes('ces-directory') && !planner.includes('data:image/webp;base64,'));
assert.ok(!intro.includes('__trial/') && !planner.includes('__trial/'));
console.log('두 설치 파일의 압축 해제 후 공개 범위 확인');

const browser = await chromium.launch({executablePath:process.env.CHROME_PATH});
const {base,menus,counts,close} = await preview();
const context = await browser.newContext();
const errors = [];
const open = async () => {
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror',e=>errors.push(e.name));
  await page.route('**/*',route => {
    if(new URL(route.request().url()).origin===base) return route.continue();
    errors.push('unexpected outbound request');
    return route.abort();
  });
  return page;
};
async function denied(status) {
  for (const path of [menus.planner,menus.record].filter(Boolean)) {
    const response=await context.request.get(base+path);
    assert.equal(response.status(),status);
    const html=await response.text();
    assert.ok(!html.includes('bnp-ces-2027') && !html.includes('addFormTrial'));
  }
  const submit=await context.request.post(base+'/__trial/record',{headers:{Origin:base}});
  assert.equal(submit.status(),403);
}
try {
  const page=await open();
  const frame=page.frameLocator('iframe').first();
  const find=sel=>frame.locator(sel);
  const click=text=>page.getByText(text,{exact:true}).click();
  const inside=text=>frame.getByText(text,{exact:true}).filter({visible:true}).first().click();
  const ready=async()=>{await find('#edition-name').waitFor();await find('.event-figure img').evaluate(img=>img.decode())};
  for(const width of [320,390,768,1024,1440]){
    await page.setViewportSize({width,height:900});
    await page.goto(base+menus.intro+'#/recommend');
    await ready();
    assert.equal(await find('#company,#record-consent,#ces-directory,[name=goal-0]').count(),0);
    assert.equal(await page.evaluate(()=>sessionStorage.length),0);
    assert.ok(await find('body').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth+1));
    await page.waitForFunction(()=>{const f=document.querySelector('iframe');return f && f.clientHeight>=f.contentDocument.body.scrollHeight-1});
    if (width === 390) {
      const beforeH = await page.evaluate(() => document.querySelector('iframe').clientHeight);
      await find('.service-info summary').click();
      await page.waitForFunction(h => {
        const f = document.querySelector('iframe');
        return f && f.clientHeight > h && f.clientHeight >= f.contentDocument.body.scrollHeight;
      }, beforeH);
      await find('.service-info summary').click();
      await page.waitForFunction(h => document.querySelector('iframe').clientHeight <= h + 1, beforeH);
    }
    assert.equal(await frame.getByText('방문 계획 신청',{exact:true}).getAttribute('href'),menus.apply);
    assert.equal(await frame.getByText('승인 회원 입장',{exact:true}).getAttribute('href'),menus.planner);
    await page.screenshot({path:dir+width+'-intro.png',fullPage:true});
  }
  await denied(401);
  // Even a signed-in user cannot start the planner when pasted into the wrong menu.
  const wrong = await open();
  await wrong.route(base+'/__trial/misplaced', route => route.fulfill({
    contentType:'text/html; charset=utf-8',
    body:`<script>window.MEMBER_UID='virtual-a'</script>${readFileSync(dir+'planner-widget.txt','utf8')}`,
  }));
  await wrong.goto(base+'/__trial/misplaced');
  assert.equal(await wrong.locator('iframe').count(),0);
  assert.match(await wrong.locator('#bnp-ces-2027').innerText(),/전용 메뉴/);
  await wrong.route(base + menus.planner.toUpperCase(), route => route.fulfill({
    contentType:'text/html; charset=utf-8',
    body:`<script>window.MEMBER_UID='virtual-a'</script>${readFileSync(dir+'planner-widget.txt','utf8')}`,
  }));
  await wrong.goto(base + menus.planner.toUpperCase());
  await wrong.frameLocator('iframe').first().locator('#company').waitFor();
  await wrong.close();
  await inside('승인 회원 입장');
  await page.waitForURL(base+menus.planner);
  assert.equal(await page.locator('#bnp-ces-2027').count(),0);
  await page.goBack();
  await ready();
  await inside('방문 계획 신청');
  await page.waitForURL(base+menus.apply);
  await click('가상 회원 A 로그인');
  await page.getByText('가상 신청 접수',{exact:true}).waitFor();
  await denied(403);
  assert.equal((await context.request.post(base+'/__trial/approve',{headers:{Origin:base}})).status(),403);
  await click('가상 신청 접수');
  await page.getByText('BNP 승인 대기',{exact:true}).waitFor();
  await denied(403);
  console.log('비회원·가입 회원·대기 회원의 메뉴 직접 접근과 제출 거부 확인');
  await click('시험 승인');
  await click('방문 계획 열기');
  await find('#company').waitFor();
  await inside('행사 소개');
  await page.waitForURL(base+menus.intro);
  await ready();
  await inside('승인 회원 입장');
  await find('#company').fill('가상기업 갑');
  await inside('방문 목적 입력');
  await find('[name=goal-0][value=general]').check();
  await inside('다음 단계 · 방문 조건');
  await find('[name=days][value="2027-01-07"]').check();
  await find('[name=held][value=none]').check();
  await inside('입력 내용 확인');
  assert.deepEqual(counts,{forms:0,records:0});
  if (menus.record) await find('#record-consent').check();
  else assert.equal(await find('#record-consent').count(),0);
  await inside('추천 방문안 보기');
  await find('.pc-stop').first().waitFor();
  await find('.record-frame').waitFor({state:'detached'});
  await find('.phone-confirm').filter({visible:true}).first().click();
  await find('.print-plan').waitFor({state:'attached'});
  await find('.record-frame').waitFor({state:'detached'});
  assert.equal(counts.records,menus.record?2:0);
  const paper=await find('.print-plan').textContent();
  await page.reload();
  await inside('내 방문안');
  assert.equal(await find('.print-plan').textContent(),paper);
  console.log('승인 후 최초 추천·최종안·새로고침 복원 확인 · 모의 기록',counts.records);
  const other=await open();
  if (menus.record) await other.goto(base+menus.record);
  const staff=await open();
  await staff.goto(base+menus.apply);
  await staff.getByText('시험 승인 철회',{exact:true}).click();
  await staff.getByText('승인 철회',{exact:true}).waitFor();
  await denied(403);
  if(menus.record) assert.equal(await other.evaluate(async()=>(await fetch('/__trial/record',{method:'POST'})).status),403);
  await page.bringToFront();
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  await page.getByText('CES 이용 승인이 필요합니다',{exact:true}).waitFor();
  assert.equal(await page.locator('iframe').count(),0);
  assert.ok(await page.evaluate(()=>!JSON.stringify({...sessionStorage}).includes('가상기업 갑')));
  await page.goto(base+menus.apply);
  await click('로그아웃');
  await ready();
  await inside('방문 계획 신청');
  await click('가상 회원 B 로그인');
  await denied(403);
  await click('가상 신청 접수');
  await click('시험 승인');
  await click('방문 계획 열기');
  assert.equal(await find('#company').inputValue(),'');
  assert.equal(await frame.getByText('내 방문안',{exact:true}).count(),0);
  assert.equal(counts.records,menus.record?2:0);
  assert.deepEqual(errors,[]);
  console.log('승인 철회·기존 화면 복귀·기존 양식 제출 거부·계정 교체 확인');
} finally {
  await browser.close();
  close();
}
