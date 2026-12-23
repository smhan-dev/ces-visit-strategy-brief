// 화면 밀도 측정(선택): 라벨·배지·강조선·글자 크기 종류·반복 문구를 세어 디자인 전후를 비교한다.
//   PLAYWRIGHT_CORE=… CHROME_PATH=… node scripts/ui-audit.mjs [출력 파일]
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startServer } from './serve.mjs';
import { useHangulProxy } from './hangul-proxy-font.mjs';

const pw = await import(process.env.PLAYWRIGHT_CORE ? pathToFileURL(join(process.env.PLAYWRIGHT_CORE, 'index.mjs')).href : 'playwright-core');
const { chromium } = pw.default ?? pw;
const server = await startServer(0);
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });

async function audit(page) {
  return page.evaluate(() => {
    const main = document.querySelector('main');
    const els = [...main.querySelectorAll('*')].filter((e) => e.getClientRects().length > 0);
    const cs = (e) => getComputedStyle(e);
    const isOrange = (c) => /rgb\(254, 97, 35\)/.test(c);
    const boxed = els.filter((e) => {
      const s = cs(e);
      const bw = ['Top', 'Right', 'Bottom', 'Left'].filter((k) => parseFloat(s[`border${k}Width`]) > 0).length;
      return bw === 4 && e.getBoundingClientRect().height < 32 && (e.textContent || '').trim().length > 0 && (e.textContent || '').trim().length < 16;
    }).length;
    const leftRules = els.filter((e) => parseFloat(cs(e).borderLeftWidth) >= 3).length;
    const orange = els.filter((e) => {
      const s = cs(e);
      return isOrange(s.backgroundColor) || isOrange(s.color) || isOrange(s.borderLeftColor) || isOrange(s.borderTopColor) || isOrange(s.fill);
    }).length;
    const sizes = new Set(els.filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())).map((e) => cs(e).fontSize));
    const text = main.innerText;
    const count = (re) => (text.match(re) || []).length;
    return {
      pageHeightPx: Math.round(document.documentElement.scrollHeight),
      chars: text.replace(/\s/g, '').length,
      headings: main.querySelectorAll('h1,h2,h3,h4').length,
      smallBoxedLabels: boxed,
      leftAccentRules: leftRules,
      orangeElements: orange,
      fontSizes: sizes.size,
      repeats: { 확정: count(/확정/g), 미확인: count(/미확인/g), 계획용: count(/계획용/g), 출처: count(/출처/g) },
    };
  });
}

const out = {};
for (const [w, h, tag] of [
  [1280, 900, 'd1280'],
  [390, 844, 'm390'],
]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  // 한글 글꼴이 없는 환경에서도 높이를 실제에 가깝게(테스트 전용 대용 글꼴, E2E_NO_PROXY_FONT=1이면 끔)
  if (!process.env.E2E_NO_PROXY_FONT) await useHangulProxy(ctx);
  const page = await ctx.newPage();
  await page.goto(base + '/');
  out[`${tag} landing`] = await audit(page);
  await page.getByRole('link', { name: '방문안 예시 보기' }).click();
  await page.waitForURL('**/recommend');
  await page.locator('.proposal-verdict').waitFor();
  out[`${tag} routes`] = await audit(page);
  await page.goto(base + '/booths');
  out[`${tag} booths`] = await audit(page);
  await page.goto(base + '/brief');
  out[`${tag} brief step1`] = await audit(page);
  await ctx.close();
}
await browser.close();
server.close();
const file = process.argv[2];
if (file) writeFileSync(file, JSON.stringify(out, null, 2));
console.table(Object.fromEntries(Object.entries(out).map(([k, v]) => [k, { h: v.pageHeightPx, chars: v.chars, boxed: v.smallBoxedLabels, leftRules: v.leftAccentRules, orange: v.orangeElements, sizes: v.fontSizes, 확정: v.repeats.확정, 미확인: v.repeats.미확인 }])));
