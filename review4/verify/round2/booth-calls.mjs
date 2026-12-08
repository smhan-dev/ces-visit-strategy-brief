// Codex X10 확인: 부스 선택 화면 첫 진입과 선택 변경 때 planCesVisit 호출 수와 본문을 기록한다.
// 사용: PLAYWRIGHT_CORE=... CHROME_PATH=... node booth-calls.mjs <checkout(빌드된 dist 포함)>
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const repo = resolve(process.argv[2]);
const pw = await import(pathToFileURL(join(process.env.PLAYWRIGHT_CORE, 'index.mjs')).href);
const { startServer } = await import(pathToFileURL(join(repo, 'scripts/serve.mjs')).href);
const server = await startServer(0);
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await pw.chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
const out = {};
for (const [label, width, height] of [['desktop', 1280, 900], ['mobile', 390, 844]]) {
  const ctx = await browser.newContext({ viewport: { width, height }, locale: 'ko-KR' });
  await ctx.addInitScript(() => { if (!sessionStorage.getItem('cesbrief.v1.active')) sessionStorage.setItem('cesbrief.v1.active', JSON.stringify('example')); });
  await ctx.route('**/assets/js/events/ces2027/plan.js', async (route) => {
    const res = await route.fetch();
    const body = (await res.text()).replace('export function planCesVisit(brief) {',
      'export function planCesVisit(brief) { globalThis.__planCalls = (globalThis.__planCalls || 0) + 1;');
    await route.fulfill({ response: res, body });
  });
  const page = await ctx.newPage();
  await page.clock.setFixedTime(new Date('2026-11-26T20:00:00Z'));
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base + '/booths');
  await page.waitForSelector('main h1');
  const first = await page.evaluate(() => globalThis.__planCalls ?? 0);
  const firstText = await page.locator('main').innerText();
  const btn = page.locator('main button[aria-pressed="false"]').first();
  const btnText = (await btn.count()) ? await btn.innerText() : null;
  if (btnText) await btn.click();
  const afterClick = await page.evaluate(() => globalThis.__planCalls ?? 0);
  const afterText = await page.locator('main').innerText();
  await page.screenshot({ path: join(process.cwd(), `booths-${label}-${process.argv[3] ?? 'run'}.png`), fullPage: false });
  out[label] = { firstRenderCalls: first, clicked: btnText, callsForChange: afterClick - first, firstText, afterText, errors };
  await ctx.close();
}
await browser.close();
server.close();
console.log(JSON.stringify(out));
