// 화면 흐름 점검(선택). 앱 의존성에는 넣지 않았다.
//   PLAYWRIGHT_CORE=/path/to/playwright-core CHROME_PATH=/path/to/chrome npm run e2e
// 결과: artifacts/e2e/results.json, observations.json, 스크린샷·PDF·메모
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { extname, resolve } from 'node:path';
import { startServer } from './serve.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'artifacts', 'e2e');
mkdirSync(outDir, { recursive: true });

let pw;
try {
  pw = process.env.PLAYWRIGHT_CORE ? await import(pathToFileURL(join(process.env.PLAYWRIGHT_CORE, 'index.mjs')).href) : await import('playwright-core');
} catch (e) {
  console.error('playwright-core를 찾지 못했습니다. PLAYWRIGHT_CORE 환경변수로 경로를 지정하세요.', e.message);
  process.exit(2);
}
const { chromium } = pw.default ?? pw;

const server = await startServer(0);
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true });

const results = [];
const observations = {};
let failed = 0;
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail });
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

async function newPage(width, height) {
  const ctx = await browser.newContext({ viewport: { width, height }, locale: 'ko-KR' });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  const page = await ctx.newPage();
  const log = { errors: [], console: [], requests: [] };
  page.on('pageerror', (e) => log.errors.push(e.message));
  page.on('console', (m) => {
    log.console.push(m.text());
    if (m.type() === 'error') log.errors.push(m.text());
  });
  page.on('request', (r) => log.requests.push({ url: r.url(), method: r.method(), post: r.postData() || '' }));
  return { ctx, page, log };
}

async function noOverflow(page, label) {
  const r = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, w: window.innerWidth }));
  check(`${label}: 가로 넘침 없음`, r.sw <= r.w, `scrollWidth ${r.sw} / viewport ${r.w}`);
}

async function smallTargets(page, label) {
  const bad = await page.evaluate(() => {
    const els = [...document.querySelectorAll('.btn, .seg-opt, .choice-opt, .stop-num, .step-btn, .site-nav a, summary')];
    return els
      .filter((e) => e.offsetParent !== null)
      .map((e) => ({ t: (e.textContent || '').trim().slice(0, 20), h: e.getBoundingClientRect().height }))
      .filter((x) => x.h < 43.5);
  });
  check(`${label}: 터치 영역 44px 이상`, bad.length === 0, bad.length ? JSON.stringify(bad.slice(0, 5)) : '');
}

const radio = (page, field, value) => page.locator(`input[name="r-${field}"][value="${value}"]`).check({ force: true });

/** 회사 브리프를 처음부터 직접 입력한다. */
async function fillBrief(page, v) {
  await page.goto(base + '/brief');
  await radio(page, 'productCategory', v.product);
  if (v.productName !== undefined) await page.locator('#f-productName').fill(v.productName);
  await radio(page, 'counterpart', v.counterpart);
  await radio(page, 'nextStep', v.nextStep);
  if (v.interest !== undefined) await page.locator('#f-interestCompanies').fill(v.interest);
  if (v.companyName) await page.locator('#f-companyName').fill(v.companyName);
  if (v.industry) await page.locator('#f-industry').selectOption(v.industry);
  for (const t of v.interests || []) await page.locator(`#f-interests input[value="${t}"]`).check({ force: true });
  await radio(page, 'role', v.role || 'bizdev');
  await radio(page, 'outcome', v.outcome || 'partner');
  await page.getByRole('button', { name: '다음 단계' }).click();
  for (const [kind, id, pr] of v.targets || []) await page.locator(`input[name="p-${kind}-${id}"][value="${pr}"]`).check({ force: true });
  await page.getByRole('button', { name: '다음 단계' }).click();
  await radio(page, 'date', v.date || '2027-01-06');
  await page.locator('#f-availStart').fill(v.start || '10:30');
  await page.locator('#f-availEnd').fill(v.end || '16:00');
  await page.locator('#f-budget').fill(String(v.budget ?? 300));
  await page.getByRole('button', { name: '부스 후보 보기' }).click();
  await page.waitForURL('**/booths');
}

/** 1단계로 돌아가 상대·다음 단계 등을 바꾸고 다시 부스 발견으로 */
async function editStep1(page, v) {
  await page.getByRole('link', { name: '입력 수정' }).click();
  await page.waitForURL('**/brief');
  if (v.counterpart) await radio(page, 'counterpart', v.counterpart);
  if (v.nextStep) await radio(page, 'nextStep', v.nextStep);
  if (v.interest !== undefined) await page.locator('#f-interestCompanies').fill(v.interest);
  await page.getByRole('button', { name: '다음 단계' }).click();
  await page.getByRole('button', { name: '다음 단계' }).click();
  await page.getByRole('button', { name: '부스 후보 보기' }).click();
  await page.waitForURL('**/booths');
}

const candNames = (page) => page.locator('.cand .cand-name').allInnerTexts();

