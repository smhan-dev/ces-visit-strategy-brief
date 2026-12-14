// 의존성 없는 정적 서버. 알 수 없는 경로는 index.html로 돌려 SPA 새로고침·직접 접근을 지원한다.
// 요청 로그를 남기지 않는다(고객 입력은 URL에 들어가지 않지만, 불필요한 기록을 만들지 않기 위해).
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

export function startServer(port = Number(process.env.PORT) || 5173, host = process.env.HOST || '127.0.0.1', api) {
  if (!existsSync(join(root, 'index.html'))) {
    throw new Error('dist/index.html이 없습니다. 먼저 npm run build를 실행하세요.');
  }
  const server = createServer((req, res) => {
    if (api && req.headers.host !== '127.0.0.1:' + req.socket.localPort) {
      res.writeHead(403).end();
      return;
    }
    if (api && req.url.startsWith('/api/')) return api.handle(req, res);
    let rel;
    try {
      rel = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      if (rel.includes('\0')) throw new Error();
    } catch {
      res.writeHead(400).end();
      return;
    }
    const target = resolve(root, '.' + normalize(rel));
    if (!target.startsWith(root)) {
      res.writeHead(400).end();
      return;
    }
    let file = target;
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) {
      // 확장자가 있는 자산은 404, 화면 경로는 앱 셸로 응답
      if (extname(rel)) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found');
        return;
      }
      // 하위 깊이의 주소에서도 자산이 로드되도록 <base>가 있는 404.html을 쓴다(기존처럼 200 응답).
      file = existsSync(join(root, '404.html')) ? join(root, '404.html') : join(root, 'index.html');
    }
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] || 'application/octet-stream',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'content-security-policy':
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'",
    });
    if (api && extname(file) === '.html') {
      res.end(readFileSync(file, 'utf8').replace('<head>', '<head><meta name="bnp-api" content="v1">'));
    } else res.end(readFileSync(file));
  });
  return new Promise((ok,fail) => server.once('error',fail).listen(port, host, () => ok(server)));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startServer().then((server) => {
    const addr = server.address();
    console.log(`CES 방문 전략 브리프: http://${addr.address}:${addr.port}/  (종료: Ctrl+C)`);
  });
}
