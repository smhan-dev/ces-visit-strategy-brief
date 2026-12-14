import assert from 'node:assert/strict';

/** 한 고객이 고른 유료 대안이 지도·최종안·운영자 접수까지 일치하는지 확인한다. */
export async function passUiFlow(page, base) {
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  await page.goto(base + '/');
  await page.locator('main a[href$="/example"]').first().click();
  await page.getByRole('link',{name:'기업·활동 수정'}).click();
  await page.waitForURL('**/booths');
  const booth = page.locator('.cand[data-activity="booth-dspace"]');
  await booth.locator('[data-act="none"]').click();
  assert.equal(await page.locator('.loc-zones dd').filter({hasText:'dSPACE'}).count()>0,false);
  await booth.locator('[data-act="picked"]').click();
  assert.match(await page.locator('.loc-zones').innerText(), /dSPACE/);
  assert.match(await page.locator('.loc-zones dd').filter({hasText:'dSPACE'}).locator('a').first().getAttribute('href'), /floorplan.*hallID=NN/);
  const boothButtons = await booth.locator('.cand-actions button:visible').evaluateAll(buttons=>
    buttons.map(b=>Math.round(b.getBoundingClientRect().top)));
  assert.equal(new Set(boothButtons).size,1,'부스 선택·제외·취소 버튼은 같은 줄을 사용합니다.');
  await page.locator('select[aria-label*="dSPACE"][aria-label*="우선순위"]').selectOption('nice');
  await page.getByRole('link', {name:'패스별 방문안 비교', exact:true}).click();
  await page.waitForURL('**/compare');
  const stops = page.locator('.pc-timeline [data-activity-id]');
  const stopIds = () => stops.evaluateAll(rows => rows.map(row => row.dataset.activityId));
  const basicStops = ['session-ey-disposable-car', 'booth-dspace'];
  const trackStops = ['session-sdv-scale', 'booth-dspace'];
  assert.deepEqual(await stopIds(), basicStops);
  assert.match(await stops.first().innerText(), /W232/);
  assert.match(await stops.last().innerText(), /4401/);
  await page.goto(base + '/example');
  await page.waitForURL('**/compare');
  assert.deepEqual(await stopIds(), basicStops);
  await page.locator('[data-pass-choice="premium"]').click();
  assert.match(await page.locator('.switch-facts').innerText(), /\$1,400 추가/);
  const budgetOption = page.locator('[data-pass-choice="tracks"]');
  await budgetOption.click();
  const prices = await page.locator('.pc-price').evaluateAll(prices => prices.map(price=>Math.round(price.getBoundingClientRect().left)));
  assert.equal(new Set(prices).size,1,'세 가지 패스의 금액은 같은 열에서 시작합니다.');
  assert.equal(await budgetOption.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await stopIds(), trackStops);
  assert.match(await stops.first().innerText(), /W218/);
  assert.match(await stops.last().innerText(), /4401/);
  assert.match(await budgetOption.innerText(), /\$350[\s\S]*미확인/);
  assert.match(await budgetOption.innerText(), /상한 초과/);
  assert.match(await page.locator('.switch-facts').innerText(), /차액 확인 필요/);
  assert.match(await page.locator('.switch-event').filter({hasText:'겹쳐 제외'}).innerText(), /W232/);
  assert.match(await page.locator('.switch-event').filter({hasText:'W218'}).innerText(), /추가/);
  assert.match(await page.locator('.pc-stop .pc-leg').first().innerText(), /이동시간 확인 필요/);
  assert.equal(await page.locator('.pc-venue-map .pin').count(), await stops.count());
  assert.equal(await overflow(), false);

  await page.getByRole('button', {name:'예산 초과 대안 자세히 보기'}).click();
  await page.waitForURL('**/plan');
  await page.reload();
  if(page.viewportSize().width<=600)await page.locator('button[data-mode=agenda]').click();
  assert.deepEqual(await stopIds(), trackStops);
  assert.match(await stops.first().innerText(), /W218/);
  assert.match(await stops.last().innerText(), /4401/);
  assert.match(await page.locator('.pc-selected-head h2').innerText(), /Connect2Car/);
  if (page.viewportSize().width <= 600) {
    const [consult,back,print] = await page.locator('.pc-final .pc-actions .btn').evaluateAll(actions=>
      actions.map(el=>{const r=el.getBoundingClientRect();return {y:r.y,width:r.width,height:r.height};}));
    assert.ok(consult.y < back.y && consult.width > back.width,'모바일의 상담 버튼은 독립된 첫 줄입니다.');
    assert.ok(back.y === print.y && back.height === print.height && Math.abs(back.width-print.width)<1);
  }
  await page.getByRole('button',{name:'상담 신청 체험'}).click();
  const contactPlan = await page.locator('.ops-plan').innerText();
  assert.match(contactPlan, /SDV at Scale/);
  assert.match(contactPlan, /dSPACE/);
  assert.match(contactPlan, /Connect2Car/);
  await page.getByLabel('요청 사항').fill('현장 발표 참석 조건을 확인하고 싶습니다.');
  await page.getByRole('button',{name:'예시 상담 접수'}).click();
  await page.getByRole('link',{name:'운영자 접수함 보기'}).click();
  assert.equal(await page.locator('.ops-plan').innerText(),contactPlan);
  assert.equal(await overflow(), false);
  await page.getByLabel('담당자', {exact:true}).fill('예시 담당자');
  await page.getByLabel('진행 상태').selectOption({label:'검토 중'});
  await page.locator('.ops-detail form button[type=submit]').click();
  await page.reload();
  assert.equal(await page.getByLabel('진행 상태').inputValue(),'검토 중');
  assert.equal(await page.getByLabel('담당자', {exact:true}).inputValue(),'예시 담당자');
  await page.goto(base + '/tour');
  assert.match(await page.locator('.trip-answer').innerText(), /가격 확인/);
  assert.equal(await stops.first().getAttribute('data-activity-id'), 'ces27-booth-0013000001NBPgYAAX-B-1-20154');
  await page.locator('[data-pass-choice="tracks"]').click();
  assert.equal(await stops.count(), 2);
  assert.match(await stops.last().innerText(), /The Invisible Health System/);
  assert.equal(await page.locator('.pc-venue-map .pin').count(), 2);
  if(page.viewportSize().width<=600)await page.locator('button[data-mode="places"]').click();
  await page.locator('.pc-venue-map .pin[data-stop="2"]').click();
  assert.equal(await stops.last().locator('button[data-stop]').getAttribute('aria-pressed'), 'true');
  if(page.viewportSize().width<=600)await page.locator('button[data-mode=agenda]').click();
  await stops.last().locator('summary').click();
  assert.match(await stops.last().innerText(), /Central 2 Entrance/);

}