async function printState(page) {
  await page.setViewportSize({ width: 794, height: 1123 });
  await page.emulateMedia({ media: 'print' });
  const st = await page.evaluate(() => {
    const vis = (el) => !!el && getComputedStyle(el).display !== 'none' && el.getClientRects().length > 0;
    const visibleText = [...document.querySelectorAll('main *')]
      .filter((el) => el.children.length === 0 && vis(el))
      .map((el) => el.textContent)
      .join(' ');
    const srcLinks = [...document.querySelectorAll('.route-sources a.src-link')].map((a) => a.getAttribute('href'));
    const stopLinks = [...document.querySelectorAll('.timeline a.src-link')].map((a) => a.getAttribute('href'));
    const a = document.querySelector('.detail a.src-link');
    return {
      compare: vis(document.querySelector('.compare-section')),
      extras: vis(document.querySelector('#extra-h')),
      exclusions: vis(document.querySelector('#ex-h')),
      basis: vis(document.querySelector('.basis')),
      detail: vis(document.querySelector('.detail')),
      timeline: vis(document.querySelector('.timeline')),
      map: vis(document.querySelector('.route-map')),
      cost: vis(document.querySelector('.cost-block')),
      unverified: vis(document.querySelector('.unverified')),
      routeSources: vis(document.querySelector('.route-sources')),
      srcLinks,
      stopLinks,
      after: a ? getComputedStyle(a, '::after').content : '',
      wide: [...document.querySelectorAll('.detail *')].filter((e) => e.getBoundingClientRect().right > document.documentElement.clientWidth + 1).length,
      visibleText,
    };
  });
  return st;
}

async function restoreScreen(page, width, height) {
  await page.emulateMedia({ media: 'screen' });
  await page.setViewportSize({ width, height });
}

async function readClipboard(page) {
  try {
    return await page.evaluate(() => navigator.clipboard.readText());
  } catch (e) {
    return `읽기 실패: ${e.message}`;
  }
}

