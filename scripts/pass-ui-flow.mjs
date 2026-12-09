import assert from 'node:assert/strict';

/** 한 고객이 고른 유료 대안이 지도·최종안·운영자 접수까지 일치하는지 확인한다. */
export async function passUiFlow(page, base) {
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  await page.goto(base + '/');
  await page.getByRole('link', {name: '패스 비교 예시 보기'}).click();
  await page.waitForURL('**/compare');
  const stops = page.locator('.pc-timeline [data-activity-id]');
  assert.match(await stops.first().innerText(), /The Courage to Pivot/);
  const budgetOption = page.locator('[data-pass-choice="tracks/over-limit"]');
  await budgetOption.click();
  assert.equal(await budgetOption.getAttribute('aria-pressed'), 'true');
  assert.match(await stops.first().innerText(), /Grocery Rewired/);
  assert.match(await budgetOption.innerText(), /\$349[\s\S]*미확인/);
  assert.match(await budgetOption.innerText(), /상한 초과/);
  assert.equal(await page.locator('.pc-venue-map .pin').count(), await stops.count());
  assert.equal(await overflow(), false);

  await page.getByRole('button', {name:'예산 초과 대안 자세히 보기'}).click();
  await page.waitForURL('**/plan');
  await page.reload();
  assert.match(await stops.first().innerText(), /Grocery Rewired/);
  assert.doesNotMatch(await page.locator('.pc-selected-head h2').innerText(), /Vehicle Tech/);
  await page.getByRole('button',{name:'BLT 상담 신청'}).click();
  const contactPlan = await page.locator('.ops-plan').innerText();
  assert.match(contactPlan, /Grocery Rewired/);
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
  assert.equal(await stops.getAttribute('data-activity-id'), 'ces27-booth-0013000001NBPgYAAX-B-1-20154');
  await page.locator('[data-pass-choice="tracks"]').click();
  assert.equal(await stops.count(), 2);
  assert.match(await stops.last().innerText(), /The Invisible Health System/);
  assert.equal(await page.locator('.pc-venue-map .pin').count(), 2);
  await page.locator('.pc-venue-map .pin[data-stop="2"]').click();
  assert.equal(await stops.last().locator('button[data-stop]').getAttribute('aria-pressed'), 'true');
  await stops.last().locator('summary').click();
  assert.match(await stops.last().innerText(), /Central 2 Entrance/);

}
