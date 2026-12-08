// round2 화면 문구 확인: 다른 날 외부 행사 견적 제외 사유(/booths), 보유 트랙 업그레이드 정산 안내(/routes).
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const repo = resolve(process.argv[2]);
const outDir = resolve(process.argv[3] ?? '.');
const pw = await import(pathToFileURL(join(process.env.PLAYWRIGHT_CORE, 'index.mjs')).href);
const mod = (n) => import(pathToFileURL(join(repo, '.test-build/src', n + '.js')).href);
const { briefToDraft } = await mod('engine/validate');
const { EXAMPLE_HANBIT } = await mod('data/examples');
const { startServer } = await import(pathToFileURL(join(repo, 'scripts/serve.mjs')).href);
const server = await startServer(0);
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await pw.chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
const common = { ...EXAMPLE_HANBIT, interests: [], interestCompanies: [], registrationDate: '2026-12-08', availStart: '08:00', availEnd: '18:00' };
const cases = {
  festivalOtherDay: { path: '/booths', brief: { ...common, date: '2027-01-08', heldPass: 'standard', budgetUsd: null,
    targets: [{ kind: 'session', refId: 'CES27-2365a195cf12e640', priority: 'must' }], confirmedAccess: ['CES27-2365a195cf12e640'] },
    find: /구매 판단에서 뺐습니다|계산할 구매가 없습니다/ },
  ownedTracksUpgrade: { path: '/routes', brief: { ...common, date: '2027-01-07', heldPass: 'standard', ownedTracks: ['vehicle-tech', 'connect2car'], budgetUsd: null,
    targets: [{ kind: 'session', refId: 'CES27-8e2bc83576d41861', priority: 'must' }] },
    find: /정산/ },
};
const out = {};
for (const [name, c] of Object.entries(cases)) {
  for (const [label, width, height] of [['desktop', 1280, 900], ['mobile', 390, 844]]) {
    const ctx = await browser.newContext({ viewport: { width, height }, locale: 'ko-KR' });
    const storage = { 'cesbrief.v1.active': JSON.stringify('own'), 'cesbrief.v1.draft.own': JSON.stringify(briefToDraft(c.brief)), 'cesbrief.v1.submitted.own': 'true' };
    await ctx.addInitScript((d) => { if (sessionStorage.getItem('__seeded')) return; for (const [k, v] of Object.entries(d)) sessionStorage.setItem(k, v); sessionStorage.setItem('__seeded', '1'); }, storage);
    const page = await ctx.newPage();
    await page.clock.setFixedTime(new Date('2026-12-08T20:00:00Z'));
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(base + c.path);
    await page.waitForSelector('main h1');
    const text = await page.locator('main').innerText();
    const lines = text.split('\n').filter((l) => c.find.test(l));
    const hit = page.locator('main li, main p').filter({ hasText: c.find }).first();
    if (await hit.count()) await hit.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(outDir, `${name}-${label}.png`) });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    const badCopy = text.match(/(?:하세요|주세요|보세요|을\(를\)|undefined|NaN)/g) ?? [];
    out[`${name}/${label}`] = { lines, overflow, badCopy, errors };
    await ctx.close();
  }
}
await browser.close();
server.close();
console.log(JSON.stringify(out, null, 1));