/* ---------- E + C: 랜딩 예시 → 입력 수정 → 부스 발견 → 담기·제외 → 루트 비교 → 메모·인쇄 ---------- */
async function mainFlow(width, height, tag) {
  const { ctx, page, log } = await newPage(width, height);
  await page.goto(base + '/');
  const preview = await page.locator('.hero-preview').innerText();
  check(`${tag} 랜딩: 부스안 미리보기`, preview.includes('Sonatus 부스 #5925 / Standard'));
  check(`${tag} 랜딩: 발표안 미리보기`, preview.includes('Sonatus 발표 W218 / 트랙 추가'));
  await noOverflow(page, `${tag} 랜딩`);
  await smallTargets(page, `${tag} 랜딩`);
  await page.screenshot({ path: join(outDir, `${tag}-1-landing.png`), fullPage: true });

  await page.getByRole('button', { name: '모빌리티 팀 예시 보기' }).click();
  await page.waitForURL('**/routes');
  const exampleHeadline = await page.locator('main h1').innerText();
  check(`${tag} 예시 결과: Standard $149`, exampleHeadline.includes('Standard 패스($149)') && !exampleHeadline.includes('Premium'), exampleHeadline);
  check(`${tag} 화면 전환 후 포커스가 제목`, (await page.evaluate(() => document.activeElement?.tagName)) === 'H1');
  await noOverflow(page, `${tag} 예시 결과`);
  await page.screenshot({ path: join(outDir, `${tag}-2-example-routes.png`), fullPage: true });

  // 입력 수정: W218 필수
  await page.getByRole('link', { name: '조건 수정' }).click();
  await page.waitForURL('**/brief');
  check(`${tag} 조건 수정 → 2단계, 이전 값(미팅 희망) 유지`, await page.locator('input[name="p-meeting-sonatus"][value="nice"]').isChecked());
  await page.locator('input[name="p-session-session-sdv-scale"][value="must"]').check({ force: true });
  await noOverflow(page, `${tag} 브리프 2단계`);
  await smallTargets(page, `${tag} 브리프 2단계`);
  await page.getByRole('button', { name: '다음 단계' }).click();
  await page.locator('#f-availEnd').fill('09:00');
  await page.getByRole('button', { name: '부스 후보 보기' }).click();
  const errText = await page.locator('.error-summary').innerText();
  check(`${tag} 시간 역전 오류 설명`, errText.includes('종료 시각이 시작 시각보다 늦어야 합니다'));
  await page.locator('#f-availEnd').fill('16:00');
  await page.getByRole('button', { name: '부스 후보 보기' }).click();
  await page.waitForURL('**/booths');

  // 부스 발견
  const names = await candNames(page);
  check(`${tag} 부스 발견: 예시 조건 후보`, names.join(',') === 'Sonatus,dSPACE', names.join(','));
  const sonatus = page.locator('.cand[data-activity="booth-sonatus"]');
  check(`${tag} 예시의 Sonatus 부스는 ‘담음’ 상태`, (await sonatus.getAttribute('data-state')) === 'picked');
  const factLabel = await sonatus.locator('.fact-block .block-label').innerText();
  const interpLabel = await sonatus.locator('.interp-block .block-label').innerText();
  check(`${tag} 공식 사실과 추천 해석 구분 표시`, factLabel === '공식 사실' && interpLabel.startsWith('추천 해석'));
  await noOverflow(page, `${tag} 부스 발견`);
  await smallTargets(page, `${tag} 부스 발견`);
  await page.screenshot({ path: join(outDir, `${tag}-3-booths.png`), fullPage: true });

  // C: 제외 전 루트 기록
  await page.getByRole('link', { name: '선택한 부스로 루트 비교' }).click();
  await page.waitForURL('**/routes');
  const beforeObs = await page.evaluate(() => ({
    headline: document.querySelector('main h1')?.textContent,
    stops: [...document.querySelectorAll('.timeline .stop')].map((li) => `${li.querySelector('.stop-time .num')?.textContent} ${li.querySelector('.stop-title')?.childNodes[0]?.textContent}`),
    pins: [...document.querySelectorAll('.route-map .pin-label')].map((t) => t.textContent),
    cost: [...document.querySelectorAll('table.compare tbody tr')][0]?.querySelector('td[data-label="1인 비용(입장비)"]')?.textContent,
    pass: [...document.querySelectorAll('table.compare tbody tr')][0]?.querySelector('td[data-label="필요 패스"]')?.textContent,
  }));
  // 제외
  await page.getByRole('link', { name: '부스 다시 고르기' }).click();
  await page.waitForURL('**/booths');
  await page.locator('.cand[data-activity="booth-sonatus"] button[data-act="excluded"]').click();
  check(`${tag} 제외 후 카드 상태·포커스 유지`, (await sonatus.getAttribute('data-state')) === 'excluded' && (await page.evaluate(() => document.activeElement?.getAttribute('data-act'))) === 'excluded');
  await page.getByRole('link', { name: '선택한 부스로 루트 비교' }).click();
  await page.waitForURL('**/routes');
  const afterObs = await page.evaluate(() => ({
    headline: document.querySelector('main h1')?.textContent,
    stops: [...document.querySelectorAll('.timeline .stop')].map((li) => `${li.querySelector('.stop-time .num')?.textContent} ${li.querySelector('.stop-title')?.childNodes[0]?.textContent}`),
    pins: [...document.querySelectorAll('.route-map .pin-label')].map((t) => t.textContent),
    cost: [...document.querySelectorAll('table.compare tbody tr')][0]?.querySelector('td[data-label="1인 비용(입장비)"]')?.textContent,
    pass: [...document.querySelectorAll('table.compare tbody tr')][0]?.querySelector('td[data-label="필요 패스"]')?.textContent,
    selection: document.querySelector('.selection-box')?.textContent,
  }));
  observations[`${tag}-C`] = { before: beforeObs, after: afterObs };
  check(
    `${tag} C 제외 전: Sonatus 부스 + W218`,
    beforeObs.stops.some((x) => x.includes('Sonatus 부스')) && beforeObs.stops.some((x) => x.includes('SDV at Scale')) && beforeObs.pins.includes('#5925'),
    JSON.stringify(beforeObs.stops),
  );
  check(
    `${tag} C 제외 후: 부스 빠지고 W218·패스 요건 유지`,
    !afterObs.stops.some((x) => x.includes('Sonatus 부스')) && !afterObs.pins.includes('#5925') && afterObs.stops.some((x) => x.startsWith('11:00') && x.includes('SDV at Scale')) && /Connect2Car/.test(afterObs.pass || '') && /Premium/.test(afterObs.pass || ''),
    JSON.stringify(afterObs),
  );
  const reason = await page.locator('.verdict-reason').innerText();
  check(`${tag} 예산 $300: 미확인 추가금 판단 보류`, reason.includes('판단 보류') && !/Connect2Car: 예산 안/.test(reason));
  await page.getByRole('button', { name: '미팅 준비 메모 복사' }).click();
  await page.locator('.copy-status').filter({ hasText: /복사/ }).waitFor({ timeout: 5000 }).catch(() => {});
  const memoAfter = await readClipboard(page);
  check(`${tag} C 제외 후 메모에 부스 없음`, memoAfter.includes('SDV at Scale') && !memoAfter.includes('#5925'), memoAfter.split('\n').slice(0, 3).join(' / '));
  const pAfter = await printState(page);
  check(`${tag} C 제외 후 인쇄물에 부스 없음`, pAfter.detail && !pAfter.visibleText.includes('#5925') && pAfter.visibleText.includes('W218'));
  await restoreScreen(page, width, height);

  // 다시 담기(두 번 눌러도 한 번)
  await page.getByRole('link', { name: '부스 다시 고르기' }).click();
  await page.waitForURL('**/booths');
  const pickBtn = page.locator('.cand[data-activity="booth-sonatus"] button[data-act="picked"]');
  await pickBtn.click();
  await pickBtn.click();
  await page.getByRole('link', { name: '선택한 부스로 루트 비교' }).click();
  await page.waitForURL('**/routes');
  const againStops = await page.locator('.timeline .stop .stop-title').allInnerTexts();
  const againPins = await page.locator('.route-map .pin-label').allTextContents();
  check(
    `${tag} C 다시 담기: 한 번만 반영`,
    againStops.filter((t) => t.includes('Sonatus 부스')).length === 1 && againPins.filter((t) => t === '#5925').length === 1,
    `${againStops.length} stops`,
  );
  const rows = await page.locator('table.compare tbody tr').count();
  check(`${tag} 비교안 2~3개`, rows >= 2 && rows <= 3, String(rows));
  check(`${tag} 비교표 ‘필수 발표 포기’ 표시`, (await page.locator('table.compare').innerText()).includes('필수 발표 포기'));
  await noOverflow(page, `${tag} 루트 비교`);
  await smallTargets(page, `${tag} 루트 비교`);

  // 핀 ↔ 시간표
  const pin = page.locator('.route-map .pin[data-stop="1"]');
  await pin.scrollIntoViewIfNeeded();
  await pin.click();
  check(`${tag} 핀 1 → 시간표 1 선택`, String(await page.locator('.stop[data-stop="1"]').getAttribute('class')).includes('is-selected'));
  check(`${tag} 핀 선택 후 포커스 유지`, (await page.evaluate(() => document.activeElement?.getAttribute('data-stop'))) === '1');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  check(`${tag} 키보드로 핀 2 선택`, (await page.locator('.route-map .pin[data-stop="2"]').getAttribute('aria-pressed')) === 'true');
  await page.locator('.stop[data-stop="3"] .stop-num').click();
  check(`${tag} 시간표 3 → 핀 3 선택`, String(await page.locator('.route-map .pin[data-stop="3"]').getAttribute('class')).includes('is-selected'));
  await page.screenshot({ path: join(outDir, `${tag}-4-routes.png`), fullPage: true });

  await page.locator('table.compare tbody tr').nth(1).getByRole('button').click();
  check(`${tag} ‘이 루트 자세히’ → 상세 포커스`, (await page.evaluate(() => document.activeElement?.id)) === 'detail-h');
  await page.locator('table.compare tbody tr').nth(0).getByRole('button').click();

  await page.getByRole('button', { name: '미팅 준비 메모 복사' }).click();
  await page.locator('.copy-status').filter({ hasText: /복사/ }).waitFor({ timeout: 5000 }).catch(() => {});
  const memo = await readClipboard(page);
  check(`${tag} 메모 복사(평문)`, memo.includes('미팅 준비 메모') && memo.includes('공식 경로') && !/@|요청 완료|예약 완료/.test(memo));
  writeFileSync(join(outDir, `${tag}-memo.txt`), memo);

  const ps = await printState(page);
  const allowed = new Set([...ps.stopLinks, 'https://www.ces.tech/attend/conference-program/', 'https://www.ces.tech/attendee-guides/registration-information/', 'https://www.ces.tech/explore-ces/maps-and-locations/lvcc-campus/']);
  check(
    `${tag} 인쇄: 선택 루트만(비교표·다른 선택지·제외 목록·전체 출처 숨김)`,
    !ps.compare && !ps.extras && !ps.exclusions && !ps.basis && ps.detail && ps.timeline && ps.map && ps.cost && ps.unverified && ps.routeSources,
    JSON.stringify({ ...ps, visibleText: undefined, srcLinks: ps.srcLinks.length, stopLinks: ps.stopLinks.length }),
  );
  check(`${tag} 인쇄: 출처는 이 루트 것만·확인일 표기`, ps.srcLinks.every((u) => allowed.has(u)) && ps.visibleText.includes('확인일 2026-11-26'), ps.srcLinks.join(' '));
  check(`${tag} 인쇄: 출처 URL 출력·잘림 없음`, ps.after.includes('https://') && ps.wide === 0);
  await page.pdf({ path: join(outDir, `${tag}-print.pdf`), format: 'A4', printBackground: true });
  await restoreScreen(page, width, height);

  await page.reload();
  check(`${tag} 새로고침 후 결과 유지`, (await page.locator('main h1').innerText()).includes('W218'));
  await page.goto(base + '/no-such-page');
  check(`${tag} 없는 경로 안내`, (await page.locator('main h1').innerText()).includes('찾는 화면이 없습니다'));
  check(`${tag} 콘솔 오류 없음`, log.errors.length === 0, log.errors.join(' | '));
  await ctx.close();
  return exampleHeadline;
}

