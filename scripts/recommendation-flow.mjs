import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
const base = process.env.UX_BASE || 'http://127.0.0.1:47684';
const out = 'artifacts/mobile/' + (process.env.UX_BASE ? 'public' : 'local');
mkdirSync(out, { recursive: true });
try {
  for (const w of (process.env.WIDTHS || '1440,390,320,768,1024').split(',').map(Number)) {
    const p = await browser.newPage({
      viewport: { width: w, height: 860 },
      deviceScaleFactor: w >= 1000 ? 0.76 : 1,
      isMobile: w <= 430,
      hasTouch: w <= 430,
    });
    p.setDefaultTimeout(process.env.UX_BASE ? 15000 : 4500);
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.name));
    const $ = (s) => p.locator(s);
    const use = (el) => (w <= 430 ? el.tap() : el.click());
    await p.goto(base + '/recommend-example');
    await $('.proposal-verdict').waitFor();
    await p.evaluate(() => document.fonts.ready);
    const intro = await $('.proposal-verdict').innerText();
    assert.match(intro, /dSPACE/);
    assert.match(intro, /350/);
    const shot = async (name) => {
      await p.screenshot({ path: out + '/' + w + '-' + name + '.png', fullPage: true });
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    };
    await shot('proposal');
    assert.equal(await $('.pc-timeline .pc-stop').count(), 2);
    assert.match(await $('.visit-question').innerText(), /센서/);
    const initial = await $('.visit-question').innerText();
    await use($('.pc-number[data-stop="1"]'));
    assert.notEqual(await $('.visit-question').innerText(), initial);
    await use($('.pc-number[data-stop="2"]'));
    assert.equal(await $('.visit-question').innerText(), initial);
    assert.match(await $('.map-selection a').first().getAttribute('href'), /hallID=NN/);
    await use(p.getByRole('link', { name: '패스별 비교', exact: true }));
    assert.equal(await $('.pass-row').count(), 3);
    await use($('[data-pass-choice=premium]'));
    assert.match(await $('.pc-diff').innerText(), /1,400/);
    if (w <= 600) await use($('.step-toggle'));
    await use(p.getByRole('link', { name: '추천 방문안', exact: true }));
    assert.equal(await $('.proposal-verdict').innerText(), intro);
    await use(p.getByRole('button', { name: '이 방문안 선택', exact: true }));
    await p.reload();
    assert.match(await $('.final-cover').innerText(), /Standard/);
    assert.deepEqual(errors, []);
    console.log(w, 'ok');
    await p.close();
  }
} finally {
  await browser.close();
}
