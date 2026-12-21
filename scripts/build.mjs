// 정적 빌드 마무리: HTML·CSS 복사, SPA 경로용 index.html 복제, 폰트 CSS 생성.
// 사용: node scripts/build.mjs --clean (tsc 전에 dist 비우기) / node scripts/build.mjs (tsc 후 자산 복사)
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');

if (process.argv.includes('--clean')) {
  rmSync(dist, { recursive: true, force: true });
  process.exit(0);
}

if (!existsSync(join(dist, 'assets', 'js', 'main.js'))) {
  console.error('dist/assets/js/main.js가 없습니다. 먼저 tsc -p tsconfig.json을 실행하세요.');
  process.exit(1);
}

mkdirSync(join(dist, 'assets'), { recursive: true });
const styleDir = join(root, 'src', 'styles');
const styles = ['app.css', ...readdirSync(styleDir).filter(name => name.endsWith('.css') && name !== 'app.css').sort()];
writeFileSync(join(dist, 'assets', 'app.css'), styles.map(name => readFileSync(join(styleDir, name), 'utf8')).join('\n'));
cpSync(join(root, 'public', 'images'), join(dist, 'assets', 'images'), {recursive: true});
const { directory } = await import('./current-ces-directory.mjs');
writeFileSync(join(dist, 'assets', 'ces-directory.json'), JSON.stringify({
  checked: directory.checked.slice(0, 10),
  rows: directory.exhibitors.map(row => [row.exhibitor_id, row.official_name]),
}));

// 새로고침·직접 접근 시 빈 화면이 되지 않도록 각 경로에 같은 셸을 둔다.
// 자산 경로는 상대 경로라 도메인 루트와 하위 경로(GitHub Pages 프로젝트 사이트 등) 모두에서 동작한다.
const shell = readFileSync(join(root, 'index.html'), 'utf-8');
if (!shell.includes('"./assets/')) {
  console.error('index.html의 자산 경로는 ./assets/ 로 시작해야 합니다.');
  process.exit(1);
}
for (const route of ['', 'apply', 'purpose', 'review', 'recommend', 'recommend-example', 'visit-example', 'brief', 'booths', 'routes', 'program', 'compare', 'plan', 'example', 'vehicles', 'tour', 'consult', 'operator']) {
  const dir = join(dist, route);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), route ? shell.replaceAll('"./assets/', '"../assets/') : shell);
}
// 404.html은 어느 깊이의 주소에서든 열리므로 <base>로 기준 경로를 고정한다.
// 하위 경로에 배포할 때만 BASE_PATH를 지정한다(예: BASE_PATH=/ces-visit-strategy-brief/ npm run build).
const basePath = process.env.BASE_PATH || '/';
if (!/^\/([A-Za-z0-9._-]+\/)*$/.test(basePath)) {
  console.error(`BASE_PATH는 /로 시작하고 /로 끝나는 경로여야 합니다: ${basePath}`);
  process.exit(1);
}
writeFileSync(join(dist, '404.html'), shell.replace('<head>', `<head>\n    <base href="${basePath}" />`).replaceAll('"./assets/', '"assets/'));

/*
 * 폰트: 라이선스(SIL OFL 1.1)를 확인한 파일만 public/fonts/에 넣으면 함께 배포한다.
 * 파일이 없으면 local()로 설치된 글꼴을 쓰고, 그것도 없으면 시스템 한글 고딕으로 대체한다(오프라인에서도 레이아웃 유지).
 */
const FONTS = [
  { family: 'Pretendard Variable', file: 'PretendardVariable.woff2', weight: '45 920', local: ['Pretendard Variable', 'PretendardVariable'] },
  { family: 'Pretendard', file: 'Pretendard-Regular.woff2', weight: '400', local: ['Pretendard Regular', 'Pretendard-Regular', 'Pretendard'] },
  { family: 'Pretendard', file: 'Pretendard-SemiBold.woff2', weight: '600', local: ['Pretendard SemiBold', 'Pretendard-SemiBold'] },
  { family: 'Pretendard', file: 'Pretendard-Bold.woff2', weight: '700', local: ['Pretendard Bold', 'Pretendard-Bold'] },
  { family: 'Poppins', file: 'Poppins-Regular.woff2', weight: '400', local: ['Poppins Regular', 'Poppins-Regular'] },
  { family: 'Poppins', file: 'Poppins-Medium.woff2', weight: '500', local: ['Poppins Medium', 'Poppins-Medium'] },
  { family: 'Poppins', file: 'Poppins-SemiBold.woff2', weight: '600', local: ['Poppins SemiBold', 'Poppins-SemiBold'] },
  { family: 'Poppins', file: 'Poppins-Bold.woff2', weight: '700', local: ['Poppins Bold', 'Poppins-Bold'] },
];

const fontDir = join(root, 'public', 'fonts');
const bundled = existsSync(fontDir) ? new Set(readdirSync(fontDir)) : new Set();
if (bundled.size > 0) cpSync(fontDir, join(dist, 'assets', 'fonts'), { recursive: true });

const faces = FONTS.map((f) => {
  const srcs = f.local.map((n) => `local('${n}')`);
  if (bundled.has(f.file)) srcs.push(`url('fonts/${f.file}') format('woff2')`);
  return `@font-face {\n  font-family: '${f.family}';\n  font-style: normal;\n  font-weight: ${f.weight};\n  font-display: swap;\n  src: ${srcs.join(', ')};\n}`;
});
const included = FONTS.filter((f) => bundled.has(f.file)).map((f) => f.file);
writeFileSync(
  join(dist, 'assets', 'fonts.css'),
  `/* 자동 생성(scripts/build.mjs). 포함된 폰트 파일: ${included.length ? included.join(', ') : '없음(설치된 글꼴·시스템 폴백 사용)'} */\n${faces.join('\n')}\n`,
);

console.log(`빌드 완료: dist/ (폰트 파일 ${included.length}개 포함, 404 기준 경로 ${basePath})`);