/* ---------- A·B + 고객 정보 안전성 ---------- */
const FAKE = 'ZQX가상센서-7731';
async function scenarioAB(width, height, tag) {
  const { ctx, page, log } = await newPage(width, height);
  await fillBrief(page, {
    product: 'vehicle-sensor',
    productName: FAKE,
    counterpart: 'validation-partner',
    nextStep: 'joint-validation',
    interest: '',
    interests: ['sdv'],
    targets: [['session', 'session-sdv-scale', 'must']],
  });
  const aNames = await candNames(page);
  const aWhy = await page.locator('.cand .why-line').allInnerTexts();
  const aAsk = await page.locator('.cand .ask-line').allInnerTexts();
  const aText = await page.locator('main').innerText();
  observations[`${tag}-A`] = { h1: await page.locator('main h1').innerText(), candidates: aNames, why: aWhy, ask: aAsk };
  check(`${tag} A: 후보 dSPACE 한 곳`, aNames.join(',') === 'dSPACE', aNames.join(','));
  check(`${tag} A: 추천 이유·현장 질문 각각 표시`, aWhy.length === 1 && aAsk.length === 1 && aAsk[0].includes('귀사의 검증 환경에서 시험하려면'));
  check(`${tag} A: 협업·미팅 확정 표현 없음`, !/확정됐|확정되었|미팅이 잡|협업이 확정|협업 확정/.test(aText));
  check(`${tag} A: 가상 제품명은 글자로 표시`, aText.includes(FAKE));
  await noOverflow(page, `${tag} A 부스 발견`);
  await page.screenshot({ path: join(outDir, `${tag}-A-booths.png`), fullPage: true });

  await editStep1(page, { counterpart: 'distributor', nextStep: 'sample-supply' });
  const bNames = await candNames(page);
  const bH1 = await page.locator('main h1').innerText();
  const bLine = await page.locator('.shortfall-line').innerText().catch(() => '');
  const bText = await page.locator('main').innerText();
  observations[`${tag}-B`] = { h1: bH1, candidates: bNames, shortfall: bLine };
  check(`${tag} B: 목록 비고 ‘검증된 후보 부족’`, bNames.length === 0 && bH1 === '검증된 후보 부족' && bLine.length > 0, bLine);
  check(`${tag} B: A의 기술 후보를 다시 보이지 않음`, !bText.includes('dSPACE') && !bText.includes('HIL/SIL'));

  await editStep1(page, { interest: 'dSPACE' });
  const b2Names = await candNames(page);
  const b2H1 = await page.locator('main h1').innerText();
  const b2Interest = await page.locator('.interest-checks').innerText().catch(() => '');
  observations[`${tag}-B-named`] = { h1: b2H1, candidates: b2Names, interestNote: b2Interest };
  check(`${tag} B: 관심 기업에 dSPACE를 넣어도 판정 동일`, b2Names.length === 0 && b2H1 === '검증된 후보 부족' && (await page.locator('.shortfall-line').innerText()) === bLine, b2Interest.replace(/\n/g, ' '));
  await page.screenshot({ path: join(outDir, `${tag}-B-booths.png`), fullPage: true });

  // 세션 중심 루트로 계속 + 인쇄 미리보기
  await page.getByRole('link', { name: '선택한 부스로 루트 비교' }).click();
  await page.waitForURL('**/routes');
  const bStops = await page.locator('.timeline .stop .stop-title').allInnerTexts();
  const bHead = await page.locator('main h1').innerText();
  observations[`${tag}-B-route`] = { headline: bHead, stops: bStops, selection: await page.locator('.selection-box').innerText() };
  check(`${tag} B: 후보 없어도 필수 세션으로 루트 계산 계속`, bStops.some((t) => t.includes('SDV at Scale')) && !bStops.some((t) => t.includes('부스')), bHead);
  await printState(page);
  await page.pdf({ path: join(outDir, `${tag}-B-print.pdf`), format: 'A4' });
  await restoreScreen(page, width, height);

  // 개인정보: 네트워크·주소·콘솔·영구 저장소
  const ext = log.requests.filter((r) => !r.url.startsWith(base));
  const leakReq = log.requests.filter((r) => r.url.includes(FAKE) || r.url.includes(encodeURIComponent(FAKE)) || r.post.includes(FAKE));
  const nonGet = log.requests.filter((r) => r.method !== 'GET');
  const persist = await page.evaluate(async () => ({
    local: localStorage.length,
    cookie: document.cookie,
    idb: indexedDB.databases ? (await indexedDB.databases()).length : -1,
    caches: 'caches' in window ? (await caches.keys()).length : 0,
    sw: navigator.serviceWorker ? (await navigator.serviceWorker.getRegistrations()).length : 0,
    sessionHas: Object.keys(sessionStorage).some((k) => (sessionStorage.getItem(k) || '').includes('ZQX')),
  }));
  observations[`${tag}-privacy`] = {
    totalRequests: log.requests.length,
    externalRequests: ext.map((r) => r.url),
    requestsWithName: leakReq.length,
    nonGetRequests: nonGet.length,
    urlHasName: page.url().includes('ZQX'),
    consoleHasName: log.console.some((c) => c.includes('ZQX')),
    persist,
  };
  check(`${tag} 개인정보: 외부 요청 0·이름 포함 요청 0·GET 외 요청 0`, ext.length === 0 && leakReq.length === 0 && nonGet.length === 0, `총 ${log.requests.length}건`);
  check(`${tag} 개인정보: 주소·콘솔에 이름 없음`, !page.url().includes('ZQX') && !log.console.some((c) => c.includes('ZQX')));
  check(`${tag} 개인정보: 영구 저장소 미사용, sessionStorage에만 존재`, persist.local === 0 && persist.cookie === '' && persist.idb <= 0 && persist.caches === 0 && persist.sw === 0 && persist.sessionHas, JSON.stringify(persist));

  // 입력 지우기 → 새로고침·뒤로 가기·직접 열기
  await page.getByRole('button', { name: '입력 지우기' }).click();
  const after = [];
  const snap = async (label) => {
    const text = await page.locator('main').innerText();
    const ss = await page.evaluate(() => Object.keys(sessionStorage).map((k) => sessionStorage.getItem(k) || '').join(' '));
    after.push({ label, url: page.url(), h1: await page.locator('main h1').innerText(), nameInDom: text.includes('ZQX'), nameInSession: ss.includes('ZQX'), candidates: (await candNames(page)).length, stops: await page.locator('.timeline .stop').count() });
  };
  await snap('지우기 직후');
  await page.reload();
  await snap('새로고침');
  await page.goBack();
  await snap('뒤로 가기');
  await page.goto(base + '/routes');
  await snap('/routes 직접');
  await page.goto(base + '/booths');
  await snap('/booths 직접');
  await page.goto(base + '/brief');
  const productField = await page.locator('#f-productName').inputValue();
  after.push({ label: '/brief 제품명 칸', value: productField });
  observations[`${tag}-cleared`] = after;
  check(
    `${tag} 입력 지우기 후 복원 없음`,
    after.filter((x) => 'h1' in x).every((x) => !x.nameInDom && !x.nameInSession && x.candidates === 0 && x.stops === 0 && x.h1.length > 0) && productField === '',
    JSON.stringify(after.map((x) => x.h1 ?? x.value)),
  );
  check(`${tag} A·B 콘솔 오류 없음`, log.errors.length === 0, log.errors.join(' | '));
  await ctx.close();
}

