// Separate entry points. A visitor who receives the introduction never downloads the planner.
import { createRequire } from 'node:module';
import { gzipSync } from 'node:zlib';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { directory, readLedger, visitCompanies } from './current-ces-directory.mjs';

const { build, transform } = createRequire(import.meta.url)('esbuild');
function menu(variable, fallback) {
  const path = (process.env[variable] ?? fallback).trim();
  if (!/^\/[A-Za-z0-9_-]+$/.test(path)) throw new Error(variable + '에 사이트 내부 메뉴 경로를 지정하십시오.');
  return path;
}
const intro = menu('IMWEB_INTRO_PATH', '/ces-intro');
const apply = menu('IMWEB_APPLY_PATH', '/ces-apply');
const planner = menu('IMWEB_PLANNER_PATH', '/ces-planner');
const paths = [intro, apply, planner, process.env.IMWEB_RECORD_PATH?.trim()].filter(Boolean);
if (new Set(paths.map(p => p.toLowerCase())).size !== paths.length)
  throw new Error('소개, 신청, 방문 계획, 기록은 서로 다른 메뉴여야 합니다.');

async function bundle(entry, define) {
  const result = await build({
    entryPoints: ['src/imweb/' + entry + '.ts'], bundle: true, write: false, minify: true,
    platform: 'browser', target: 'es2022', format: 'iife', legalComments: 'none',
    define: { __IMWEB__: 'true', 'import.meta.url': '""', ...define }, charset: 'utf8', metafile: true,
  });
  const inputs = Object.keys(result.metafile.inputs).map(name => name.replaceAll('\\', '/'));
  if (inputs.some(name => /^(server|src\/operator)\//.test(name)))
    throw new Error('운영자 코드의 의존성을 확인하십시오.');
  if (entry === 'intro') {
    const allowed = new Set(['src/imweb/intro.ts', 'src/ui/eventContent.ts', 'src/ui/dom.ts',
      'src/config.ts', 'src/events/ces2027/introduction.ts']);
    if (inputs.some(name => !allowed.has(name))) throw new Error('공개 소개에 허용되지 않은 모듈이 포함됐습니다.');
  }
  return result.outputFiles[0].text.replace(/<\/script/gi,'<\\/script');
}
const publicScript = await bundle('intro', {
  __IMWEB_PHOTO__: JSON.stringify('data:image/webp;base64,' + readFileSync('src/imweb/west-hall.webp').toString('base64')),
  __IMWEB_APPLY__: JSON.stringify(apply), __IMWEB_PLANNER__: JSON.stringify(planner),
});
const plannerScript = await bundle('main', {});
const publicStyles = ['app.css', 'brand.css', 'visit-small.css', 'visit.css']
  .map(name => readFileSync('src/styles/' + name, 'utf8')).join('\n') + `
  .customer-shell{min-height:0}
  @media(min-width:761px){
    .event-intro .event-layout{min-height:clamp(465px,39vw,588px);padding-block:50px}
    .event-landing .event-apply{padding-block:38px}
  }
  @media(max-width:600px){.customer-shell .event-intro .event-figure{height:clamp(175px,54vw,230px)}}
  .customer-shell .event-apply .approval-note{font-size:14px;color:#555;margin-top:10px}
  .event-actions a:not(.btn){white-space:nowrap}
  .event-landing .event-apply-inner>div{min-width:0}
  .site-footer .service-info{font-size:14px}
  .site-footer summary{cursor:pointer}
  .site-footer a{text-decoration:underline}
  @media(max-width:960px){.event-apply-inner{flex-direction:column;align-items:stretch}.event-actions{justify-content:end}}
`;
const publicCss = (await transform(publicStyles, { loader:'css', minify:true })).code;
const files = readdirSync('src/styles').filter(f => f.endsWith('.css') && f !== 'app.css' && f !== 'operations.css').sort();
const rawCss = ['app.css', ...files].map(f => readFileSync('src/styles/' + f, 'utf8')).join('\n') + `
.shell.customer-shell .site-header.intro-header .product {border-color:var(--line);color:#555}
.planner-context .text-action {color:inherit;text-decoration:underline;overflow-wrap:anywhere}
.final-cover:not(:has(figure)) {grid-template-columns:1fr}
[data-questions=conditions]>.question-row:last-child{border-bottom:0;padding-bottom:0}
.registration-note{display:flex;align-items:baseline;flex-wrap:wrap;gap:0 14px;font-size:15px;line-height:1.6;color:#484848;padding-top:18px}
.registration-note .src-link{display:inline-flex;align-items:center;font-size:inherit;min-height:44px}
.record-opt{font-size:15px;line-height:1.55;padding:12px 0 0}
@media(max-width:600px){.registration-note{font-size:14px}.record-opt{padding:10px 0 16px}}
.record-opt label{min-height:30px;display:flex;gap:10px;cursor:pointer;align-items:flex-start}
.record-opt input{flex:none;width:19px;height:19px;margin:2px 0;accent-color:var(--ink)}
.record-opt details{margin-left:29px;font-size:14px;color:#555}
.record-opt summary,.record-controls summary{cursor:pointer;padding:10px 0}
.record-terms{max-width:60ch;font-size:14px;line-height:1.6;overflow-wrap:anywhere}
.record-terms p{margin:0 0 10px}
.record-terms strong{display:block;margin-bottom:2px;color:var(--ink)}
.record-terms b{color:var(--ink);font-size:1.1em}
.record-opt .record-terms{background:#f6f6f4;padding:16px 18px}
.record-terms p:last-child{margin:0}
.record-status:not(:empty){display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:12px 0;color:#8c3007;background:#fff8ef}
.record-controls button,.record-status button{color:inherit;text-decoration:underline}
#app[hidden]{display:none!important}
.record-frame {position:absolute;left:-9999px;top:0;width:360px;height:600px;border:0}
.record-frame.record-captcha {position:static;display:block;width:100%;max-width:720px;margin:16px auto;border:1px solid var(--line)}
@media screen and (min-width:601px) {
  [data-questions=conditions]>.question-row+.ux-expand{border-top:0;margin-top:0}
  .phone-export {border-top:1px solid var(--line);margin-top:16px;padding-top:4px}
  .phone-export summary {cursor:pointer;font-weight:650;min-height:44px;display:flex;align-items:center}
  .phone-export>div {display:flex;gap:12px;flex-wrap:wrap;margin:8px 0}
  .phone-export pre {white-space:pre-wrap;overflow-wrap:anywhere;max-height:360px;overflow:auto;font:14px/1.55 var(--font-sans);background:#f5f5f3;padding:16px}
}`;
const css = (await transform(rawCss, { loader: 'css', minify: true })).code;
// Reuse the exact registration order of import-ces-companies. An index selects
// the complete (ID, name) pair, never a name matched across different records.
const catalog = visitCompanies(readLedger('company_evidence_2027'));
const position = new Map(catalog.map((row, index) => [row.exhibitor_id, index]));
const names = JSON.stringify({
  checked: directory.checked.slice(0,10),
  rows: directory.exhibitors.map(r => position.get(r.exhibitor_id) ?? [r.exhibitor_id, r.official_name]),
}).replaceAll('<', '\\u003c');
function payload(title, styles, script, extra = '') {
  const html = `<!DOCTYPE html><html lang="ko">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><style>${styles}</style></head><body>
<div id="app">불러오고 있습니다.</div>${extra}
<script>${script}</script></body></html>`;
  return gzipSync(html, {level:9}).toString('base64url');
}
const publicData = payload('CES 2027 참관 안내', publicCss, publicScript);
const plannerData = payload('CES 2027 방문 계획', css, plannerScript,
  `<script type="application/json" id="ces-directory">${names}</script>`);
const contact = process.env.IMWEB_CONTACT_URL?.trim() ?? '';
let contactAttribute = '';
if (contact) {
  const u = URL.canParse(contact) ? new URL(contact) : null;
  if (!u || u.protocol !== 'https:' || !u.hostname.includes('.') || u.username || u.password ||
      /\s/.test(contact) || u.href.length > 500)
    throw new Error('IMWEB_CONTACT_URL에 공개 상담폼의 HTTPS 주소를 지정하십시오.');
  contactAttribute = u.href.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
} else if (process.env.IMWEB_REQUIRE_CONTACT === '1') {
  throw new Error('상담 버튼이 필요한 배포입니다. IMWEB_CONTACT_URL을 지정하십시오.');
}
// The record page is an Imweb input form on the same site. Its address holds no credential.
const recordPath = process.env.IMWEB_RECORD_PATH?.trim() ?? '';
const retention = process.env.IMWEB_RECORD_RETENTION?.trim() ?? '';
if (recordPath || retention) {
  if (!/^\/[\w-]+$/.test(recordPath)) throw new Error('IMWEB_RECORD_PATH에 기록용 메뉴 주소를 지정하십시오. 예: /ces-record');
  if (!retention || retention.length > 200 || /[\r\n]/.test(retention)) throw new Error('IMWEB_RECORD_RETENTION에 BNP가 정한 보유 기간을 200자 이내의 한 줄로 지정하십시오.');
} else if (process.env.IMWEB_REQUIRE_RECORD === '1') {
  throw new Error('고객 기록이 필요한 배포입니다. IMWEB_RECORD_PATH와 IMWEB_RECORD_RETENTION을 지정하십시오.');
}
const recordAttributes = recordPath
  ? ` data-record="${recordPath}" data-retention="${retention.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')}"` : '';
const introWidget = `<div id="bnp-ces-intro" role="region" aria-label="CES 2027 참관 안내">행사 소개를 불러오고 있습니다.</div>
<script>
(async function () {
  const host = document.getElementById('bnp-ces-intro');
  try {
    const encoded = '${publicData}';
    const data = Uint8Array.from(atob(encoded.replaceAll('-', '+').replaceAll('_', '/')), ch => ch.charCodeAt(0));
    const frame = document.createElement('iframe');
    frame.title = 'CES 2027 참관 안내';
    frame.style.cssText = 'display:block;width:100%;border:0;background:white';
    frame.addEventListener('load', () => {
      const app = frame.contentDocument.getElementById('app');
      if (!app) return;
      new ResizeObserver(() => { frame.style.height = Math.ceil(app.getBoundingClientRect().height) + 'px'; }).observe(app);
    });
    frame.srcdoc = await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
    host.replaceChildren(frame);
  } catch {
    host.textContent = '행사 소개를 열 수 없습니다. 최신 브라우저에서 다시 시도하십시오.';
  }
})();
</script>`;
const widget = `<div id="bnp-ces-2027" data-intro="${intro}" data-planner="${planner}" data-contact="${contactAttribute}"${recordAttributes} role="region" aria-label="CES 2027 방문 계획">방문 계획을 불러오고 있습니다.</div>
<script>
(async function () {
  const host = document.getElementById('bnp-ces-2027');
  try {
    if (location.protocol !== 'file:' && location.pathname.replace(/\\/+$/, '').toLowerCase() !== host.dataset.planner.toLowerCase()) {
      host.textContent = '방문 계획 전용 메뉴에서 이용하십시오.';
      return;
    }
    const encoded = '${plannerData}';
    const data = Uint8Array.from(atob(encoded.replaceAll('-', '+').replaceAll('_', '/')), ch => ch.charCodeAt(0));
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'));
    const frame = document.createElement('iframe');
    for (const name of ['intro', 'contact', 'record', 'retention']) frame.dataset[name] = host.dataset[name] || '';
    frame.title = 'CES 2027 방문 계획';
    frame.style.cssText = 'display:block;width:100%;height:92vh;height:92dvh;border:0;background:white';
    frame.srcdoc = await new Response(stream).text();
    let paper;
    window.addEventListener('beforeprint', () => {
      const doc = frame.contentDocument;
      const plan = doc?.querySelector('.print-plan');
      if (!plan || doc.getElementById('app')?.hidden || !frame.isConnected || !frame.getClientRects().length || document.getElementById('bnp-ces-paper')) return;
      paper = document.createElement('div');
      paper.id = 'bnp-ces-paper';
      const sheet = document.createElement('style');
      sheet.textContent = '#bnp-ces-paper{display:none!important}@media print{@page{size:A4;margin:14mm 12mm 16mm}body:has(>#bnp-ces-paper)>:not(#bnp-ces-paper){display:none!important}body>#bnp-ces-paper{display:block!important}}';
      paper.append(sheet);
      const root = paper.attachShadow({mode:'closed'});
      const style = document.createElement('style');
      style.textContent = ':host{--font-sans:sans-serif;--font-display:sans-serif}.print-plan{background:white}';
      root.append(doc.querySelector('style').cloneNode(true), style, plan.cloneNode(true));
      document.body.append(paper);
    });
    window.addEventListener('afterprint', () => { paper?.remove(); paper = undefined; });
    host.replaceChildren(frame);
  } catch {
    host.textContent = '방문 계획을 열 수 없습니다. 최신 브라우저에서 다시 시도하십시오.';
  }
})();
</script>`;
for (const snippet of [introWidget, widget]) {
  if (snippet.length > 1_000_000) throw new Error('아임웹 코드 위젯 100만 자 초과');
  if (snippet.length >= 900_000) console.warn('위젯이 90만 자를 넘었습니다. 다음 자료 갱신 전에 용량을 확인하십시오.');
}
const out = 'artifacts/imweb';
mkdirSync(out, { recursive: true });
if (existsSync(out + '/widget.txt') || existsSync(out + '/preview.html'))
  console.warn('이전 통합판이 남아 있습니다. 새 설치에는 intro-widget.txt와 planner-widget.txt만 사용하십시오.');
for (const [name, snippet] of [['intro', introWidget], ['planner', widget]]) {
  writeFileSync(out + '/' + name + '-widget.txt', snippet);
  writeFileSync(out + '/' + name + '-preview.html', '<!DOCTYPE html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CES 2027 · 로컬 검수</title><body style="margin:0">' + snippet + '</body></html>');
  console.log(name, snippet.length, '자 · 잔여', 1_000_000 - snippet.length, '자');
}
writeFileSync(out + '/menus.json', JSON.stringify({intro, apply, planner, record:recordPath}, null, 2));
console.log('상담 버튼', contact ? '사용' : '숨김', '· 고객 기록', recordPath || '사용 안 함', '· 전시 등록', directory.exhibitors.length, '건');
