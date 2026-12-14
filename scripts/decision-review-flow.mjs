import assert from 'node:assert/strict';

// Restore saved customer inputs at the comparison entry. Verify the decision and the exact status sent to consultation.
export async function reviewDecisionFlow(page, base) {
  await page.goto(base + '/example');
  const draft = await page.evaluate(() => JSON.parse(sessionStorage.getItem('cesbrief.v1.draft.sensor-example')));
  const targets = draft.targets.map((t) => (t.refId === 'session-sdv-scale' ? { ...t, priority: 'must' } : t));
  async function load(extra) {
    await page.evaluate(
      (data) => {
        sessionStorage.setItem('cesbrief.v1.draft.sensor-example', JSON.stringify(data));
        sessionStorage.removeItem('cesbrief.v1.passChoice.sensor-example');
      },
      { ...draft, targets, ...extra },
    );
    await page.goto(base + '/compare');
    return page.locator('.trip-answer').innerText();
  }
  const comparison = await load({ budgetText: '2000' });
  assert.match(comparison, /Connect2Car/);
  assert.match(comparison, /\$1,400/);
  assert.match(comparison, /Premium/);
  assert.doesNotMatch(comparison, /Premium 구매를 권합니다/);
  assert.match(await load({ budgetText: '1000' }), /\$650/);
  assert.match(
    await load({ targets: [{...targets[0],priority:'must'}], optionalCompanyVisits:['0013A00001eXqrVQAS/meeting'], companyVisits: ['0013A00001eXqrVQAS/meeting'] }),
    /별도로 확인할 요청/,
  );
  assert.match(await page.locator('.pc-selected').innerText(), /미팅 신청 준비/);
  assert.match(await page.locator('.pc-counts').first().innerText(), /필수 1\/1/);
  await load({
    visitDays: [
      { date: '2027-01-06', availStart: '11:00', availEnd: '11:40' },
      { date: '2027-01-07', availStart: '10:30', availEnd: '10:55' },
    ],
  });
  await page.locator('[data-pass-choice="premium"]').click();
  await page.getByRole('button', { name: '예산 초과 대안 자세히 보기' }).click();
  await page.waitForURL('**/plan');
  await page.reload();
  assert.equal(await page.locator('main h1').innerText(), '예산 초과 대안');
  assert.equal(
    await page.evaluate(
      () => JSON.parse(sessionStorage.getItem('cesbrief.v1.passChoice.sensor-example')).confirmedFor,
    ),
    null,
  );
  await page.getByRole('button', { name: 'BLT 상담 신청' }).click();
  const receipt = await page.locator('.ops-plan').innerText();
  assert.match(receipt, /상한 초과/);
  assert.match(receipt, /\$1,750/);
  assert.match(receipt, /상한 \$350/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
}