/* ---------- 예시 = 직접 입력 ---------- */
async function exampleEqualsManual(width, height, tag) {
  const ex = await newPage(width, height);
  await ex.page.goto(base + '/');
  await ex.page.getByRole('button', { name: '모빌리티 팀 예시 보기' }).click();
  await ex.page.waitForURL('**/routes');
  const exH = await ex.page.locator('main h1').innerText();
  const exT = await ex.page.locator('table.compare').innerText();
  const exStops = await ex.page.locator('.timeline .stop').allInnerTexts();
  await ex.ctx.close();

  const m = await newPage(width, height);
  await fillBrief(m.page, {
    product: 'vehicle-software',
    productName: '차량 데이터 수집 소프트웨어(가상)',
    counterpart: 'validation-partner',
    nextStep: 'demo',
    interest: '',
    companyName: '한빛모빌리티',
    industry: 'oem-parts',
    interests: ['sdv', 'physical-ai', 'mobility-business'],
    role: 'bizdev',
    outcome: 'partner',
    targets: [['meeting', 'sonatus', 'nice']],
  });
  await m.page.locator('.cand[data-activity="booth-sonatus"] button[data-act="picked"]').click();
  await m.page.getByRole('link', { name: '선택한 부스로 루트 비교' }).click();
  await m.page.waitForURL('**/routes');
  const mH = await m.page.locator('main h1').innerText();
  const mT = await m.page.locator('table.compare').innerText();
  const mStops = await m.page.locator('.timeline .stop').allInnerTexts();
  check(`${tag} 예시와 직접 입력(같은 조건) 결과 동일`, exH === mH && exT === mT && exStops.join('|') === mStops.join('|'), mH);
  await m.ctx.close();
}

