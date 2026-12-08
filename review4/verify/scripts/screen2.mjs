// 고객 선택 보존(목적 전환 → 복귀)과 이번에 바꾼 화면 문구를 실제 화면에서 확인한다(저장소에 넣지 않는 검증용).
import { join } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { startServer } from '../scripts/serve.mjs';
import { briefToDraft } from '../dist/assets/js/engine/validate.js';
import { EXAMPLE_HANBIT } from '../dist/assets/js/data/examples.js';
import { visitChoices } from '../dist/assets/js/events/ces2027/visits.js';
import { routeBooths } from '../dist/assets/js/events/ces2027/movement.js';

const pw = await import(pathToFileURL(join(process.env.PLAYWRIGHT_CORE, 'index.mjs')).href);
const { chromium } = pw.default ?? pw;
const out = join(process.cwd(), 'verify/out/screen2');
mkdirSync(out, { recursive: true });
const server = await startServer(0);
const baseUrl = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
const KEY = 'cesbrief.v1.draft.own';
const results = [];
const check = (tag, name, ok, detail = '') => results.push({ tag, name, ok: !!ok, detail: String(detail).slice(0, 200) });

const manti = visitChoices('0014V00001gaXFvQAM').find((v) => v.activityId).id;
const meeting = visitChoices('001Pp00001Q9KMmIAN').find((v) => v.id.endsWith('/meeting')).id;
const insta = routeBooths.find((b) => b.facts.venue.booth === '20154').id;
const food = { ...EXAMPLE_HANBIT, productCategory: 'food-analysis', productName: '식품 검사기', counterpart: 'integration-partner', salesMarket: '미국', date: '2027-01-07',
  availStart: '09:00', availEnd: '17:00', interests: [], targets: [], heldPass: 'standard', budgetUsd: null, registrationDate: '2026-12-08',
  companyVisits: [manti, meeting], optionalCompanyVisits: [meeting] };

async function open(width, height, brief) {
  const ctx = await browser.newContext({ viewport: { width, height }, locale: 'ko-KR' });
  await ctx.addInitScript((d) => {
    if (sessionStorage.getItem('__seeded')) return;
    for (const [k, v] of Object.entries(d)) sessionStorage.setItem(k, v);
    sessionStorage.setItem('__seeded', '1');
  }, { 'cesbrief.v1.active': JSON.stringify('own'), [KEY]: JSON.stringify(briefToDraft(brief)), 'cesbrief.v1.submitted.own': 'true' });
  const page = await ctx.newPage();
  await page.clock.setFixedTime(new Date('2026-12-08T20:00:00Z'));
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return { ctx, page, errors };
}
const draftOf = (page) => page.evaluate((k) => JSON.parse(sessionStorage.getItem(k)), KEY);
const setCounterpart = (page, v) => page.evaluate(([k, v]) => { const d = JSON.parse(sessionStorage.getItem(k)); d.counterpart = v; sessionStorage.setItem(k, JSON.stringify(d)); }, [KEY, v]);

