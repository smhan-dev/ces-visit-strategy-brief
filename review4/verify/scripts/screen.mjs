// 이번 수정으로 바뀐 화면 문구를 실제 화면에서 확인한다(저장소에 넣지 않는 검증용).
import { join } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { startServer } from '../scripts/serve.mjs';
import { briefToDraft } from '../dist/assets/js/engine/validate.js';
import { EXAMPLE_HANBIT } from '../dist/assets/js/data/examples.js';
import { visitChoices } from '../dist/assets/js/events/ces2027/visits.js';

const pw = await import(pathToFileURL(join(process.env.PLAYWRIGHT_CORE, 'index.mjs')).href);
const { chromium } = pw.default ?? pw;
const out = join(process.cwd(), 'verify/out/screen');
mkdirSync(out, { recursive: true });
const server = await startServer(0);
const baseUrl = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });

const base = (over) => ({ ...EXAMPLE_HANBIT, interests: [], interestCompanies: [], targets: [], date: '2027-01-07', availStart: '09:00', availEnd: '18:00',
  registrationDate: '2026-12-08', budgetUsd: null, heldPass: 'premium', ...over });
const S = (refId, priority = 'must') => ({ kind: 'session', refId, priority });
const exx = visitChoices('001Pp00002UWP94IAH').find((v) => v.activityId).id;
const ley = visitChoices('0014V00003NBBl1QAH').find((v) => v.activityId).id;
const cases = [
  ['selected-budget', base({ heldPass: 'none', targets: [S('CES27-3f5258f49d1b02b4', 'nice')], budgetUsd: 348.99, budgetPolicy: 'limit' }),
    [['h1.verdict', '선택한 활동을 절대 예산 안에서 넣을 수 없습니다.'], ['.verdict-reason', '최소 $349 필요해, 절대 예산을 $0.01 초과합니다.']]],
  ['training-budget', base({ date: '2027-01-09', availStart: '08:00', availEnd: '16:00', targets: ['CES27-4fa390b2900577d4', 'CES27-6ac5bb8acc6a53b9'].map((id) => S(id)), budgetUsd: 494.99, budgetPolicy: 'limit' }),
    [['h1.verdict', '필수 방문과 절대 예산을 동시에 충족할 수 없습니다.'], ['.verdict-reason', '최소 $495로, 절대 예산을 $0.01 초과합니다.']]],
  ['pavilion', base({ productCategory: 'other', counterpart: 'product-provider', productName: '전력 설비 감시', heldPass: 'standard', salesMarket: '미국', companyVisits: [exx, ley], optionalCompanyVisits: [ley] }),
    [['.timeline', '선택한 기업 · ExxFire(필수), LeydenJar(선택)']]],
  ['owned-track', base({ heldPass: 'standard', ownedTracks: ['vehicle-tech'], targets: [S('CES27-717294bd8421df44')], availEnd: '17:00' }),
    [['#extra-h + ul', 'Turning Vehicle Data Into Value'], ['!#extra-h + ul', 'Vehicle Tech and Advanced Mobility 트랙 또는 Premium이 필요합니다']]],
  ['six-musts', base({ availEnd: '17:00', targets: ['CES27-4f5a06e0bfb089cb', 'CES27-f250de347e7f39b9', 'CES27-220d0c2ce4b4c964', 'CES27-b403b96b75eca8f5', 'session-simulating-road', 'CES27-94448c49f40f630d'].map((id) => S(id)) }),
    [['body', '필수 목표 6개는 하루 방문 상한 5곳을 넘어 한 날에 모두 넣을 수 없습니다.'], ['body', '하루 5곳 상한 때문에 뺐습니다.'], ['!body', '건물 이동을 줄이려고 뺐습니다.']]],
  ['training-extra', base({ date: '2027-01-09', availEnd: '16:00', budgetUsd: 100, targets: [{ kind: 'booth', refId: 'booth-sonatus', priority: 'must' }] }),
    [['#extra-h + ul', '패스와 별도로 교육 티켓($495)을 구매해야 합니다. 넣으면 확인된 입장비가 입장 예산($100)을 넘습니다. 넣으면 이 안의 다른 방문 시각이 바뀝니다.']]],
];
const results = [];
for (const [width, height, tag] of [[1280, 900, 'd1280'], [390, 844, 'm390']]) {
  for (const [name, brief, checks] of cases) {
    const ctx = await browser.newContext({ viewport: { width, height }, locale: 'ko-KR' });
    const storage = { 'cesbrief.v1.active': JSON.stringify('own'), 'cesbrief.v1.draft.own': JSON.stringify(briefToDraft(brief)), 'cesbrief.v1.submitted.own': 'true' };
    await ctx.addInitScript((d) => { for (const [k, v] of Object.entries(d)) sessionStorage.setItem(k, v); }, storage);
    const page = await ctx.newPage();
    await page.clock.setFixedTime(new Date('2026-12-08T20:00:00Z'));
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(baseUrl + '/routes');
    await page.waitForSelector('h1.verdict');
    for (const [sel, text] of checks) {
      const negate = sel.startsWith('!');
      const s = negate ? sel.slice(1) : sel;
      const all = (await page.locator(s).allInnerTexts()).join('\n').replace(/\s+/g, ' ');
      const found = all.includes(text);
      results.push({ tag, name, sel, text, ok: negate ? !found : found });
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    results.push({ tag, name, sel: 'overflow', text: String(overflow), ok: overflow <= 0 });
    results.push({ tag, name, sel: 'pageerror', text: errors.join(' | '), ok: errors.length === 0 });
    await page.screenshot({ path: join(out, `${tag}-${name}.png`), fullPage: true });
    await ctx.close();
  }
}
await browser.close();
server.close();
writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 1));
for (const r of results) if (!r.ok || r.sel !== 'overflow' && r.sel !== 'pageerror') console.log(r.ok ? 'PASS' : 'FAIL', r.tag, r.name, r.sel, r.text.slice(0, 120));
console.log(`${results.filter((r) => r.ok).length}/${results.length} 통과`);