/* ---------- 특수문자·긴 텍스트 ---------- */
async function specialText(width, height, tag) {
  const { ctx, page, log } = await newPage(width, height);
  const odd = `<img src=x onerror="window.__x=1">'센서' & "모듈"`;
  await fillBrief(page, { product: 'vehicle-sensor', productName: odd, counterpart: 'validation-partner', nextStep: 'joint-validation', interest: '<b>dSPACE</b>, "Acme"' });
  const line = await page.locator('.product-line').innerText();
  const injected = await page.evaluate(() => ({ img: document.querySelectorAll('main img').length, b: document.querySelectorAll('main b').length, x: window.__x === 1 }));
  check(`${tag} 꺾쇠·따옴표 입력은 글자로 표시(요소·스크립트 생성 없음)`, line.includes(odd) && injected.img === 0 && injected.b === 0 && !injected.x, JSON.stringify(injected));
  const ic = await page.locator('.interest-checks').innerText();
  check(`${tag} 꺾쇠 포함 관심 기업명은 표본 밖으로 처리`, ic.includes('<b>dSPACE</b>') && ic.includes('현재 검증 표본에 없음'));
  await page.locator('.cand[data-activity="booth-dspace"] button[data-act="picked"]').click();
  await page.getByRole('link', { name: '선택한 부스로 루트 비교' }).click();
  await page.waitForURL('**/routes');
  await page.getByRole('button', { name: '미팅 준비 메모 복사' }).click();
  await page.locator('.copy-status').filter({ hasText: /복사/ }).waitFor({ timeout: 5000 }).catch(() => {});
  const memo = await readClipboard(page);
  check(`${tag} 메모는 평문으로 복사`, memo.includes(odd));
  const ps = await printState(page);
  check(`${tag} 인쇄물에 글자로 표시`, ps.visibleText.includes(odd));
  await restoreScreen(page, width, height);

  // 긴 텍스트: 80자 표시, 81자 이상은 저장값을 바꿔도 오류로 안내
  const long = '가'.repeat(40) + 'A'.repeat(40);
  await page.evaluate((v) => {
    const k = 'cesbrief.v1.draft.own';
    const d = JSON.parse(sessionStorage.getItem(k));
    d.productName = v;
    sessionStorage.setItem(k, JSON.stringify(d));
  }, long);
  await page.goto(base + '/booths');
  check(`${tag} 80자 제품명 표시`, (await page.locator('.product-line').innerText()).includes(long));
  await noOverflow(page, `${tag} 긴 제품명 부스 발견`);
  await page.goto(base + '/routes');
  await noOverflow(page, `${tag} 긴 제품명 루트 비교`);
  await page.evaluate((v) => {
    const k = 'cesbrief.v1.draft.own';
    const d = JSON.parse(sessionStorage.getItem(k));
    d.productName = v;
    sessionStorage.setItem(k, JSON.stringify(d));
  }, long + '초과');
  await page.goto(base + '/routes');
  const h1 = await page.locator('main h1').innerText();
  check(`${tag} 81자 이상(저장값 조작)은 오류 안내, 화면 유지`, h1.includes('확인할 항목') && (await page.locator('main').innerText()).includes('80자 이내'), h1);
  check(`${tag} 특수문자 흐름 콘솔 오류 없음`, log.errors.length === 0, log.errors.join(' | '));
  await ctx.close();
}

