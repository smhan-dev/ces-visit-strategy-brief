// Local review only. Serve the existing build inside a resizable phone viewport.
// No application data, source files or external requests are proxied by this server.
import { createServer } from 'node:http';
import { readdirSync, readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const build = fileURLToPath(new URL('../dist/', import.meta.url));
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
};
const files = new Map();
for (const file of readdirSync(build, { recursive: true })) {
  const type = types[extname(file)];
  if (type) files.set('/' + file, { type, content: readFileSync(build + file) });
}
const preview = `<!doctype html>
<html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>BNP · 모바일 검토</title>
<style>
@font-face{font-family:BNP;src:url(/assets/fonts/PretendardVariable.woff2)}
*{box-sizing:border-box}body{margin:0;font:16px/1.5 BNP,sans-serif;color:#171717;background:#f2f2ef}
main{width:min(924px,100%);margin:auto;padding:24px;display:flex;justify-content:space-around;align-items:center;gap:34px;min-height:100dvh}
section{max-width:300px}strong{color:#ad3608;font-size:15px}h1{letter-spacing:-.055em;font-size:38px;line-height:1.15;margin:12px 0 18px}p{color:#525252;word-break:keep-all}
nav{display:flex;gap:12px;flex-wrap:wrap;margin:24px 0}a{color:inherit;font-weight:600;text-underline-offset:5px;min-height:44px;display:flex;align-items:center}
label,select{font:inherit}select{margin-left:12px;padding:10px 16px;border:1px solid #ccc;background:white;border-radius:3px}
iframe{background:white;border:0;width:390px;max-width:100%;height:min(844px,calc(100dvh - 48px));box-shadow:0 8px 44px #1112}
@media(max-width:800px){main{flex-direction:column;gap:12px;justify-content:flex-start;padding:6px 0 0}section{max-width:100%;display:flex;align-items:center;flex-wrap:wrap;justify-content:center;gap:8px 16px}strong,h1,p,label span{display:none}nav{margin:0;font-size:14px}select{margin:0;padding:6px}iframe{height:calc(100dvh - 68px)}}
</style>
<main><section><strong>BLT &amp; Partners</strong><h1>CES 2027<br>모바일 미리보기</h1>
<p>패스를 바꿔 일정을 비교할 수 있습니다. Standard로 방문안을 선택한 다음 현재 방문지, 시간표, 위치를 차례로 확인해 보십시오.</p>
<nav><a href="/" target="phone">처음부터</a><a href="/recommend-example/" target="phone">추천 예시</a><a href="/example/" target="phone">패스 비교</a></nav>
<label><span>화면 너비</span><select aria-label="화면 너비" id="width"><option>320</option><option>375</option><option selected>390</option><option>430</option><option>600</option></select> px</label></section>
<iframe name="phone" title="모바일 화면" src="/example/"></iframe></main><script src="/phone-controls.js"></script></html>`;
files.set('/preview', { type: types['.html'], content: preview });
files.set('/phone-controls.js', {
  type: types['.js'],
  content:
    "document.querySelector('select').onchange=e=>document.querySelector('iframe').style.width=e.target.value+'px'",
});
const port = 47685;
createServer((req, res) => {
  if (req.headers.host !== '127.0.0.1:' + port) return res.writeHead(403).end();
  const path = req.url.split('?')[0];
  const file = files.get(path) ?? files.get(path + (path.endsWith('/') ? '' : '/') + 'index.html');
  if (!file) return res.writeHead(404).end();
  res.writeHead(200, {
    'Content-Type': file.type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy':
      "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; base-uri 'self'; form-action 'none'; frame-ancestors 'self'",
  });
  res.end(file.content);
}).listen(port, '127.0.0.1', () => console.log('http://127.0.0.1:' + port + '/preview'));
