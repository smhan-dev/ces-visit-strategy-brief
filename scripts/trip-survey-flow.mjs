import assert from 'node:assert/strict';

// Drive the public sensor example through the same survey, comparison and final plan as a customer.
export async function tripSurveyFlow(page, base) {
  await page.goto(base + '/vehicles');
  await page.goto(base + '/brief');
  const reset = page.getByRole('button', { name: '예시 처음 값으로' });
  await reset.click();
  await page.locator('#f-budget-undecided').check();
  await page.getByRole('button', { name: '다음 단계 · 방문 목적' }).click();
  await page.getByRole('button', { name: '추천 기업·활동 보기' }).click();
  const priority = page.getByRole('combobox', { name: /SDV at Scale.*방문 우선순위/ });
  await priority.selectOption('must');
  await page.getByRole('link', { name: '패스별 방문안 비교', exact: true }).click();
  const message = await page.locator('.trip-answer').innerText();
  assert.match(message, /Connect2Car/);
  assert.match(message, /Premium/);
  assert.match(message, /어느 쪽이 저렴한지/);
  assert.match(message, /SDV at Scale/);
  assert.notEqual(await page.locator('.pc-selected').getAttribute('data-current-choice'), 'standard');
  await page.locator('[data-pass-choice="standard"]').click();
  assert.match(await page.locator('.trip-answer').innerText(), /어느 쪽이 저렴한지/);

  await page.goto(base + '/brief');
  const back = page.getByRole('button', { name: '이전 단계' });
  if (await back.count()) await back.click();
  await page.locator('#f-availStart').fill('11:00');
  await page.locator('#f-availEnd').fill('11:40');
  await page.getByRole('button', { name: '방문일 추가' }).click();
  const day = page.locator('.extra-dates fieldset').first();
  await day.locator('select').selectOption('2027-01-07');
  await day.getByLabel('시작').fill('10:30');
  await day.getByLabel('종료').fill('10:55');
  await page.getByRole('button', { name: '다음 단계 · 방문 목적' }).click();
  await page.locator('#company-context').fill('센서 모듈 공급을 희망하며 샘플 공급도 논의합니다.');
  await page.getByRole('button', { name: '방문 목표 · 샘플 공급 적용' }).click();
  assert.ok(await page.locator('input[name="r-nextStep"][value="sample-supply"]').isChecked());
  await page.getByRole('button', { name: '다른 제품·출장 목적 추가' }).click();
  const goal = page.locator('.secondary-objective').first();
  await goal.getByLabel('제품·기술', { exact: true }).selectOption('food-analysis');
  await goal.getByLabel('만나고 싶은 상대').selectOption('distributor');
  await goal.getByLabel(/희망 시장/).fill('미국, 일본');
  await page.getByRole('button', { name: '추천 기업·활동 보기' }).click();
  assert.match(await page.locator('main').innerText(), /2순위 · 식품 분석·검사 기기 · 해외 유통사/);
  assert.match(await page.locator('main').innerText(), /일본 시장/);
  assert.match(await page.locator('main').innerText(), /BNP 확인 요청 · 센서 모듈 공급/);
  await page.getByRole('link', { name: '패스별 방문안 비교', exact: true }).click();
  await page.locator('[data-pass-choice="tracks"]').click();
  const days = page.locator('.pc-selected > section[aria-label]');
  assert.equal(await days.count(), 2);
  assert.match(await days.nth(0).innerText(), /SDV at Scale/);
  assert.match(await days.nth(1).innerText(), /dSPACE/);
  await page.getByRole('button', { name: '이 방문안 선택' }).click();
  await page.reload();
  assert.equal(await page.locator('h1').innerText(), '최종 방문안');
  assert.equal(await days.count(), 2);
  assert.equal(await page.locator('.pc-venue-map .pin').count(), 2);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
}