/* ---------- 운영 데이터 이상값(테스트에서만 모듈 응답을 바꿔 확인) ---------- */
async function operatorData(width, height, tag) {
  const { ctx, page, log } = await newPage(width, height);
  const real = readFileSync(join(root, 'dist', 'assets', 'js', 'data', 'exhibitors.js'), 'utf-8');
  const src = (id, url, supports = ['participation', 'product', 'location', 'role']) => ({ id, label: `출처 "${id}" <i>x</i>`, url, verifiedAt: '2026-11-26', supports });
  const mk = (id, over = {}) => ({
    facts: {
      id,
      name: over.name ?? `Test ${id}`,
      eventYear: 2027,
      products: [{ text: over.product ?? '차량용 센서 검증 장비', sourceIds: ['s'] }],
      location: over.location ?? { status: 'confirmed', zone: 'lvcc-west', hall: 'LVCC West Hall', booth: '#9100', sourceIds: ['s'] },
      roleEvidence: [{ role: 'validation-partner', basis: 'exhibit', text: '검증 장비 전시(테스트)', sourceIds: ['s'] }],
      sources: [src('s', over.url ?? 'https://example.com/test')],
    },
    operator: {
      productLinks: [{ product: 'vehicle-sensor', text: over.fit ?? '테스트 연결' }],
      nextSteps: ['joint-validation'],
      questions: { default: over.question ?? '테스트 질문?' },
      topics: [],
      roles: [],
      outcomes: [],
    },
  });
  const extra = [
    mk('xss-test', {
      name: 'Test <b>Co</b> "Q"',
      product: '<img src=x onerror="window.__y=1"> "센서" 검증',
      fit: '<script>window.__z=1</script> 해석 "따옴표"',
      question: `질문 <u>밑줄</u> 'x'?`,
    }),
    mk('bad-url', { url: 'javascript:alert(1)' }),
    mk('http-url', { url: 'http://example.com/insecure' }),
    { facts: { id: 'missing-fields', eventYear: 2027 }, operator: {} },
    mk('unconfirmed-loc', { location: { status: 'unconfirmed', note: '부스 번호 미공개(테스트)' } }),
    mk('session-as-booth', { url: 'https://www.ces.tech/schedule/some-session/' }),
  ];
  const patched = real.replace('export const EXHIBITOR_RECORDS = [', `export const EXHIBITOR_RECORDS = [...${JSON.stringify(extra)},`);
  check(`${tag} 운영 데이터 패치 적용 준비`, patched !== real);
  await page.route('**/assets/js/data/exhibitors.js', (route) => route.fulfill({ status: 200, contentType: 'text/javascript; charset=utf-8', body: patched }));
  await fillBrief(page, { product: 'vehicle-sensor', productName: '', counterpart: 'validation-partner', nextStep: 'joint-validation', interest: '' });
  const names = await candNames(page);
  const flags = await page.evaluate(() => ({ y: window.__y === 1, z: window.__z === 1, img: document.querySelectorAll('main img').length, b: document.querySelectorAll('main .cand b, main .cand u, main .cand i, main script').length }));
  const links = await page.locator('main a.src-link').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
  const text = await page.locator('main').innerText();
  observations[`${tag}-operator-data`] = { candidates: names, flags, links };
  check(`${tag} 운영 설명의 꺾쇠·따옴표는 글자로 표시`, names.includes('Test <b>Co</b> "Q"') && text.includes('<img src=x onerror="window.__y=1"> "센서" 검증') && !flags.y && !flags.z && flags.img === 0 && flags.b === 0, JSON.stringify(flags));
  check(`${tag} 잘못된 주소·필수 필드 누락·세션 페이지 근거 전시사는 표시 안 함`, !names.some((n) => /bad-url|http-url|missing|session-as-booth/.test(n)), names.join(', '));
  check(`${tag} 출처 링크는 HTTPS만`, links.length > 0 && links.every((u) => u.startsWith('https://') && !u.includes('ZQX')), links.join(' '));
  const unc = page.locator('.cand[data-activity="booth-unconfirmed-loc"]');
  check(`${tag} 위치 미확인 후보는 담기 비활성`, (await unc.count()) === 1 && (await unc.locator('button[data-act="picked"]').isDisabled()));
  check(`${tag} 운영 데이터 제외 건수 안내`, text.includes('운영 데이터 4건'), (text.match(/운영 데이터 \d+건[^\n]*/) || [''])[0]);
  check(`${tag} 운영 데이터 이상값에도 화면 동작`, log.errors.length === 0 && names.length >= 2, log.errors.join(' | '));
  await ctx.close();
}

