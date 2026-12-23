// One self-contained code widget. Only the public customer entry and directory are included.
import { createRequire } from 'node:module';
import { gzipSync } from 'node:zlib';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { directory } from './current-ces-directory.mjs';

const { build, transform } = createRequire(import.meta.url)('esbuild');
const result = await build({
  entryPoints: ['src/imweb/main.ts'], bundle: true, write: false, minify: true,
  platform: 'browser', target: 'es2022', format: 'iife', legalComments: 'none',
  define: { __IMWEB__: 'true', 'import.meta.url': '""' }, charset: 'utf8', metafile: true,
});
if (Object.keys(result.metafile.inputs).some(name => /^(server|src\/operator)\//.test(name)))
  throw new Error('운영자 코드의 의존성을 확인하십시오.');
const files = readdirSync('src/styles').filter(f => f.endsWith('.css') && f !== 'app.css' && f !== 'operations.css').sort();
const rawCss = ['app.css', ...files].map(f => readFileSync('src/styles/' + f, 'utf8')).join('\n') + `
.site-header.intro-header .product {color:#555}
.planner-context .text-action {color:inherit;text-decoration:underline;overflow-wrap:anywhere}
.final-cover:not(:has(figure)) {grid-template-columns:1fr}
@media screen and (min-width:601px) {
  .phone-export {border-top:1px solid var(--line);margin-top:16px;padding-top:4px}
  .phone-export summary {cursor:pointer;font-weight:650;min-height:44px;display:flex;align-items:center}
  .phone-export>div {display:flex;gap:12px;flex-wrap:wrap;margin:8px 0}
  .phone-export pre {white-space:pre-wrap;overflow-wrap:anywhere;max-height:360px;overflow:auto;font:14px/1.55 var(--font-sans);background:#f5f5f3;padding:16px}
}`;
const css = (await transform(rawCss, { loader: 'css', minify: true })).code;
const names = JSON.stringify({
  checked: directory.checked.slice(0,10),
  rows: directory.exhibitors.map(r => [r.exhibitor_id, r.official_name]),
}).replaceAll('<', '\\u003c');
const html = `<!DOCTYPE html><html lang="ko">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>CES 2027 방문 계획</title><style>${css}</style></head><body>
<div id="app">방문 계획을 불러오고 있습니다.</div>
<script type="application/json" id="ces-directory">${names}</script>
<script>${result.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')}</script></body></html>`;

// Keep the host document's CSS, history and print styles out of the application.
const payload = gzipSync(html, {level:9}).toString('base64url');
const widget = `<div id="bnp-ces-2027" data-contact="" role="region" aria-label="CES 2027 방문 계획">방문 계획을 불러오고 있습니다.</div>
<script>
(async function () {
  const host = document.getElementById('bnp-ces-2027');
  try {
    const encoded = '${payload}';
    const data = Uint8Array.from(atob(encoded.replaceAll('-', '+').replaceAll('_', '/')), ch => ch.charCodeAt(0));
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'));
    const frame = document.createElement('iframe');
    frame.dataset.contact = host.dataset.contact || '';
    frame.title = 'CES 2027 방문 계획';
    frame.style.cssText = 'display:block;width:100%;height:92vh;height:92dvh;border:0;background:white';
    frame.srcdoc = await new Response(stream).text();
    const baseCss = frame.style.cssText;
    window.addEventListener('beforeprint', () => {
      const h = frame.contentDocument?.documentElement?.scrollHeight;
      if (h) frame.style.height = h + 'px';
    });
    window.addEventListener('afterprint', () => { frame.style.cssText = baseCss; });
    host.replaceChildren(frame);
  } catch {
    host.textContent = '방문 계획을 열 수 없습니다. 최신 브라우저에서 다시 시도하십시오.';
  }
})();
</script>`;
if (widget.length > 1_000_000) throw new Error('아임웹 코드 위젯 100만 자 초과');
const out = 'artifacts/imweb';
mkdirSync(out, { recursive: true });
writeFileSync(out + '/widget.txt', widget);
writeFileSync(out + '/preview.html', '<!DOCTYPE html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CES 2027 · 아임웹 이식 검수</title><body style="margin:0">' + widget + '</body></html>');
console.log('위젯', widget.length, '자 · 전시 등록', directory.exhibitors.length, '건');
