// Synthetic information only. Run after building the customer site and starting its local preview.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE||'playwright-core');
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
const address='http://127.0.0.1:'+(process.env.PORT||47727);
const out='artifacts/visit-intake';
mkdirSync(out,{recursive:true});
try {
 for(const width of [390,1440,320]){
  const page=await browser.newPage({viewport:{width,height:900},hasTouch:width<600,isMobile:width<600});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(8000);
  const $=selector=>page.locator(selector);
  const click=async text=>page.getByText(text,{exact:true}).first().click();
  const check=async stage=>{
    await page.evaluate(()=>document.fonts.ready);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,stage);
    await page.screenshot({path:out+'/'+width+'-'+stage+'.png',fullPage:true});
  };
  try {
   // Customer-facing static pages must never simulate approval, even on localhost.
   await page.goto(address+'/');
   assert.equal(await $('.event-actions a[href="/apply"]').count(), 0);
   await page.goto(address+'/apply');
   assert.equal(await $('#apply-company').count(), 0);
   assert.match(await $('main').innerText(), /현재 온라인 신청을 받을 수 없습니다/);
   assert.doesNotMatch(await $('body').textContent(), /체험|검수용|운영자 미리보기|접수 완료/);
   await page.addInitScript(() => { window.__CES_TEST_FORMS__ = true; });
   await page.goto(address+'/');
   assert.equal(await $('.footer-brand').getAttribute('href'), 'https://bnpvc.com/');
   await click('방문안 예시 보기');
   await $('.course-picker').waitFor();
   await click('조건 수정');
   await $('#registration').waitFor({state:'attached'});
   await click('방문 목적 수정');
   assert.ok(await $('[name=goal-0][value=trends]').isChecked());
   assert.equal(await page.evaluate(()=>sessionStorage.getItem('cesbrief.v1.ces2027.answers')),null);
   await page.goto(address+'/apply');
   await $('#apply-company').fill('마루물류연구소');
   await $('#apply-english-name').fill('Maru Logistics Lab');
   await $('#apply-person').fill('김예시');
   await $('#apply-email').fill('visit@example.org');
   await $('#apply-job').selectOption('사업개발');
   await click('기업 특성 입력');
   assert.ok(await $('#apply-position').evaluate(el=>el.validity.valueMissing));
   await $('#apply-position').fill('사업개발팀 팀장');
   await check('company');
   await click('기업 특성 입력');
   await $('#description-0').fill('물류센터의 피킹과 운반을 담당하는 자율주행 물류 로봇과 관제 소프트웨어를 자체 개발합니다.');
   await $('.website-helper summary').click();
   await $('#website-extract').fill('물류 로봇을 개발합니다.');
   await click('설명으로 분야 찾기');
   for(const code of ['S03','R01','P041']) await $('#suggest-0-'+code).click();
   // Dependent item lists must not push the active role away from the user's pointer.
   const role = $('[name=roles-0][value=R03]');
   await role.evaluate(input => input.scrollIntoView({block:'center'}));
   const roleTop = (await role.boundingBox()).y;
   for (const checked of [true, false]) {
     await role.setChecked(checked);
     await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
     assert.ok(Math.abs((await role.boundingBox()).y - roleTop) <= 2, '사업 역할의 선택 위치 유지');
   }
   await $('#stage').selectOption('고객 실증');
   await $('[name=customerGroups][value=기업]').check();
   await check('profile');
   await click('신청 내용 확인');
   assert.match(await $('main').innerText(),/사업개발팀 팀장/);
   assert.match(await $('main').innerText(),/물류 로봇/);
   await click('이용 신청 제출');await click('승인 후 화면 체험');await click('방문 목적 입력');
   assert.equal(new URL(page.url()).pathname,'/purpose');
   await $('[name=goal-0][value=trends]').check();
   await $('#visit-note').fill('미국 물류 시장에서 휴머노이드 로봇을 활용하는 방법을 조사하고 싶습니다.');
   await $('.visit-ideas button').filter({hasText:'로보틱스'}).last().click();
   assert.ok(await $('input[name=category-0][value="1|215"]').isChecked());
   await click('방문 목적 추가');
   await $('[name=goal-1][value=general]').check();
   await check('purpose');
   await click('다음 단계 · 방문 조건');
   await $('[name=days][value="2027-01-07"]').check();
   await $('[name=held][value=none]').check();
   await $('#party-size').fill('3');
   await $('#first-visit').selectOption('yes');
   await $('[name=attendee-role][value="연구개발·기술"]').check();
   await click('시간 비워 두기');
   await $('#hold-start-0').fill('10:00');
   await $('#hold-end-0').fill('09:00');
   await click('입력 내용 확인');
   assert.match(await $('.ux-error').innerText(),/기존 일정/);
   await $('#hold-end-0').fill('12:00');
   await $('.visit-extra summary').click();
   await $('#trip-budget').fill('8,000');
   await $('#lodging').fill('라스베이거스 스트립');
   await $('#support').fill('통역 문의');
   await $('#must-search').fill('dSPACE');
   await $('.must-options button').first().click();
   await page.evaluate(()=>{
     const key='cesbrief.v1.ces2027.answers';
     const draft=JSON.parse(sessionStorage.getItem(key));
     draft.date='2026-12-01';
     sessionStorage.setItem(key,JSON.stringify(draft));
   });
   await page.reload();
   assert.ok(await $('#registration').evaluate(el=>el.value===el.min && el.validity.valid));
   await check('conditions');
   await click('입력 내용 확인');
   await page.reload();
   assert.equal(new URL(page.url()).pathname,'/review');
   for(const t of ['로보틱스','3명','첫 방문','10:00–12:00','8,000','통역 문의','dSPACE','등록 전 확인사항'])
     assert.ok((await $('main').innerText()).includes(t),t);
   await check('review');
   await click('방문 목적·분야 수정');
   assert.match(await $('#visit-note').inputValue(),/휴머노이드/);
   await click('다음 단계 · 방문 조건');
   await click('입력 내용 확인');
   await click('추천 방문안 보기');
   await $('.pc-stop').first().waitFor();
   const request=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('cesbrief.v1.ces2027.answers.submitted')).request);
   assert.equal(request.visitContext.totalBudgetUsd,8000);
   assert.equal(request.budgetUsd,null);
   assert.equal(request.primary.categories[0],'1|215');
   assert.equal(request.blockedTimes.length,1);
   assert.ok(!JSON.stringify(request).includes('visit@example.org'));
   const times=await $('.pc-stop .pc-time').allTextContents();
   assert.ok(times.length>0);
   for(const t of times) {
     const m=t.match(/(\d\d:\d\d)–(\d\d:\d\d)/);
     assert.ok(m && (m[2]<='10:00'||m[1]>='12:00'),t);
   }
   await check('recommended');
   assert.match(await $('main').innerText(),/3명 모두 같은 입장 조건일 때/);
   assert.match(await $('main').innerText(),/기존 일정 · 10:00–12:00/);
   await page.goto(address+'/purpose');
   await click('입력 지우기');
   await click('지우기');
   await $('[name=goal-0][value=general]').check();
   assert.equal(await $('[name=market-0]').count(),0);
   assert.equal(await $('[name=target-0]').count(),0);
   assert.equal(await $('#visit-note').inputValue(),'');
   assert.match(await $('.planner-heading').innerText(),/마루물류연구소/);
   await click('다음 단계 · 방문 조건');
   assert.equal(await $('#party-size').inputValue(),'1');
   await $('[name=days][value="2027-01-07"]').check();
   await $('[name=held][value=none]').check();
   await click('입력 내용 확인');
   await click('추천 방문안 보기');
   await $('.pc-stop').first().waitFor();
   assert.match(await $('.proposal-verdict').innerText(),/CES 종합 관람/);
   assert.ok(await $('.pc-stop').count()>=2);
   assert.doesNotMatch(await $('.proposal-verdict').innerText(),/주목적 미충족|거래 의향/);
   await check('general');
   await click('이 방문안 선택');
   assert.equal(await $('h1').innerText(),'최종 방문안');
   assert.match(await $('main').innerText(),/이동시간 확인 필요|도착 시각 미확인/);
   // Preserve and display receipt names when updating a CES draft during the event.
   await page.goto(address+'/brief');
   await $('[name=held][value=standard]').check();
   await page.locator('details:has(input[name=tracks]) > summary').click();
   const legacy = 'CONNECTIONS Summit: Business of Smart Home';
   const oldTrack = page.getByRole('checkbox',{name:legacy,exact:false});
   await oldTrack.check();
   await $('[name=tracks][value=Health]').check();
   await $('[name=days][value="2027-01-06"]').check();
   await $('[name=days][value="2027-01-08"]').check();
   await page.clock.setFixedTime(new Date('2027-01-07T19:00:00Z'));
   await page.evaluate(() => {
     const k = 'cesbrief.v1.edition.own';
     const marker = JSON.parse(JSON.parse(sessionStorage.getItem(k)));
     sessionStorage.setItem(k,JSON.stringify(JSON.stringify({...marker,ledger:'prior'})));
   });
   await page.reload();
   await click('최신 자료로 방문 조건 확인');
   assert.ok(await oldTrack.isChecked());
   assert.ok(await $('[name=tracks][value=Health]').isChecked());
   assert.ok(!await $('[name=tracks][value="Smart Home"]').isChecked());
   assert.ok((await $('#registration').inputValue())<'2027-01-06');
   await oldTrack.uncheck();
   assert.ok(!await oldTrack.isChecked());
   await oldTrack.check();
   await click('입력 내용 확인');
   await click('추천 방문안 보기');
   await $('.pc-stop').first().waitFor();
   assert.match(await $('main').textContent(),/CONNECTIONS Summit/);
   const migrated=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('cesbrief.v1.ces2027.answers.submitted')).request);
   assert.deepEqual(migrated.visitDays.map(d=>d.date),['2027-01-06','2027-01-07','2027-01-08']);
   assert.ok(migrated.ownedTracks.includes(legacy));
   assert.deepEqual(errors,[]);
   console.log('PASS',width,times.length);
  }catch(err) {
   console.log('FAIL',width,new URL(page.url()).pathname,err.message.slice(0,170),errors.slice(0,2));
   await page.screenshot({path:out+'/'+width+'-problem.png',fullPage:true});process.exitCode=1;
  }finally{await page.close();}
 }
}finally{await browser.close();}