/* ---------- 구버전 탭 저장값·손상값 ---------- */
async function oldStorage(width, height, tag) {
  const { ctx, page, log } = await newPage(width, height);
  await page.goto(base + '/');
  await page.evaluate(() => {
    sessionStorage.setItem('cesbrief.v1.active', JSON.stringify('own'));
    sessionStorage.setItem('cesbrief.v1.submitted.own', 'true');
    sessionStorage.setItem(
      'cesbrief.v1.draft.own',
      JSON.stringify({ companyName: '구버전', role: 'bizdev', outcome: 'partner', date: '2027-01-06', availStart: '10:30', availEnd: '16:00', registrationDate: '2026-11-26', budgetText: '300', targets: [{ kind: 'booth', refId: 'booth-sonatus', priority: 'must' }, { bad: 1 }] }),
    );
  });
  await page.goto(base + '/routes');
  const r1 = await page.locator('main h1').innerText();
  await page.goto(base + '/booths');
  const b1 = await page.locator('main h1').innerText();
  check(`${tag} 구버전 저장값: 멈추지 않고 확인 요청`, r1.includes('확인할 항목') && b1.includes('확인할 항목'), `${r1} / ${b1}`);
  await page.goto(base + '/brief');
  check(`${tag} 구버전 저장값: 브리프에서 이전 값 유지`, (await page.locator('#f-companyName').inputValue()) === '구버전');
  await page.evaluate(() => sessionStorage.setItem('cesbrief.v1.draft.own', '{broken json'));
  await page.goto(base + '/routes');
  const r2 = await page.locator('main h1').innerText();
  check(`${tag} 손상된 저장값: 빈 화면 아님`, r2.length > 0, r2);
  check(`${tag} 저장값 이상 콘솔 오류 없음`, log.errors.length === 0, log.errors.join(' | '));
  await ctx.close();
}

/* ---------- 정적 호스팅: 하위 경로(GitHub Pages 프로젝트 사이트 방식)·file:// ---------- */
const PREFIX = '/ces-visit-strategy-brief/';
function pagesLikeServer(dir, prefix) {
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
  const srv = createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (!u.pathname.startsWith(prefix)) return res.writeHead(404).end();
    let file = resolve(dir, '.' + '/' + decodeURIComponent(u.pathname.slice(prefix.length)));
    if (!file.startsWith(dir)) return res.writeHead(400).end();
    if (existsSync(file) && statSync(file).isDirectory()) {
      if (!u.pathname.endsWith('/')) return res.writeHead(301, { location: u.pathname + '/' }).end();
      file = join(file, 'index.html');
    }
    if (!existsSync(file)) return res.writeHead(404, { 'content-type': types['.html'] }).end(readFileSync(join(dir, '404.html')));
    res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' }).end(readFileSync(file));
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok(srv)));
}

async function hosting(tag) {
  const dist = join(root, 'dist');
  const srv = await pagesLikeServer(dist, PREFIX);
  const sub = `http://127.0.0.1:${srv.address().port}${PREFIX}`;
  const { ctx, page, log } = await newPage(1280, 900);
  const bad = [];
  page.on('response', (r) => r.status() >= 400 && bad.push(`${r.status()} ${new URL(r.url()).pathname}`));
  for (const [p, want] of [['', 'CES에서 누구를'], ['brief/', '회사 브리프'], ['booths', '부스'], ['routes', '브리프']]) {
    await page.goto(sub + p);
    const h1 = await page.locator('main h1').innerText();
    const css = await page.evaluate(() => getComputedStyle(document.body).fontSize);
    check(`${tag} 하위 경로 ${PREFIX}${p}: 화면·스타일 로드`, h1.includes(want) && css === '17px', `${h1.slice(0, 30)} / ${css}`);
  }
  check(`${tag} 하위 경로: 자산 4xx 없음`, bad.length === 0, bad.join(' '));
  await page.goto(sub);
  await page.getByRole('button', { name: '모빌리티 팀 예시 보기' }).click();
  await page.waitForURL(`**${PREFIX}routes`);
  const navHrefs = await page.locator('.site-nav a').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
  check(`${tag} 하위 경로: 이동 주소·링크가 기준 경로 안에 있음`, navHrefs.every((h) => h.startsWith(PREFIX)), navHrefs.join(' '));
  await page.reload();
  check(`${tag} 하위 경로: 결과 새로고침 유지`, (await page.locator('main h1').innerText()).includes('Standard 패스($149)'));
  check(`${tag} 하위 경로 콘솔 오류 없음`, log.errors.length === 0, log.errors.join(' | '));
  await ctx.close();
  srv.close();

  const f = await newPage(1280, 900);
  await f.page.goto(pathToFileURL(join(dist, 'index.html')).href);
  await f.page.waitForTimeout(3500);
  const fb = await f.page.evaluate(() => {
    const el = document.querySelector('.boot-fallback');
    return el ? { opacity: getComputedStyle(el).opacity, text: el.textContent } : null;
  });
  check(`${tag} file://로 직접 열면 빈 화면 대신 실행 안내`, !!fb && fb.opacity === '1' && fb.text.includes('npm start'), fb ? fb.text.trim().slice(0, 40) : 'none');
  await f.ctx.close();
}

try {
  await hosting('static');
  for (const [w, hgt, tag] of [
    [390, 844, 'm390'],
    [1280, 900, 'd1280'],
  ]) {
    await mainFlow(w, hgt, tag);
    await scenarioAB(w, hgt, tag);
    await specialText(w, hgt, tag);
  }
  await exampleEqualsManual(1280, 900, 'd1280');
  await exampleEqualsManual(390, 844, 'm390');
  await operatorData(1280, 900, 'd1280');
  await oldStorage(390, 844, 'm390');
} finally {
  await browser.close();
  server.close();
}
writeFileSync(join(outDir, 'results.json'), JSON.stringify(results, null, 2));
writeFileSync(join(outDir, 'observations.json'), JSON.stringify(observations, null, 2));
console.log(`\n${results.length - failed}/${results.length} 통과`);
process.exit(failed ? 1 : 0);