for (const [width, height, tag] of [[1280, 900, 'd1280'], [390, 844, 'm390']]) {
  // 1) 목적 전환 → 복귀
  {
    const { ctx, page, errors } = await open(width, height, food);
    await page.goto(baseUrl + '/routes');
    await page.waitForSelector('.timeline');
    check(tag, 'A 기술 통합: 공동관 일정', (await page.locator('.timeline').innerText()).includes('62100'));
    await setCounterpart(page, 'distributor');
    await page.goto(baseUrl + '/routes');
    await page.waitForSelector('h1.verdict');
    check(tag, 'B 유통: 공동관 일정 없음', !(await page.locator('.timeline').count()) || !(await page.locator('.timeline').innerText()).includes('62100'));
    await page.goto(baseUrl + '/booths');
    await page.waitForSelector('h1');
    const notice = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
    check(tag, 'B 부스 화면: 계산에서만 뺐다는 안내', notice.includes('이전에 담은 기업 활동 2개는 현재 추천 조건에 맞지 않아 이번 일정과 견적에서 뺐습니다. 조건을 되돌리면 다시 반영합니다.'), notice.slice(0, 200));
    const saved = await draftOf(page);
    check(tag, 'B 저장값 보존', JSON.stringify(saved.companyVisits) === JSON.stringify([manti, meeting]) && JSON.stringify(saved.optionalCompanyVisits) === JSON.stringify([meeting]), JSON.stringify(saved.companyVisits));
    await setCounterpart(page, 'integration-partner');
    await page.goto(baseUrl + '/routes');
    await page.waitForSelector('h1.verdict');
    const restored = await page.locator('.timeline').count() ? await page.locator('.timeline').innerText() : '';
    check(tag, 'A 복귀: 공동관 일정 복원', restored.includes('62100'), restored.slice(0, 80) || '시간표 없음');
    check(tag, 'A 복귀: 미팅 준비 복원', await page.locator('.saved-visits').count() && (await page.locator('.saved-visits').innerText()).includes('Tunoptix'));
    check(tag, 'A 복귀: 저장값', JSON.stringify((await draftOf(page)).companyVisits) === JSON.stringify([manti, meeting]), JSON.stringify((await draftOf(page)).companyVisits));
    const prio = await page.evaluate(() => [...document.querySelectorAll('.requested-summary select[id^="visit-priority"]')].map((s) => [s.getAttribute('aria-label'), s.value]));
    const nonEditable = (await page.locator('.requested-summary').count() ? await page.locator('.requested-summary').textContent() : '').replace(/\s+/g, ' ');
    check(tag, 'A 복귀: 미팅 준비는 선택 방문 유지', prio.some(([l, v]) => /Tunoptix/.test(l ?? '') && v === 'nice') || /Tunoptix[^·]*· 미팅 신청 준비.{0,80}선택 방문/.test(nonEditable), JSON.stringify(prio));
    check(tag, 'A 복귀: 입장 확인 필요 제목 없음', !(await page.locator('h1.verdict').innerText()).includes('입장 조건을 확인해야'));
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(tag, '복귀 화면 가로 넘침 없음', overflow <= 0, overflow);
    await page.screenshot({ path: join(out, `${tag}-restore.png`), fullPage: true });
    check(tag, '복귀 흐름 오류 없음', !errors.length, errors.join(' | '));
    await ctx.close();
  }
  // 2) 14:15 Health: 구매 판단에서 뺀 이유
  {
    const brief = { ...food, productCategory: 'other', productName: '현장 방문', counterpart: 'product-provider', companyVisits: [], optionalCompanyVisits: [],
      availStart: '14:15', availEnd: '15:40', targets: [{ kind: 'booth', refId: insta, priority: 'must' }, { kind: 'session', refId: 'CES27-8e2bc83576d41861', priority: 'nice' }] };
    const { ctx, page, errors } = await open(width, height, brief);
    await page.goto(baseUrl + '/routes');
    await page.waitForSelector('.timeline');
    const req = (await page.locator('.requested-summary').count() ? await page.locator('.requested-summary').textContent() : '').replace(/\s+/g, ' ');
    check(tag, '14:15 견적에서 Health 뺀 이유', req.includes('시간이 맞지 않아 구매 판단에서 뺀 활동') && req.includes('필수 방문 ‘Insta360 · 부스 20154’ 일정과 계획용 이동 여유를 지키며 함께 넣을 수 없어 구매 판단에서 뺐습니다.') && !req.includes('Health 트랙 추가금'), req.slice(0, 300));
    const body = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
    check(tag, '14:15 빠진 활동 사유가 시간 기준', body.includes('부스 방문 시각을 옮겨도 함께 넣을 수 없습니다') && !body.includes('트랙 비용을 피하려고'));
    await page.screenshot({ path: join(out, `${tag}-1415.png`), fullPage: true });
    check(tag, '14:15 오류 없음', !errors.length, errors.join(' | '));
    await ctx.close();
  }
}
await browser.close();
server.close();
writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 1));
for (const r of results) console.log(r.ok ? 'PASS' : 'FAIL', r.tag, r.name, r.ok ? '' : r.detail);
console.log(`${results.filter((r) => r.ok).length}/${results.length} 통과`);
