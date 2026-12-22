// 화면 흐름 점검(선택). 앱 의존성에는 넣지 않았다.
//   PLAYWRIGHT_CORE=/path/to/playwright-core CHROME_PATH=/path/to/chrome npm run e2e
// 결과: artifacts/e2e/results.json, observations.json, 스크린샷·PDF·메모
//
// 원칙
// - 테스트는 가상 기업·가상 제품명만 쓴다. 실제 고객 정보를 넣지 않는다.
// - 실제 클립보드를 읽거나 쓰지 않는다. navigator.clipboard.writeText를 테스트용 함수로 바꿔 넘겨받은 글을 확인한다.
// - 한글 글꼴이 없는 환경에서도 줄바꿈·넘침을 실제에 가깝게 재도록 테스트 전용 한글 폭 대용 글꼴을 건다
//   (scripts/hangul-proxy-font.mjs, E2E_NO_PROXY_FONT=1이면 끈다). 글자 모양 판단에는 쓸 수 없다.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { extname, resolve } from 'node:path';
import { startServer } from './serve.mjs';
import {reviewDecisionFlow} from './decision-review-flow.mjs';
import {tripSurveyFlow} from './trip-survey-flow.mjs';
import { passUiFlow } from './pass-ui-flow.mjs';
import { useHangulProxy } from './hangul-proxy-font.mjs';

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

/** 테스트용 클립보드: 실제 클립보드 대신 넘겨받은 글을 window.__copied에 쌓는다. deny면 권한 거부를 흉내 낸다. */
function clipboardStub(mode) {
  window.__copied = [];
  const cb = {
    writeText: (t) => {
      if (mode === 'deny') return Promise.reject(new DOMException('테스트: 권한 거부', 'NotAllowedError'));
      window.__copied.push(String(t));
      return Promise.resolve();
    },
  };
  Object.defineProperty(Navigator.prototype, 'clipboard', { configurable: true, get: () => cb });
  if (mode === 'deny') document.execCommand = () => false;
}

async function newPage(width, height, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, locale: 'ko-KR', deviceScaleFactor: opts.scale || 1, reducedMotion: opts.reducedMotion || 'no-preference' });
  if (!process.env.E2E_NO_PROXY_FONT && !opts.noProxyFont) await useHangulProxy(ctx);
  await ctx.addInitScript(() => { window.__CES_TEST_FORMS__ = true; });
  await ctx.addInitScript(clipboardStub, opts.clipboard || 'ok');
  // Existing planner regressions start with an approved customer. The admission journey below starts empty.
  if (!opts.newApplicant) await ctx.addInitScript(prefix => {
    const path = location.pathname.startsWith(prefix) ? prefix : '/';
    const key = 'ces-consult.v1.' + path + 'ces2027-access';
    if (!sessionStorage.getItem(key)) sessionStorage.setItem(key, JSON.stringify({
      company:'검수 기업', email:'contact@example.com', purpose:'부스 방문', status:'approved',
    }));
  }, PREFIX);
  if (opts.storage) {
    await ctx.addInitScript((d) => {
      if (sessionStorage.getItem('__seeded')) return;
      for (const [k, v] of Object.entries(d)) sessionStorage.setItem(k, v);
      sessionStorage.setItem('__seeded', '1');
    }, opts.storage);
  }
  const page = await ctx.newPage();
  // Original fee comparisons use the early registration window. New schedule cases specify their own date.
  await page.clock.setFixedTime(new Date(opts.today ?? '2026-11-26T20:00:00Z'));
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
  const copy = await page.locator('main').innerText();
  const unexpectedCopy = copy.match(/(?:하세요|주세요|보세요|[가-힣]+나요[?]|검증 표본|sessionStorage|을\(를\))/g) || [];
  check(`${label}: 고객용 문체·용어 유지`, unexpectedCopy.length === 0, unexpectedCopy.join(', '));
  const r = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, w: window.innerWidth }));
  check(`${label}: 가로 넘침 없음`, r.sw <= r.w, `scrollWidth ${r.sw} / viewport ${r.w}`);
}

async function smallTargets(page, label) {
  const bad = await page.evaluate(() => {
    const els = [...document.querySelectorAll('.btn, .btn-text, .choice-opt, .prio-opt, .stop-num, .step-btn, .site-nav a, .answer-edit a, summary')];
    return els
      .filter((e) => e.offsetParent !== null && e.getClientRects().length > 0)
      .map((e) => ({ t: (e.textContent || '').trim().slice(0, 20), h: e.getBoundingClientRect().height }))
      .filter((x) => x.h < 43.5);
  });
  check(`${label}: 터치 영역 44px 이상`, bad.length === 0, bad.length ? JSON.stringify(bad.slice(0, 5)) : '');
}

/** 부스 선택 화면은 첫 진입에 전체 계산(planCesVisit)을 한 번만 하고, 선택을 바꿀 때 한 번 다시 계산합니다(Codex X10: 이전에는 첫 진입 3회). */
async function boothPlanCalls(w, hgt, tag) {
  const { ctx, page, log } = await newPage(w, hgt, { storage: { 'cesbrief.v1.active': JSON.stringify('example') } });
  await ctx.route('**/assets/js/events/ces2027/plan.js', async (route) => {
    const res = await route.fetch();
    const body = (await res.text()).replace('export function planCesVisit(brief) {',
      'export function planCesVisit(brief) { globalThis.__planCalls = (globalThis.__planCalls || 0) + 1;');
    await route.fulfill({ response: res, body });
  });
  await page.goto(base + '/booths');
  await page.waitForSelector('main h1');
  const first = await page.evaluate(() => globalThis.__planCalls ?? 0);
  check(`${tag} 부스 화면 첫 진입의 전체 계산 1회`, first === 1, `호출 ${first}회`);
  await page.locator('main button[aria-pressed="false"]').first().click();
  const after = await page.evaluate(() => globalThis.__planCalls ?? 0);
  check(`${tag} 부스 선택 변경 후 다시 계산 1회`, after - first === 1, `호출 ${after - first}회`);
  check(`${tag} 부스 화면 계산 횟수 확인 중 오류 없음`, log.errors.length === 0, log.errors.join(' | '));
  await ctx.close();
}

async function revisitPlan(width, tag) {
  const { ctx, page, log } = await newPage(width, 860, { today: '2026-12-14T20:00:00Z' });
  await ctx.route('**/assets/js/events/ces2027/firstPlan.js', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace('export function planCesRequest(q) {',
      'export function planCesRequest(q) { (globalThis.__courseCalls ??= []).push(q.course ?? "direct");');
    await route.fulfill({ response, body });
  });
  async function step(index) {
    if (await page.locator('.step-toggle').isVisible()) await page.locator('.step-toggle').click();
    await page.locator('.stepper li').nth(index).locator('a,button').click();
  }
  await page.goto(base + '/recommend-example');
  await page.locator('button.phone-confirm').click();
  const title = await page.locator('main h1').innerText();
  for (const index of [0, 1, 2, 3]) {
    await step(index);
    const label = await page.locator('.stepper li').nth(2).textContent();
    await step(4);
    check(tag+' 단계 '+(index+1)+'에서 최종 방문안 유지',
      label==='추천 방문안' && new URL(page.url()).pathname==='/plan' &&
      await page.locator('.stepper li[aria-current]').textContent()==='최종 방문안' &&
      await page.locator('main h1').innerText()===title && (await page.locator('.final-cover').innerText()).includes('Standard'));
  }
  const calculated = await page.evaluate(() => globalThis.__courseCalls ?? []);
  check(tag+' 동일 조건의 추천·비교·최종안 코스별 계산 1회',
    ['direct','industry','overview'].every(id=>calculated.includes(id)) &&
    new Set(calculated).size === calculated.length, calculated.join(', '));
  await step(0);
  await page.locator('#f-budget').fill('2000');
  await step(3);
  const recalculated = await page.evaluate(() => globalThis.__courseCalls ?? []);
  check(tag+' 입장 예산 변경 후 코스별 재계산',
    JSON.stringify(recalculated) === JSON.stringify([...calculated, ...calculated]), recalculated.join(', '));
  await step(4);
  check(tag+' 변경 전 방문안은 기록으로 분리', await page.locator('.plan-pending details').isVisible() &&
    await page.locator('.final-cover').count()===0 && log.errors.length===0);
  await ctx.close();
}

const radio = (page, field, value) => page.locator(`input[name="r-${field}"][value="${value}"]`).check({ force: true });
const nextStep = (page) => page.getByRole('button', { name: /^다음 단계/ }).click();
const submitBrief = (page) => page.getByRole('button', { name: /^(기업·활동 직접 선택|기업·활동 선택으로 돌아가기)$/ }).click();
const routeCta = (page) => page.locator('.route-cta a[href$="/compare"]');
const openActivities = (page) => page.getByRole('link',{name:'전체 발표·활동에서 추가'}).click();
// Preserve the legacy report's price, map, memo and print regression cases on its own URL.
const openLegacyReport = (page) => page.goto(base + '/routes');
async function openLegacyExample(page, baseUrl = base + '/') {
  await page.goto(baseUrl + 'routes');
  await page.getByRole('button', { name: '방문 계획 예시 보기', exact: true }).click();
}
const activeId = (page) => page.evaluate(() => document.activeElement?.id || '');

async function openPanel(page, name) {
  const btn = page.getByRole('button', { name }).first();
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
}
async function openOptional(page) {
  const d = page.locator('#optional-1');
  if (!(await d.evaluate((e) => e.open))) await d.locator('summary').click();
}
const stepOf = async (page) => Number(await page.locator('.step-title').getAttribute('data-step'));
async function toStep(page, n) {
  if ((await stepOf(page)) === n) return;
  if (await page.locator('.step-toggle').isVisible()) await page.locator('.step-toggle').click();
  await page.locator('.stepper .step').nth([2,1,3].indexOf(n)).locator('button').click();
}
async function startPurpose(page) {
  await radio(page, 'date', '2027-01-06');
  await page.locator('#f-budget').fill('300');
  await nextStep(page);
}
async function errorState(page) {
  return page.evaluate(() => ({
    summary: document.querySelector('.error-summary')?.hidden ? 0 : document.querySelectorAll('.error-summary li').length,
    title: document.querySelector('.error-summary')?.hidden ? '' : document.querySelector('.error-title')?.textContent || '',
    inline: [...document.querySelectorAll('.field-error')].filter((e) => !e.hidden && e.textContent).length,
    invalid: document.querySelectorAll('.step-host [aria-invalid=true]').length,
  }));
}

/** 방문 조건과 목적을 입력하고, 희망 회차가 있으면 기업·활동 화면에서 추가한다. */
async function fillBrief(page, v) {
  await page.goto(base + '/brief');
  await toStep(page, 2);
  if (v.fromProgram) {
    check('전체 일정에서 담은 날짜·현재 가격 기준일 유지',
      await page.locator(`input[name="r-date"][value="${v.date}"]`).isChecked() &&
      (await page.locator('#f-registrationDate').inputValue()) === '2026-12-07');
  }
  await radio(page, 'date', v.date || '2027-01-06');
  await page.locator('#f-availStart').fill(v.start || '10:30');
  await page.locator('#f-availEnd').fill(v.end || '16:00');
  await page.locator('#f-budget').fill(String(v.budget ?? 300));
  if (v.budgetPolicy) await radio(page,'budgetPolicy',v.budgetPolicy);
  if (v.heldPass) await radio(page,'heldPass',v.heldPass);
  if (v.paidTicket) {
    await page.getByText('구매한 트랙과 별도 티켓',{exact:true}).click();
    await page.locator(`input[type="checkbox"][value="${v.paidTicket}"]`).check();
  }
  await nextStep(page);
  await radio(page, 'productCategory', v.product);
  await radio(page, 'counterpart', v.counterpart);
  await radio(page, 'nextStep', v.nextStep);
  if (v.salesMarket) await page.locator('#f-salesMarket').fill(v.salesMarket);
  for (const t of v.interests || []) await page.locator(`#f-interests input[value="${t}"]`).check({ force: true });
  await radio(page, 'role', v.role || 'bizdev');
  await radio(page, 'outcome', v.outcome || 'partner');
  if (v.productName !== undefined || v.interest !== undefined || v.companyName || v.industry) await openOptional(page);
  if (v.productName !== undefined) await page.locator('#f-productName').fill(v.productName);
  if (v.interest !== undefined) await page.locator('#f-interestCompanies').fill(v.interest);
  if (v.companyName) await page.locator('#f-companyName').fill(v.companyName);
  if (v.industry) await page.locator('#f-industry').selectOption(v.industry);
  await submitBrief(page);
  if (!v.targets?.length) return;
  await openActivities(page);
  for (const [kind, id, pr] of v.targets || []) {
    if (kind === 'session') {
      await openPanel(page, '발표 목록에서 추가');
      if (v.fromProgram) check('새로고침 후 담은 회차 유지', await page.locator(`input[name="p-${kind}-${id}"][value="nice"]`).isChecked());
      if (!(await page.locator(`input[name="p-${kind}-${id}"]`).first().isVisible())) await openPanel(page, /다른 날 발표도 보기/);
    } else if (kind === 'booth') {
      await openPanel(page, '추가 전시 부스 선택');
    } else await openPanel(page, '담당팀 미팅 희망 추가');
    await page.locator(`input[name="p-${kind}-${id}"][value="${pr}"]`).check({ force: true });
  }
  await submitBrief(page);
  await page.waitForURL('**/booths');
}

/** 부스 화면의 ‘방문 목적 수정’에서 상대·다음 단계 등을 바꾸고 다시 부스 발견으로 */
async function editPurpose(page, v) {
  await page.getByRole('link', { name: '방문 목적 수정' }).click();
  await page.waitForURL('**/brief');
  if (v.counterpart) await radio(page, 'counterpart', v.counterpart);
  if (v.nextStep) await radio(page, 'nextStep', v.nextStep);
  if (v.interest !== undefined) {
    await openOptional(page);
    await page.locator('#f-interestCompanies').fill(v.interest);
  }
  await submitBrief(page);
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
    const thead = document.querySelector('.cost-table thead');
    return {
      compare: vis(document.querySelector('.compare-section')),
      terms: vis(document.querySelector('.terms')),
      extras: vis(document.querySelector('#extra-h')),
      exclusions: vis(document.querySelector('#ex-h')),
      basis: vis(document.querySelector('.basis')),
      conditions: vis(document.querySelector('.conditions')),
      detail: vis(document.querySelector('.detail')),
      detailOption: document.querySelector('.detail')?.getAttribute('data-option'),
      details: document.querySelectorAll('.detail').length,
      timeline: vis(document.querySelector('.timeline')),
      map: vis(document.querySelector('.route-map')),
      cost: vis(document.querySelector('.cost-block')),
      unverified: vis(document.querySelector('.unverified')),
      routeSources: vis(document.querySelector('.route-sources')),
      footer: vis(document.querySelector('.site-footer')),
      wordmarks: [...document.querySelectorAll('.wordmark')].filter(vis).length,
      theadDisplay: thead ? getComputedStyle(thead).display : '',
      srcLinks,
      stopLinks,
      routeSourcesText: document.querySelector('.route-sources')?.innerText || '',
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

/** 테스트용 클립보드가 마지막으로 받은 글 */
async function copied(page) {
  return page.evaluate(() => window.__copied.at(-1) ?? '');
}
async function copyMemo(page) {
  const n = await page.evaluate(() => window.__copied.length);
  await page.getByRole('button', { name: '미팅 준비 메모 복사' }).click();
  await page.waitForFunction((k) => window.__copied.length > k, n, { timeout: 5000 }).catch(() => {});
  return copied(page);
}

const pdfPages = (buf) => (buf.toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g) || []).length;

/** 화면 맨 위로 올린 뒤 요소의 아래 끝이 첫 화면 안에 있는지 */
async function inFirstScreen(page, selector) {
  return page.evaluate((sel) => {
    window.scrollTo({ top: 0, behavior: 'instant' });
    const el = document.querySelector(sel);
    if (!el || el.getClientRects().length === 0) return false;
    const r = el.getBoundingClientRect();
    return r.bottom <= window.innerHeight && r.top >= 0;
  }, selector);
}

/* ---------- E + C: 랜딩 예시 → 조건 수정 → 부스 발견 → 담기·제외 → 루트 비교 → 메모·인쇄 ---------- */
async function applicationFlow(width,height,tag) {
  const {ctx,page}=await newPage(width,height,{newApplicant:true});
  await page.goto(base+'/');
  await page.getByRole('link',{name:'방문 계획 신청',exact:true}).click();
  await page.getByLabel('기업명',{exact:true}).fill('센서 검토팀');
  await page.locator('#apply-person').fill('김예시');
  await page.locator('#apply-job').selectOption('연구개발·기술');
  const email = page.getByLabel('업무 이메일',{exact:true});
  check(tag+' 이메일 예시는 빈 입력칸에 표시',await email.inputValue()==='');
  await email.fill('sensor@example.com');
  await page.locator('#apply-position').fill('연구실장');
  await page.getByRole('button',{name:'기업 특성 입력'}).click();
  await page.locator('#description-0').fill('차량용 센서 개발');
  await page.locator('[name=customerGroups][value=기업]').check();
  await page.locator('#sector-0').selectOption('S04');
  await page.locator('input[value="R03"]').check();
  await page.locator('input[value="P028"]').check();
  await page.locator('#stage').selectOption('연구개발');
  await page.getByRole('button',{name:'신청 내용 확인',exact:true}).click();
  await page.getByRole('button',{name:'이용 신청 제출',exact:true}).click();
  await page.goto(base+'/brief');
  check(tag+' 검토 대기 단계 보존',await page.locator('h1').innerText()==='신청 내용을 검토 중입니다.');
  await page.getByRole('link',{name:'공개 방문안 예시'}).click();
  check(tag+' 승인 전 공개 사례 이용',await page.locator('.course-picker').count()===1);
  await page.goto(base+'/apply');
  await page.getByRole('link',{name:'운영자 승인 미리보기'}).click();
  await page.getByRole('button',{name:'이용 승인'}).click();
  await page.getByRole('link',{name:'승인된 고객 화면 열기'}).click();
  await page.getByRole('button',{name:'방문 목적 입력'}).click();
  await page.reload();
  check(tag+' 승인 후 방문 목적 입력과 회사명 인계',await page.locator('.step-title').count()===1 &&
    await page.evaluate(()=>JSON.parse(sessionStorage.getItem('cesbrief.v1.draft.own')).companyName)==='센서 검토팀');
  await ctx.close();
}

async function mainFlow(width, height, tag) {
  const { ctx, page, log } = await newPage(width, height);
  await page.goto(base + '/');
  const intro = page.locator('.event-intro');
  const cta = page.getByRole('link',{name:'방문 계획 신청',exact:true});
  const scale=await intro.locator('.event-scale').innerText();
  check(tag+' 전년도 실적과 출처', ['CES 2026','4,100여 곳','148,392명'].every(t=>scale.includes(t))&&
    await intro.locator('.event-scale a[href*="ces2026_auditsummary.pdf"]').count()===1);
  if(width<=760){
    const margins=await page.evaluate(()=>['.event-figure','.event-apply h2','.event-actions .btn-primary','.event-actions a:not(.btn)'].map(s=>{
      const r=document.querySelector(s).getBoundingClientRect();return [r.left,innerWidth-r.right];
    }));
    check(tag+' 사진과 신청·예시 링크 좌우 정렬',margins.every(([l,r])=>Math.abs(l-r)<1)&&Math.abs(margins[1][0]-margins[2][0])<1);
  }
  const eventMore=intro.locator('.event-more summary');
  const phoneIntro=await eventMore.isVisible();
  if(phoneIntro)await eventMore.click();
  const introText = await intro.innerText();
  check(tag+' 행사 소개에 전시일·주최자·사전 행사 표기', ['미디어 데이','1월 4~5일','LVCC','C Space'].every(s=>introText.includes(s)));
  if(phoneIntro)await eventMore.click();
  check(tag+' 행사명과 날짜', ['CES 2027','1월 6일–9일','CTA'].every(x=>introText.includes(x)));
  const info = page.locator('.service-info');
  check(tag+' 사진 아래에는 장소와 연도만 표시', await intro.locator('figcaption').innerText()==='LVCC West Hall · CES 2025' &&
    await intro.locator('figure a').count()===0 && !await info.evaluate(d=>d.open));
  await info.locator('summary').click();
  check(tag+' 공식 자료와 사진 출처 열람',await info.locator('.event-sources a[href^="https://www.ces.tech/"]:visible').count()===4 &&
    await info.getByRole('link',{name:'Xuthoria'}).isVisible() && await info.getByRole('link',{name:'CC BY-SA 4.0'}).isVisible());
  await info.locator('summary').click();
  const introBox = await intro.boundingBox();
  const applyBox = await page.locator('.event-apply').boundingBox();
  check(tag+' 짧은 신청 영역은 행사 소개 아래에 배치',applyBox.y>=introBox.y+introBox.height-1 && applyBox.height<introBox.height);
  check(tag+' 신청과 공개 예시 분리',await cta.getAttribute('href')==='/apply' && await page.locator('.event-actions a[href="/visit-example"]').count()===1);
  check(tag+' 홈에 워드마크 한 개',await page.locator('.wordmark').count()===1);
  await noOverflow(page, `${tag} 랜딩`);
  await smallTargets(page, `${tag} 랜딩`);
  await page.screenshot({ path: join(outDir, `${tag}-1-landing.png`), fullPage: true });

  await openLegacyExample(page);
  await page.waitForURL('**/routes');
  const exampleHeadline = await page.locator('main h1').innerText();
  check(`${tag} 예시 결과: Standard $149`, exampleHeadline.includes('Standard 패스($149)') && !exampleHeadline.includes('Premium'), exampleHeadline);
  check(`${tag} 화면 전환 후 포커스가 제목`, (await page.evaluate(() => document.activeElement?.tagName)) === 'H1');
  await noOverflow(page, `${tag} 예시 결과`);
  await page.screenshot({ path: join(outDir, `${tag}-2-example-routes.png`), fullPage: true });

  // 조건 확인·수정: 펼침 → 항목별 ‘수정’이 그 질문으로 바로 이동
  await page.getByRole('button', { name: '조건 확인·수정' }).click();
  check(`${tag} ‘조건 확인·수정’ → 조건 목록 펼침·초점`, (await page.locator('details.conditions').evaluate((d) => d.open)) && (await activeId(page)) === 'cond-h');
  await page.getByRole('link', { name: '수정 발표' }).click();
  await page.waitForURL('**/brief');
  const toSessions = {
    step: await stepOf(page),
    panel: await page.locator('#sessions-panel').isVisible(),
    focus: await activeId(page),
    meeting: await page.locator('input[name="p-meeting-sonatus"][value="nice"]').isChecked(),
  };
  check(`${tag} 결과 ‘수정 발표’ → 3단계 발표 목록에 초점, 이전 값(미팅 희망) 유지`, toSessions.step === 3 && toSessions.panel && toSessions.focus === 'sessions-panel-h' && toSessions.meeting, JSON.stringify(toSessions));
  await page.locator('input[name="p-session-session-sdv-scale"][value="must"]').check({ force: true });
  const prio = await page.evaluate(() => {
    const labels = [...document.querySelectorAll('.prio-opt')].filter((l) => l.getClientRects().length);
    return {
      dark: labels.filter((l) => getComputedStyle(l).backgroundColor === 'rgb(23, 23, 23)').length,
      weights: [...new Set(labels.map((l) => getComputedStyle(l).fontWeight))],
      native: labels.every((l) => {
        const i = l.querySelector('input[type=radio]');
        return i && getComputedStyle(i).appearance !== 'none' && i.getBoundingClientRect().width >= 16;
      }),
    };
  });
  check(`${tag} 우선순위(안 함·관심·필수): 네이티브 라디오, 반전·굵기 변화 없음`, prio.dark === 0 && prio.weights.length === 1 && prio.native, JSON.stringify(prio));
  await noOverflow(page, `${tag} 브리프 3단계`);
  await smallTargets(page, `${tag} 브리프 3단계`);

  // 방문일을 바꿔도 필수 발표는 지우지 않고 충돌로 표시
  await toStep(page, 2);
  await radio(page, 'date', '2027-01-07');
  const dateNote = await page.locator('#date-note').innerText();
  await nextStep(page);
  await submitBrief(page);
  await openActivities(page);
  const chosen = await page.locator('#chosen').innerText();
  check(`${tag} 방문일 변경: 필수 W218 유지 + 다른 날 경고`, dateNote.includes('W218') && chosen.includes('W218') && chosen.includes('방문일과 다른 날'), `${dateNote.slice(0, 40)} / ${chosen.replace(/\n/g, ' ').slice(0, 80)}`);
  await toStep(page, 2);
  await radio(page, 'date', '2027-01-06');
  check(`${tag} 방문일 되돌리면 경고 사라짐`, await page.locator('#date-note').isHidden());

  // 오류: 요약·인라인·aria-invalid 개수가 같이 움직이고, 입력 중에는 새 오류를 만들지 않음
  await page.locator('#f-availEnd').fill('09:00');
  await nextStep(page);
  const errText = await page.locator('.error-summary').innerText();
  const e1 = await errorState(page);
  check(`${tag} 시간 역전 오류 설명`, errText.includes('종료 시각이 시작 시각보다 늦어야 합니다') && (await page.evaluate(() => document.activeElement?.classList.contains('error-summary'))));
  await page.locator('#f-budget').fill('abc');
  const e2 = await errorState(page);
  await nextStep(page);
  const e3 = await errorState(page);
  await page.locator('#f-budget').fill('300');
  const e4 = await errorState(page);
  await page.locator('#f-availEnd').fill('16:00');
  const e5 = await errorState(page);
  observations[`${tag}-errors`] = { e1, e2, e3, e4, e5 };
  const same = (e, n) => e.summary === n && e.inline === n && e.invalid === n;
  check(`${tag} 오류: 입력 중 새 오류 없음(1→1), 다시 제출 시 2개`, same(e1, 1) && same(e2, 1) && same(e3, 2), JSON.stringify({ e1, e2, e3 }));
  check(`${tag} 오류: 하나 고치면 요약·인라인·aria-invalid가 함께 2→1→0`, same(e4, 1) && e4.title.includes('1개') && same(e5, 0), JSON.stringify({ e4, e5 }));
  await nextStep(page);
  await submitBrief(page);
  await page.waitForURL('**/booths');

  // 부스 발견
  const names = await candNames(page);
  check(`${tag} 부스 발견: 예시 조건 후보`, names.join(',') === 'Sonatus,dSPACE', names.join(','));
  const sonatus = page.locator('.cand[data-activity="booth-sonatus"]');
  check(`${tag} 예시의 Sonatus 부스는 ‘담음’ 상태`, (await sonatus.getAttribute('data-state')) === 'picked');
  const interpLabel = await sonatus.locator('.cand-fit strong').innerText();
  const factTerms = await sonatus.locator('details.cand-more dt').allTextContents();
  const factLinks = await sonatus.locator('details.cand-more .cand-fact a.src-link').count();
  check(`${tag} 공식 사실과 추천 해석 구분 표시`, interpLabel === '방문 추천 이유' && factTerms[0] === '공식 전시 정보' && factTerms.includes('상대 유형(공식 자료)') && factTerms.includes('현장 질문(BLT 제안)') && factLinks > 0, `${interpLabel} / ${factTerms.join(', ')}`);
  const cardOrder = await sonatus.evaluate((c) => {
    const y = (sel) => c.querySelector(sel)?.getBoundingClientRect().top ?? 1e9;
    return { why: y('.cand-fit'), where: y('.cand-loc .loc'), pick: y('button[data-act="picked"]'), more: y('details.cand-more'), moreOpen: c.querySelector('details.cand-more').open, summary: c.querySelector('details.cand-more summary')?.textContent };
  });
  check(`${tag} 카드: 추천 이유 → 위치 → 부스 담기/제외, ‘추천 근거와 현장 질문’은 접힘`, cardOrder.why < cardOrder.where && cardOrder.where < cardOrder.pick && cardOrder.pick < cardOrder.more && !cardOrder.moreOpen && cardOrder.summary === '추천 근거와 현장 질문', JSON.stringify(cardOrder));
  const h1b = await page.locator('main h1').innerText();
  check(`${tag} 부스 제목: ‘검증된’ 대신 ‘부스 후보 N곳’, 검토 범위 표시`, h1b === '추천 기업 2곳' && (await page.locator('.criteria-line').innerText()).includes('전시사'), h1b);
  const cta1 = await routeCta(page).innerText();
  const cta1Cls = await routeCta(page).getAttribute('class');
  check(`${tag} 선택 위치에 부스와 필수 발표 표시, 패스 비교가 주 버튼`, cta1 === '패스별 방문안 비교' && cta1Cls.includes('btn-primary') &&
    (await page.locator('.loc-zones').innerText()).includes('5925') && (await page.locator('.loc-zones').innerText()).includes('W218'), `${cta1} / ${cta1Cls}`);
  await noOverflow(page, `${tag} 부스 발견`);
  await smallTargets(page, `${tag} 부스 발견`);
  await page.screenshot({ path: join(outDir, `${tag}-3-booths.png`), fullPage: true });

  // C: 제외 전 루트 기록
  await openLegacyReport(page);
  await page.waitForURL('**/routes');
  const obs = () =>
    page.evaluate(() => ({
      headline: document.querySelector('main h1')?.textContent,
      stops: [...document.querySelectorAll('.timeline .stop')].map((li) => `${li.querySelector('.stop-time .num')?.textContent} ${li.querySelector('.stop-title')?.childNodes[0]?.textContent}`),
      pins: [...document.querySelectorAll('.route-map .pin-label')].map((t) => t.textContent),
      cost: document.querySelector('table.compare tr.cost-row td')?.textContent,
      pass: document.querySelector('.terms')?.textContent,
      condition: document.querySelector('.verdict-sub')?.textContent,
    }));
  const beforeObs = await obs();
  // 제외
  await page.getByRole('link', { name: '부스 다시 고르기' }).click();
  await page.waitForURL('**/booths');
  const pickBtn = page.locator('.cand[data-activity="booth-sonatus"] button[data-act="picked"]');
  const exBtn = page.locator('.cand[data-activity="booth-sonatus"] button[data-act="excluded"]');
  const btnBox = async () => ({ pick: await pickBtn.evaluate((b) => [b.textContent, b.getBoundingClientRect().width, b.getBoundingClientRect().x]), ex: await exBtn.evaluate((b) => [b.textContent, b.getBoundingClientRect().width, b.getBoundingClientRect().x]) });
  const boxBefore = await btnBox();
  await exBtn.click();
  const boxAfter = await btnBox();
  check(`${tag} 제외 후 카드 상태·포커스 유지`, (await sonatus.getAttribute('data-state')) === 'excluded' && (await page.evaluate(() => document.activeElement?.getAttribute('data-act'))) === 'excluded');
  check(
    `${tag} 담기·제외 버튼: 상태가 바뀌어도 문구·폭·위치 같음, aria-pressed와 상태어로 표시`,
    JSON.stringify(boxBefore) === JSON.stringify(boxAfter) && (await exBtn.getAttribute('aria-pressed')) === 'true' && (await pickBtn.getAttribute('aria-pressed')) === 'false' && (await sonatus.locator('.cand-state .word').innerText()) === '제외',
    JSON.stringify(boxAfter),
  );
  const cta2 = await routeCta(page).innerText();
  const cta2Cls = await routeCta(page).getAttribute('class');
  check(`${tag} 제외한 부스가 후보 지도에서 사라지고 패스 비교로 진행`, cta2 === '패스별 방문안 비교' && cta2Cls.includes('btn-primary') && (await page.locator('.cand[data-activity="booth-dspace"] button[data-act="picked"]').getAttribute('class')).includes('btn-primary') && !(await page.locator('.loc-zones').innerText()).includes('5925'), `${cta2} / ${cta2Cls}`);
  await openLegacyReport(page);
  await page.waitForURL('**/routes');
  const afterObs = await obs();
  observations[`${tag}-C`] = { before: beforeObs, after: afterObs };
  check(
    `${tag} C 제외 전: Sonatus 부스 + W218`,
    beforeObs.stops.some((x) => x.includes('Sonatus 부스')) && beforeObs.stops.some((x) => x.includes('SDV at Scale')) && beforeObs.pins.includes('#5925'),
    JSON.stringify(beforeObs.stops),
  );
  check(
    `${tag} C 제외 후: 부스 빠지고 W218·패스 요건 유지`,
    !afterObs.stops.some((x) => x.includes('Sonatus 부스')) && !afterObs.pins.includes('#5925') && afterObs.stops.some((x) => x.startsWith('11:00') && x.includes('SDV at Scale')) && /Standard \+ Connect2Car: Connected Vehicle Intelligence 또는 Premium 패스 필요/.test(afterObs.pass || '') && /Premium/.test(afterObs.cost || ''),
    JSON.stringify(afterObs),
  );
  const budgetCells = await page.locator('table.compare .budget').allInnerTexts();
  const costCell = await page.locator('table.compare tr.cost-row td').first().innerText();
  const termsText = await page.locator('.terms').innerText();
  check(`${tag} 예산 $300: 미확인 추가금이면 예산 충족 ‘확인 불가’로 단정하지 않음`, budgetCells[0] === '확인 불가' && costCell.includes('미확인') && !/충족/.test(budgetCells[0]), `${budgetCells.join(' | ')} / ${costCell.replace(/\n/g, ' ')}`);
  check(`${tag} 비용·입장 조건: 어떤 추가금에서 예산 안인지, 언제 Premium이 싼지`, termsText.includes('$151 이하면 입장 예산 $300 안') && termsText.includes('Premium($1,450) 쪽이 같거나 저렴') && termsText.includes('좌석은 선착순'), termsText.replace(/\n/g, ' / '));
  const memoAfter = await copyMemo(page);
  check(`${tag} C 제외 후 메모에 부스 없음`, memoAfter.includes('SDV at Scale') && !memoAfter.includes('#5925'), memoAfter.split('\n').slice(0, 3).join(' / '));
  const pAfter = await printState(page);
  check(`${tag} C 제외 후 인쇄물에 부스 없음`, pAfter.detail && !pAfter.visibleText.includes('#5925') && pAfter.visibleText.includes('W218'));
  await restoreScreen(page, width, height);

  // 다시 담기(두 번 눌러도 한 번)
  await page.getByRole('link', { name: '부스 다시 고르기' }).click();
  await page.waitForURL('**/booths');
  await pickBtn.click();
  await pickBtn.click();
  check(`${tag} 담기 두 번: 상태 ‘담음’ 유지`, (await sonatus.getAttribute('data-state')) === 'picked' && (await pickBtn.getAttribute('aria-pressed')) === 'true');
  await openLegacyReport(page);
  await page.waitForURL('**/routes');
  const againStops = await page.locator('.timeline .stop .stop-title').allInnerTexts();
  const againPins = await page.locator('.route-map .pin-label').allTextContents();
  check(
    `${tag} C 다시 담기: 한 번만 반영`,
    againStops.filter((t) => t.includes('Sonatus 부스')).length === 1 && againPins.filter((t) => t === '#5925').length === 1,
    `${againStops.length} stops`,
  );
  const rows = await page.locator('table.compare thead th[data-option]').count();
  check(`${tag} 비교안 2~3개(열)`, rows >= 2 && rows <= 3, String(rows));
  const optNames = await page.locator('table.compare thead .opt-title').allTextContents();
  check(`${tag} 비교안 이름: 발표 유지·비용 절감, ‘목적 우선’·‘부분 충족 대안’ 없음`, optNames[0] === '발표 유지' && optNames.includes('비용 절감') && !(await page.locator('main').innerText()).match(/목적 우선|부분 충족|실질적으로/), optNames.join(' | '));
  const dropCell = await page.locator('table.compare tr.must-row .must-drop').allTextContents();
  check(`${tag} 비교표: 빠지는 필수 일정은 ‘포기’로 표시`, dropCell.some((t) => t.includes('포기')), dropCell.join(','));
  const heads = await page.locator('table.compare tbody th').allTextContents();
  check(`${tag} 비교 행: 필수 일정·부스·발표·1인 입장비·예산 충족·건물 이동`, ['필수 일정', 'Sonatus 부스 #5925', 'W218 발표', '1인 입장비', '예산 충족', '건물 이동'].every((x) => heads.includes(x)), heads.join(' | '));
  await noOverflow(page, `${tag} 루트 비교`);
  await smallTargets(page, `${tag} 루트 비교`);

  // 첫 화면: 결론 이유·비용 불확실성·다른 안과의 차이(비교 입구)
  const first = {
    fact: await inFirstScreen(page, 'main h1'),
    sub: await inFirstScreen(page, '.verdict-sub'),
    names: await inFirstScreen(page, 'table.compare thead'),
    unknown: await inFirstScreen(page, 'table.compare .amt-s.is-unknown'),
    budget: await inFirstScreen(page, 'table.compare .budget'),
    budgetBottom: await page.evaluate(() => Math.round(document.querySelector('table.compare .budget')?.getBoundingClientRect().bottom ?? -1)),
    noReasonDup: (await page.locator('.verdict-reason, .keyfigs, .alts, .risks').count()) === 0,
  };
  check(`${tag} 결과 첫 화면: 사실 한 문장·조건·안 이름·미확인 비용·예산 충족을 나란히`, first.fact && first.sub && first.names && first.unknown && first.budget && first.noReasonDup, JSON.stringify(first));
  check(tag+' 미확인 가격을 음수 초과액으로 표시하지 않음', !/\$-\d/.test(await page.locator('main').textContent()));
  const costEdge = await page.evaluate(() => Math.max(...[...document.querySelectorAll('.cost-table')].map((t) => t.getBoundingClientRect().right)) - document.documentElement.clientWidth);
  check(`${tag} 비용표 오른쪽 끝이 화면 안`, costEdge <= 0, `${costEdge.toFixed(1)}px`);
  const invites = ((await page.locator('main').innerText()).match(/초청 전용 행사라 확정 일정에서 제외/g) || []).length;
  check(`${tag} 초청 전용 설명 중복 없음`, invites <= 1, String(invites));

  // 화면 안 바로 가기: 주소를 바꾸지 않고 초점과 위치만 옮긴다(부드러운 스크롤 강제 없음)
  const url0 = page.url();
  await page.getByRole('button', { name: '시간표·지도' }).click();
  const j2 = await activeId(page);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.getByRole('button', { name: '비용 구성' }).first().click();
  const j3 = await activeId(page);
  const smooth = await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior);
  check(`${tag} 바로 가기: 시간표·비용으로 초점 이동, 주소 그대로, 부드러운 스크롤 없음`, j2 === 'tl-h' && j3 === 'cost-h' && page.url() === url0 && smooth !== 'smooth', `${j2} ${j3} ${smooth}`);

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

  // 다른 안 보기: 첫 문장은 그대로, 상세·지도·비용·메모·인쇄는 보는 안으로
  const recState = await page.evaluate(() => ({ h1: document.querySelector('main h1').textContent, option: document.querySelector('.detail').dataset.option, cost: document.querySelector('.cost-table').textContent }));
  const recMemo = await copyMemo(page);
  const col2 = page.locator('table.compare thead th[data-option]').nth(1);
  const row2Id = await col2.getAttribute('data-option');
  const row2Title = await col2.locator('.opt-title').innerText();
  await page.locator(`table.compare button.view-btn[data-option="${row2Id}"]`).click();
  check(`${tag} ‘일정 보기’ → 상세 포커스`, (await activeId(page)) === 'detail-h');
  const altState = await page.evaluate((id) => ({
    h1: document.querySelector('main h1').textContent,
    option: document.querySelector('.detail').dataset.option,
    title: document.querySelector('#detail-h').textContent,
    pins: document.querySelectorAll('.route-map .pin').length,
    stops: document.querySelectorAll('.timeline .stop').length,
    cost: document.querySelector('.cost-table').textContent,
    viewing: [...document.querySelectorAll('table.compare thead th[data-option]')].map((th) => th.querySelector('.viewing.on') !== null),
    pressed: [...document.querySelectorAll('table.compare .view-btn')].map((b) => b.getAttribute('aria-pressed')),
    colCells: [...document.querySelectorAll(`table.compare td[data-option="${id}"]`)].every((td) => td.classList.contains('is-viewing')),
  }), row2Id);
  const altMemo = await copyMemo(page);
  check(
    `${tag} 다른 안 보기: 첫 문장 그대로, 상세 제목이 그 안`,
    altState.h1 === recState.h1 && altState.option === row2Id && altState.title === `${row2Title} · 상세 일정 및 비용`,
    altState.title,
  );
  check(
    `${tag} 다른 안 보기: 지도·시간표·비용·메모·비교표 ‘보는 중’ 열이 그 안으로 바뀜`,
    altState.pins === altState.stops && altState.cost !== recState.cost && altMemo !== recMemo && altState.viewing[1] && !altState.viewing[0] && altState.pressed[1] === 'true' && altState.pressed[0] === 'false' && altState.colCells,
    JSON.stringify({ pins: altState.pins, stops: altState.stops, viewing: altState.viewing }),
  );
  const pAlt = await printState(page);
  check(`${tag} 다른 안 인쇄: 그 안의 상세만, 비교표·조건 상자는 싣지 않음`, pAlt.details === 1 && pAlt.detailOption === row2Id && !pAlt.compare && !pAlt.terms, JSON.stringify({ option: pAlt.detailOption, terms: pAlt.terms }));
  const printHeading = await page.locator('#print-verdict').innerText();
  check(`${tag} 다른 안 인쇄 제목은 선택한 안과 일치`, printHeading === `선택한 일정 · ${row2Title}` && !(await page.locator('h1.verdict').isVisible()), printHeading);
  await restoreScreen(page, width, height);
  await page.getByRole('button', { name: '비교로 돌아가기' }).click();
  const backFocus = await page.evaluate(() => ({ cls: document.activeElement?.className || '', option: document.activeElement?.getAttribute('data-option') }));
  check(`${tag} ‘비교로 돌아가기’ → 보던 안의 비교표 버튼`, backFocus.cls.includes('view-btn') && backFocus.option === row2Id, JSON.stringify(backFocus));
  await page.locator(`table.compare button.view-btn[data-option="${recState.option}"]`).click();
  check(`${tag} 첫 안 ‘일정 보기’ → 처음 안 상세로 복귀`, (await page.locator('.detail').getAttribute('data-option')) === recState.option && (await activeId(page)) === 'detail-h');

  const memo = await copyMemo(page);
  check(`${tag} 메모 복사(평문)`, memo.includes('미팅 준비 메모') && memo.includes('공식 경로') && !/@|요청 완료|예약 완료/.test(memo));
  check(`${tag} 복사 안내: 요청·미팅이 잡힌 것이 아님`, (await page.locator('.copy-status').innerText()).includes('미팅 준비 메모를 복사했습니다'));
  writeFileSync(join(outDir, `${tag}-memo.txt`), memo);

  const ps = await printState(page);
  const allowed = new Set([...ps.stopLinks, 'https://www.ces.tech/attend/conference-program/', 'https://www.ces.tech/attendee-guides/registration-information/', 'https://www.ces.tech/explore-ces/maps-and-locations/']);
  check(
    `${tag} 인쇄: 선택 루트만(비교표·다른 선택지·제외 목록·전체 출처 숨김)`,
    !ps.compare && !ps.terms && !ps.extras && !ps.exclusions && !ps.basis && !ps.conditions && ps.detail && ps.timeline && ps.map && ps.cost && ps.unverified && ps.routeSources,
    JSON.stringify({ ...ps, visibleText: undefined, srcLinks: ps.srcLinks.length, stopLinks: ps.stopLinks.length }),
  );
  const strayLinks = ps.srcLinks.filter((u) => !allowed.has(u));
  check(`${tag} 인쇄: 출처는 이 루트 것만·확인일 표기`, strayLinks.length === 0 && ps.routeSourcesText.includes('확인일 2026-11-26'), strayLinks.length ? `이 루트 밖: ${strayLinks.join(' ')}` : `${ps.srcLinks.length}건`);
  check(`${tag} 인쇄: 출처 URL 출력·잘림 없음`, ps.after.includes('https://') && ps.wide === 0);
  check(`${tag} 인쇄: 발행 주체 1회, 바닥글 없음, 비용표 머리글 반복`, ps.wordmarks === 1 && !ps.footer && ps.theadDisplay === 'table-header-group', `${ps.wordmarks} / ${ps.theadDisplay}`);
  const pdf = await page.pdf({ path: join(outDir, `${tag}-print.pdf`), format: 'A4', printBackground: true });
  const pages = pdfPages(pdf);
  observations[`${tag}-print-pages`] = pages;
  check(`${tag} 인쇄: A4 쪽수 1~5`, pages >= 1 && pages <= 5, `${pages}쪽`);
  await restoreScreen(page, width, height);

  await page.reload();
  check(`${tag} 새로고침 후 결과 유지`, (await page.locator('main h1').innerText()).includes('W218'));
  // 뒤로·앞으로
  await page.goBack();
  const backH1 = await page.locator('main h1').innerText();
  await page.goForward();
  const fwdH1 = await page.locator('main h1').innerText();
  check(`${tag} 뒤로 가기 → 부스 화면, 앞으로 → 같은 결과`, page.url().endsWith('/routes') && backH1.includes('추천 기업') && fwdH1.includes('W218'), `${backH1} / ${fwdH1}`);
  // 본문 바로가기(#main)는 화면을 다시 그리지 않는다
  await page.reload();
  await page.evaluate(() => (document.querySelector('main h1').dataset.mark = 'same'));
  await page.keyboard.press('Tab');
  const skipFocused = await page.evaluate(() => document.activeElement?.classList.contains('skip-link'));
  await page.keyboard.press('Enter');
  await page.waitForTimeout(100);
  check(`${tag} 본문 바로가기(#)로 화면 다시 그리지 않음`, skipFocused && page.url().endsWith('#main') && (await page.evaluate(() => document.querySelector('main h1')?.dataset.mark)) === 'same');

  await page.goto(base + '/no-such-page');
  check(`${tag} 없는 경로 안내`, (await page.locator('main h1').innerText()).includes('찾는 화면이 없습니다'));
  check(`${tag} 콘솔 오류 없음`, log.errors.length === 0, log.errors.join(' | '));
  await ctx.close();
  return exampleHeadline;
}

/* ---------- 브리프 1~3단계: 선택 표시·초점·오류·가장 짧은 길 ---------- */
async function briefSteps(width, height, tag) {
  const { ctx, page, log } = await newPage(width, height);
  await page.goto(base + '/brief');
  await startPurpose(page);
  const s1 = await page.evaluate(() => ({
    radios: document.querySelectorAll('.step-host input[type=radio]').length,
    checks: document.querySelectorAll('.step-host input[type=checkbox]').length,
    optionalOpen: document.querySelector('#optional-1')?.open,
    order: [...document.querySelectorAll('.stepper .step')].map((s) => s.textContent.replace(/\s+/g, ' ').trim()),
  }));
  check(`${tag} 단계 순서: 방문 조건 → 목적 → 추천 방문안 → 패스 비교 → 최종 방문안`, s1.order.join('/') === '방문 조건/방문 목적/추천 방문안/패스 비교/최종 방문안', s1.order.join(' / '));
  check(`${tag} 방문 목적: 선택 사항 묶음은 접힘`, s1.optionalOpen === false);
  const top = await page.evaluate(() => ({
    h1: document.querySelector('main h1')?.textContent,
    q: document.querySelector('.step-q')?.textContent,
    pageTitle: document.querySelectorAll('.page-title').length,
    why: [...document.querySelectorAll('#f-productCategory .why, #f-counterpart .why, #f-nextStep .why')].length,
    nextLegend: document.querySelector('#f-nextStep legend')?.textContent,
    firstChoiceTop: Math.round(document.querySelector('.choice-opt').getBoundingClientRect().top),
    vh: innerHeight,
    save: document.querySelector('.save-note')?.textContent,
  }));
  check(`${tag} 방문 목적 상단: ‘회사 브리프’ 제목·도입문 없이 단계 제목(h1)과 질문`, top.h1 === '2단계 · 방문 목적' && top.q === '어떤 기업을 만나 무엇을 논의하고 싶으십니까?' && top.pageTitle === 0 && top.why === 0 && top.nextLegend === '방문 목표' && top.save === '이 탭에 임시 저장됩니다.', JSON.stringify(top));
  observations[`${tag}-first-choice-top`] = top.firstChoiceTop;

  // 라벨: 고르기 전후 굵기·폭·높이·이웃 위치가 같다
  const lab = () =>
    page.evaluate(() => {
      const l = document.querySelector('input[name="r-productCategory"][value="vehicle-sensor"]').closest('label');
      const n = l.nextElementSibling;
      const r = l.getBoundingClientRect();
      return { fw: getComputedStyle(l).fontWeight, w: +r.width.toFixed(2), h: +r.height.toFixed(2), x: +r.x.toFixed(2), nextX: n ? +n.getBoundingClientRect().x.toFixed(2) : null, ls: getComputedStyle(l).letterSpacing };
    });
  const before = await lab();
  await radio(page, 'productCategory', 'vehicle-sensor');
  const after = await lab();
  observations[`${tag}-label`] = { before, after };
  check(`${tag} 선택해도 라벨 굵기·폭·높이·이웃 위치 불변`, JSON.stringify(before) === JSON.stringify(after), JSON.stringify(after));
  // 체크박스도 같은 규칙
  const chk = () => page.locator('#f-interests label').first().evaluate((l) => [getComputedStyle(l).fontWeight, l.getBoundingClientRect().width, l.nextElementSibling.getBoundingClientRect().x].join(','));
  const c0 = await chk();
  await page.locator('#f-interests input').first().check({ force: true });
  const c1 = await chk();
  await page.locator('#f-interests input').first().uncheck({ force: true });
  check(`${tag} 복수 선택(체크박스)도 라벨 불변`, c0 === c1, c1);

  // 키보드 초점: 선택된 항목에도 3px 외곽선이 보인다
  await page.locator('input[name="r-productCategory"][value="vehicle-software"]').focus();
  await page.keyboard.press('ArrowUp');
  const focusRing = await page.evaluate(() => {
    const i = document.activeElement;
    const l = i?.closest('label');
    const s = l ? getComputedStyle(l) : null;
    const other = document.querySelector('input[name="r-productCategory"]:not(:checked)')?.closest('label');
    const o = other ? getComputedStyle(other) : null;
    return { checked: i?.checked, value: i?.value, outline: s ? `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}` : '', border: s?.borderColor, bg: s?.backgroundColor, otherBorder: o?.borderColor, otherOutline: o?.outlineStyle };
  });
  check(`${tag} 키보드 초점: 선택된 라벨에 잉크 외곽선(초점)과 주황 테두리(선택)가 따로 보임`, focusRing.checked && focusRing.outline === 'solid 2px rgb(23, 23, 23)' && focusRing.border === 'rgb(217, 72, 15)' && focusRing.otherBorder !== focusRing.border && focusRing.otherOutline === 'none', JSON.stringify(focusRing));
  await page.mouse.click(5, 5);
  const afterClick = await page.evaluate(() => getComputedStyle(document.querySelector('input[name="r-productCategory"]:checked').closest('label')).outlineStyle);
  await page.locator('input[name="r-productCategory"]:not(:checked)').first().click();
  const mouseSel = await page.evaluate(() => { const l = document.querySelector('input[name="r-productCategory"]:checked').closest('label'); const c = getComputedStyle(l); return { outline: c.outlineStyle, border: c.borderColor }; });
  check(`${tag} 마우스로 고르면 선택(주황)만, 초점 외곽선 없음`, afterClick === 'none' && mouseSel.outline === 'none' && mouseSel.border === 'rgb(217, 72, 15)', JSON.stringify(mouseSel));

  // 오류 5개 → 하나 고치면 4개(요약·인라인·aria-invalid 일치)
  await page.goto(base + '/brief');
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await startPurpose(page);
  await submitBrief(page);
  const e0 = await errorState(page);
  await radio(page, 'counterpart', 'validation-partner');
  const e1 = await errorState(page);
  const firstLink = page.locator('.error-summary a').first();
  const href = await firstLink.getAttribute('href');
  await firstLink.click();
  const linkFocus = await page.evaluate(() => document.activeElement?.closest('fieldset')?.id || document.activeElement?.id);
  observations[`${tag}-step1-errors`] = { e0, e1 };
  check(`${tag} 방문 목적 오류 5개 → 하나 고치면 4개(요약·인라인·aria-invalid 일치)`, e0.summary === 5 && e0.inline === 5 && e0.invalid === 5 && e1.summary === 4 && e1.inline === 4 && e1.invalid === 4 && e1.title.includes('4개'), JSON.stringify({ e0, e1 }));
  check(`${tag} 오류 요약 링크 → 그 질문으로 초점`, `#${linkFocus}` === href, `${href} → ${linkFocus}`);

  // 가장 짧은 길: 3단계에서 아무것도 펼치지 않고 바로 계속
  await radio(page, 'productCategory', 'vehicle-sensor');
  await radio(page, 'nextStep', 'demo');
  await radio(page, 'role', 'bizdev');
  await radio(page, 'outcome', 'partner');
  await submitBrief(page);
  await openActivities(page);
  // The sessions picker opens directly from the activity search link. Collapsing it restores the overview.
  await page.getByRole('button',{name:'발표 목록에서 추가'}).click();
  const s3 = await page.evaluate(() => {
    const btn = [...document.querySelectorAll('.step-host button[type=submit]')][0];
    window.scrollTo({ top: 0, behavior: 'instant' });
    return {
      panelsOpen: [...document.querySelectorAll('.step-host .panel')].filter((p) => !p.hidden).length,
      toggles: [...document.querySelectorAll('.panel-toggle')].map((b) => b.getAttribute('aria-expanded')),
      visibleRadios: [...document.querySelectorAll('.step-host input[type=radio]')].filter((r) => r.getClientRects().length).length,
      label: btn?.textContent,
      inView: btn ? btn.getBoundingClientRect().bottom <= window.innerHeight : false,
    };
  });
  check(`${tag} 3단계: 펼쳐진 묶음 없음, 보이는 라디오 0개`, s3.panelsOpen === 0 && s3.visibleRadios === 0 && s3.toggles.every((t) => t === 'false'), JSON.stringify(s3));
  check(`${tag} 활동 추가: ‘기업·활동 선택으로 돌아가기’ 버튼이 첫 화면 안, 고른 것 없으면 ‘선택 사항입니다.’`, s3.label === '기업·활동 선택으로 돌아가기' && s3.inView && (await page.locator('#chosen').innerText()).includes('선택 사항입니다.'), JSON.stringify(s3));
  await openPanel(page, '발표 목록에서 추가');
  check(`${tag} 발표 목록 펼침 → 목록 제목으로 초점`, (await activeId(page)) === 'sessions-panel-h');
  await page.locator('input[name="p-session-session-sdv-scale"][value="must"]').check({ force: true });
  check(`${tag} 발표를 고르면 고른 목록에 바로 표시`, (await page.locator('#chosen').innerText()).includes('W218') && (await page.locator('.step-host button[type=submit]').innerText()) === '기업·활동 선택으로 돌아가기');
  await page.reload();
  check(`${tag} 새로고침 후 3단계·고른 값 유지`, (await stepOf(page)) === 3 && (await page.locator('#chosen').innerText()).includes('W218'));
  await noOverflow(page, `${tag} 3단계`);
  check(`${tag} 브리프 콘솔 오류 없음`, log.errors.length === 0, log.errors.join(' | '));
  await ctx.close();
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
  const aWhy = await page.locator('.cand .why-line').allTextContents();
  const aAsk = await page.locator('.cand .ask-line').allTextContents();
  const aText = await page.locator('main').innerText();
  observations[`${tag}-A`] = { h1: await page.locator('main h1').innerText(), candidates: aNames, why: aWhy, ask: aAsk };
  check(`${tag} A: 후보 dSPACE 한 곳`, aNames.join(',') === 'dSPACE', aNames.join(','));
  check(`${tag} A: 추천 이유·현장 질문 각각 표시`, aWhy.length === 1 && aAsk.length === 1 && aAsk[0].includes('귀사의 검증 환경에서 시험하려면'));
  check(`${tag} A: 협업·미팅 확정 표현 없음`, !/확정됐|확정되었|미팅이 잡|협업이 확정|협업 확정/.test(aText));
  check(`${tag} A: 가상 제품명은 글자로 표시`, aText.includes(FAKE));
  const loc = ((await page.locator('.cand').first().innerText()).match(/#4401/g) || []).length;
  check(`${tag} A: 카드 안 부스 위치 한 번만`, loc === 1, String(loc));
  const aCta = await page.locator('.route-cta a').first().evaluate((a) => ({ text: a.textContent, cls: a.className, afterList: !!(document.querySelector('.cand-list').compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING) }));
  check(`${tag} A: 패스 비교는 후보 목록 다음 한 곳`, (await page.locator('.route-cta').count()) === 1 && aCta.afterList && aCta.text === '패스별 방문안 비교' && aCta.cls.includes('btn-primary'), JSON.stringify(aCta));
  await noOverflow(page, `${tag} A 부스 발견`);
  await page.screenshot({ path: join(outDir, `${tag}-A-booths.png`), fullPage: true });

  await editPurpose(page, { counterpart: 'distributor', nextStep: 'sample-supply' });
  const bNames = await candNames(page);
  const bH1 = await page.locator('main h1').innerText();
  const bLine = await page.locator('.shortfall-line').innerText().catch(() => '');
  const bText = await page.locator('main').innerText();
  observations[`${tag}-B`] = { h1: bH1, candidates: bNames, shortfall: bLine };
  check(`${tag} B: 우선 추천 없이 유통 지원 역할을 조건부로 표시`, bNames.length === 0 && bH1 === '거래 조건 확인이 필요합니다' && bText.includes('Exertis') && bLine.length > 0, bLine);
  check(`${tag} B: A의 기술 후보를 다시 보이지 않음`, !bText.includes('dSPACE') && !bText.includes('HIL/SIL'));

  await editPurpose(page, { interest: 'dSPACE' });
  const b2Names = await candNames(page);
  const b2H1 = await page.locator('main h1').innerText();
  const b2Interest = await page.locator('.interest-checks').innerText().catch(() => '');
  observations[`${tag}-B-named`] = { h1: b2H1, candidates: b2Names, interestNote: b2Interest };
  check(`${tag} B: 관심 기업에 dSPACE를 넣어도 판정 동일`, b2Names.length === 0 && b2H1 === '거래 조건 확인이 필요합니다' && (await page.locator('.shortfall-line').innerText()) === bLine, b2Interest.replace(/\n/g, ' '));
  const bCta = await routeCta(page).allInnerTexts();
  const bCtaCls = await routeCta(page).getAttribute('class');
  check(`${tag} B: 후보 0곳에서도 패스 비교로 진행`, bCta.length === 1 && bCta[0] === '패스별 방문안 비교' && bCtaCls.includes('btn-primary'), `${bCta.join(' | ')} / ${bCtaCls}`);
  await page.screenshot({ path: join(outDir, `${tag}-B-booths.png`), fullPage: true });

  // 세션 중심 루트로 계속 + 인쇄 미리보기
  await openLegacyReport(page);
  await page.waitForURL('**/routes');
  const bStops = await page.locator('.timeline .stop .stop-title').allInnerTexts();
  const bHead = await page.locator('main h1').innerText();
  const bMust = await page.locator('.timeline .stop .role').allInnerTexts();
  observations[`${tag}-B-route`] = { headline: bHead, stops: bStops, condition: await page.locator('.verdict-sub').innerText() };
  check(`${tag} B: 후보 없어도 필수 세션으로 루트 계산 계속`, bStops.some((t) => t.includes('SDV at Scale')) && !bStops.some((t) => t.includes('부스')), bHead);
  check(`${tag} B: 버튼이 말한 대로 부스 없이 발표만, 필수 발표 1개`, bMust.filter((r) => r === '필수').length === 1, bMust.join(','));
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

  // 입력 지우기(결과 화면): 확인 → 취소하면 그대로, 확인하면 지움
  await page.getByRole('button', { name: '입력 지우기' }).click();
  const confirmShown = await page.locator('#clear-confirm').isVisible();
  await page.getByRole('button', { name: '취소' }).click();
  const cancelled = { hidden: await page.locator('#clear-confirm').isHidden(), focus: await page.evaluate(() => document.activeElement?.textContent), stops: await page.locator('.timeline .stop').count() };
  check(`${tag} 결과 ‘입력 지우기’: 확인 단계, 취소하면 그대로·초점 복귀`, confirmShown && cancelled.hidden && cancelled.focus === '입력 지우기' && cancelled.stops > 0, JSON.stringify(cancelled));
  await page.getByRole('button', { name: '입력 지우기' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '지우기', exact: true }).click();
  const after = [];
  const snap = async (label) => {
    const text = await page.locator('main').innerText();
    const ss = await page.evaluate(() => Object.keys(sessionStorage).map((k) => sessionStorage.getItem(k) || '').join(' '));
    after.push({ label, url: page.url(), h1: await page.locator('main h1').innerText(), nameInDom: text.includes('ZQX'), nameInSession: ss.includes('ZQX'), candidates: (await candNames(page)).length, stops: await page.locator('.timeline .stop').count() });
  };
  await snap('지우기 직후');
  const flash = await page.locator('main [role=status]').first().innerText().catch(() => '');
  await page.reload();
  await snap('새로고침');
  await page.goBack();
  await snap('뒤로 가기');
  await page.goto(base + '/routes');
  await snap('/routes 직접');
  await page.goto(base + '/booths');
  await snap('/booths 직접');
  await page.goto(base + '/brief');
  await startPurpose(page);
  await openOptional(page);
  const productField = await page.locator('#f-productName').inputValue();
  after.push({ label: '/brief 제품명 칸', value: productField });
  observations[`${tag}-cleared`] = after;
  check(
    `${tag} 입력 지우기 후 복원 없음`,
    after.filter((x) => 'h1' in x).every((x) => !x.nameInDom && !x.nameInSession && x.candidates === 0 && x.stops === 0 && x.h1.length > 0) && productField === '',
    JSON.stringify(after.map((x) => x.h1 ?? x.value)),
  );
  check(`${tag} 지운 직후 안내 표시`, flash.includes('입력을 지웠습니다'), flash);
  check(`${tag} A·B 콘솔 오류 없음`, log.errors.length === 0, log.errors.join(' | '));
  await ctx.close();
}

/* ---------- 예시 = 직접 입력 ---------- */
async function exampleEqualsManual(width, height, tag) {
  const ex = await newPage(width, height);
  await ex.page.goto(base + '/');
  await openLegacyExample(ex.page);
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
  await openLegacyReport(m.page);
  await m.page.waitForURL('**/routes');
  const mH = await m.page.locator('main h1').innerText();
  const mT = await m.page.locator('table.compare').innerText();
  const mStops = await m.page.locator('.timeline .stop').allInnerTexts();
  check(`${tag} 예시와 직접 입력(같은 조건) 결과 동일`, exH === mH && exT === mT && exStops.join('|') === mStops.join('|'), mH);
  await m.ctx.close();
}

/* ---------- 예시 ↔ 내 입력 보존, 브리프 화면 입력 지우기 ---------- */
async function exampleOwn(width, height, tag) {
  const { ctx, page, log } = await newPage(width, height);
  await page.goto(base + '/brief');
  await startPurpose(page);
  await radio(page, 'productCategory', 'vehicle-sensor');
  await radio(page, 'counterpart', 'distributor');
  await page.goto(base + '/');
  await openLegacyExample(page);
  await page.waitForURL('**/routes');
  // 예시를 고친다: 입장 예산 $300 → $500
  await page.getByRole('button', { name: '조건 확인·수정' }).click();
  await page.getByRole('link', { name: '수정 입장 예산' }).click();
  await page.waitForURL('**/brief');
  const budgetFocus = await activeId(page);
  await page.locator('#f-budget').fill('500');
  check(`${tag} 결과 ‘수정 입장 예산’ → 방문 조건의 예산 칸에 초점`, budgetFocus === 'f-budget' && (await stepOf(page)) === 2, budgetFocus);
  await page.getByRole('button', { name: '내 회사 입력으로 전환' }).click();
  const own = {
    product: await page.locator('input[name="r-productCategory"][value="vehicle-sensor"]').isChecked(),
    counterpart: await page.locator('input[name="r-counterpart"][value="distributor"]').isChecked(),
  };
  await page.goto(base + '/');
  await openLegacyExample(page);
  await page.waitForURL('**/routes');
  const exBudget = await page.locator('.verdict-sub').innerText();
  check(`${tag} 예시 ↔ 내 입력: 양쪽 값 보존`, own.product && own.counterpart && exBudget.includes('$500'), `${JSON.stringify(own)} / ${exBudget.slice(0, 60)}`);
  await page.goto(base + '/brief');
  const reset = page.getByRole('button', { name: '예시 초기화' });
  await reset.click();
  check(tag+' 확인창 기본 초점은 취소', await page.evaluate(()=>document.activeElement?.textContent==='취소'));
  await page.keyboard.press('Escape');
  const keep = await page.locator('#f-budget').inputValue();
  await reset.click();
  await page.getByRole('dialog').getByRole('button', { name:'초기화', exact:true }).click();
  const flash = await page.locator('main [role=status]').first().innerText();
  check(tag+' 취소하면 $500 유지, 예시 초기화 시 $300 복원', keep==='500' && flash.includes('초기화') &&
    (await stepOf(page))===2 && (await page.locator('#f-budget').inputValue())==='300');
  await page.getByRole('button', { name: '내 회사 입력으로 전환' }).click();
  await page.reload();
  check(tag+' 예시를 초기화해도 내 응답 보존',
    await page.locator('input[name="r-productCategory"][value="vehicle-sensor"]').isChecked() &&
    await page.locator('input[name="r-counterpart"][value="distributor"]').isChecked());
  check(`${tag} 예시·내 입력 콘솔 오류 없음`, log.errors.length === 0, log.errors.join(' | '));
  await ctx.close();
}

/* ---------- 복사 권한 거부: 직접 복사 칸으로 대체 ---------- */
async function clipboardDenied(tag) {
  const { ctx, page, log } = await newPage(1280, 900, { clipboard: 'deny' });
  await page.goto(base + '/');
  await openLegacyExample(page);
  await page.waitForURL('**/routes');
  await page.getByRole('button', { name: '미팅 준비 메모 복사' }).click();
  await page.locator('.copy-status').filter({ hasText: /막았습니다/ }).waitFor({ timeout: 5000 }).catch(() => {});
  const st = await page.evaluate(() => ({
    status: document.querySelector('.copy-status')?.textContent || '',
    fallback: !document.querySelector('.memo-fallback')?.hidden,
    focused: document.activeElement?.classList.contains('memo-text'),
    value: document.querySelector('.memo-text')?.value || '',
  }));
  check(`${tag} 복사 권한 거부: 안내 + 직접 복사 칸(초점·전체 선택)`, st.status.includes('자동 복사를 사용할 수 없습니다') && st.fallback && st.focused && st.value.includes('미팅 준비 메모'), st.status);
  check(`${tag} 복사 권한 거부 콘솔 오류 없음`, log.errors.length === 0, log.errors.join(' | '));
  await ctx.close();
}

/* ---------- 폭별 배치: 320·390·768·1280, 200% 확대(640), 고대비 ---------- */
async function layoutWidths(seed) {
  // 200% 확대 = 1280×900 창을 두 배로 키운 640×450 CSS 픽셀
  for (const [w, hgt, scale, label] of [
    [320, 568, 1, '320'],
    [390, 844, 1, '390'],
    [640, 450, 2, '1280@200%'],
    [768, 1024, 1, '768'],
    [1280, 900, 1, '1280'],
  ]) {
    const { ctx, page, log } = await newPage(w, hgt, { scale, storage: seed });
    for (const p of ['/', '/brief', '/booths', '/routes']) {
      await page.goto(base + p);
      await noOverflow(page, `폭 ${label} ${p}`);
    }
    const edge = await page.evaluate(() => {
      const t = [...document.querySelectorAll('.cost-table')];
      return { n: t.map((x) => x.className), over: Math.max(...t.map((x) => x.getBoundingClientRect().right)) - document.documentElement.clientWidth };
    });
    check(`폭 ${label}: 패스 선택지 2개 비용표 넘침 0`, edge.n.some((c) => c.includes('n2')) && edge.over <= 0, `${edge.n.join(',')} ${edge.over.toFixed(1)}px`);
    const first = { names: await inFirstScreen(page, 'table.compare thead'), unknown: await inFirstScreen(page, 'table.compare .amt-s.is-unknown'), budget: await inFirstScreen(page, 'table.compare .budget') };
    const budgetBottom = await page.evaluate(() => Math.round(document.querySelector('table.compare .budget')?.getBoundingClientRect().bottom ?? -1));
    const tableEdge = await page.evaluate(() => Math.round(document.querySelector('table.compare').getBoundingClientRect().right - document.documentElement.clientWidth));
    observations[`width-${label}-first-screen`] = { ...first, viewport: `${w}x${hgt}`, budgetBottom };
    check(`폭 ${label}: 비교표 오른쪽 끝이 화면 안(안을 나란히 둬도)`, tableEdge <= 0, `${tableEdge}px`);
    // 높이가 844px 이상인 화면만 판정한다. 320×568·200% 확대(640×450)는 측정값만 남긴다(한 화면에 다 들어가지 않음).
    if (hgt >= 844) check(`폭 ${label}: 결과 첫 화면에 안 이름·미확인 비용·예산 충족`, first.names && first.unknown && first.budget, JSON.stringify(first));
    if (w === 390) await page.screenshot({ path: join(outDir, `w390-routes-first.png`) });
    if (w === 1280) {
      await page.emulateMedia({ forcedColors: 'active' });
      await page.goto(base + '/booths');
      const fc = await page.locator('button[data-act][aria-pressed="true"]').first().evaluate((b) => getComputedStyle(b).outlineStyle).catch(() => 'none');
      check(`고대비(forced-colors): 담은 부스 버튼에 외곽선`, fc === 'solid', fc);
      await page.emulateMedia({ forcedColors: 'none' });
    }
    check(`폭 ${label} 콘솔 오류 없음`, log.errors.length === 0, log.errors.join(' | '));
    await ctx.close();
  }
}

/** 폭별 점검용 상태: W218 필수 + dSPACE 담기(가상 조건) */
async function seedW218() {
  const { ctx, page } = await newPage(1280, 900);
  await fillBrief(page, { product: 'vehicle-sensor', counterpart: 'validation-partner', nextStep: 'demo', start: '10:00', end: '17:00', targets: [['session', 'session-sdv-scale', 'must']] });
  await page.locator('.cand[data-activity="booth-dspace"] button[data-act="picked"]').click();
  const data = await page.evaluate(() => Object.fromEntries(Object.keys(sessionStorage).map((k) => [k, sessionStorage.getItem(k)])));
  await ctx.close();
  return data;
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
  check(`${tag} 꺾쇠 포함 관심 기업명은 표본 밖으로 처리`, ic.includes('<b>dSPACE</b>') && ic.includes('검토한 자료에 없음'));
  await page.locator('.cand[data-activity="booth-dspace"] button[data-act="picked"]').click();
  await openLegacyReport(page);
  await page.waitForURL('**/routes');
  const memo = await copyMemo(page);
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
  // 공식 전시 정보는 카드의 접힌 ‘추천 근거’ 안에 있으므로 보이는 글자가 아니라 DOM 글자로 본다
  const text = await page.locator('main').evaluate((m) => m.textContent);
  observations[`${tag}-operator-data`] = { candidates: names, flags, links };
  check(`${tag} 운영 설명의 꺾쇠·따옴표는 글자로 표시`, names.includes('Test <b>Co</b> "Q"') && text.includes('<img src=x onerror="window.__y=1"> "센서" 검증') && !flags.y && !flags.z && flags.img === 0 && flags.b === 0, JSON.stringify(flags));
  check(`${tag} 잘못된 주소·필수 필드 누락·세션 페이지 근거 전시사는 표시 안 함`, !names.some((n) => /bad-url|http-url|missing|session-as-booth/.test(n)), names.join(', '));
  check(`${tag} 출처 링크는 HTTPS만`, links.length > 0 && links.every((u) => u.startsWith('https://') && !u.includes('ZQX')), links.join(' '));
  const unc = page.locator('.cand[data-activity="booth-unconfirmed-loc"]');
  check(`${tag} 위치 미확인 후보는 담기 비활성`, (await unc.count()) === 1 && (await unc.locator('button[data-act="picked"]').isDisabled()));
  const rejected = await page.evaluate(async () => {
    const {EXHIBITOR_ISSUES} = await import('/assets/js/data/sample.js');
    return EXHIBITOR_ISSUES.filter(issue => issue.rejected).length;
  });
  check(`${tag} 자료 검토에서 오류 4건 제외`, rejected === 4 && !text.includes('운영 데이터'), String(rejected));
  check(`${tag} 후보 2곳 이상이어도 루트 버튼은 목록 뒤 한 곳`, (await page.locator('.route-cta').count()) === 1);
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
  await nextStep(page);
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
  for (const [p, want] of [['', 'CES 2027'], ['brief/', '방문 조건'], ['booths', '방문 조건'], ['routes', '일정']]) {
    await page.goto(sub + p);
    const h1 = await page.locator('main h1').innerText();
    const css = await page.evaluate(() => getComputedStyle(document.body).fontSize);
    check(`${tag} 하위 경로 ${PREFIX}${p}: 화면·스타일 로드`, h1.includes(want) && css === '17px', `${h1.slice(0, 30)} / ${css}`);
  }
  check(`${tag} 하위 경로: 자산 4xx 없음`, bad.length === 0, bad.join(' '));
  await openLegacyExample(page, sub);
  await page.waitForURL(url => url.pathname.replace(/\/$/, '') === PREFIX + 'routes');
  const navHrefs = await page.locator('.site-nav a, .site-header .brand, .jumps a').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
  check(`${tag} 하위 경로: 이동 주소·링크가 기준 경로 안에 있음`, navHrefs.every((h) => h.startsWith(PREFIX)), navHrefs.join(' '));
  await page.reload();
  check(`${tag} 하위 경로: 결과 새로고침 유지`, (await page.locator('main h1').innerText()).includes('Standard 패스($149)'));
  await page.goto(sub + 'example/');
  await page.waitForURL(`**${PREFIX}compare`);
  const selected = page.locator('.pc-timeline');
  const comparisonText = await selected.innerText();
  check(`${tag} 하위 경로 패스 예시에서 차량 센서 고객의 실제 부스와 발표 표시`,
    ['dSPACE','W232'].every(term => comparisonText.includes(term)));
  await page.reload();
  check(`${tag} 하위 경로 패스 비교 새로고침 유지`, (await selected.innerText()).includes('W232'));
  await page.goto(sub + 'vehicles/');
  await page.waitForURL(`**${PREFIX}booths`);
  check(`${tag} 하위 경로 추천 예시에서 차량용 센서 조건과 dSPACE 기업 카드 표시`,
    (await page.locator('.context-line').innerText()).includes('차량용 센서') &&
    (await candNames(page)).includes('dSPACE'));
  await page.reload();
  check(`${tag} 하위 경로 차량 센서 기업 선택 새로고침 유지`, (await candNames(page)).includes('dSPACE'));
  check(`${tag} 새 예시 하위 경로 자산 4xx 없음`, bad.length === 0, bad.join(' '));
  check(`${tag} 하위 경로 콘솔 오류 없음`, log.errors.length === 0, log.errors.join(' | '));
  await ctx.close();
  srv.close();

  const f = await newPage(1280, 900, { noProxyFont: true });
  await f.page.goto(pathToFileURL(join(dist, 'index.html')).href);
  await f.page.waitForTimeout(3500);
  const fb = await f.page.evaluate(() => {
    const el = document.querySelector('.boot-fallback');
    return el ? { opacity: getComputedStyle(el).opacity, text: el.textContent } : null;
  });
  check(`${tag} file://로 직접 열면 빈 화면 대신 실행 안내`, !!fb && fb.opacity === '1' && fb.text.includes('새로고침'), fb ? fb.text.trim().slice(0, 40) : 'none');
  await f.ctx.close();
}


async function costLabels() {
  const { ctx, page } = await newPage(1280, 900);
  for (const [name, change, expected] of [
    ['일반 정가', {}, '공개 정가'],
    ['보유 Premium', { heldPass: 'premium' }, '추가 비용 없음'],
    ['보유 Standard', { heldPass: 'standard' }, '추가 비용 없음'],
    ['대표단', { delegation: 'secured' }, '조건부'],
    ['트랙 미확인', { paid: true }, '미확인'],
    ['보유 Standard 업그레이드', { heldPass: 'standard', paid: true }, '미확인'],
  ]) {
    await page.goto(base + '/');
    await page.evaluate(async (change) => {
      const { EXAMPLE_HANBIT } = await import('/assets/js/data/examples.js');
      const { briefToDraft } = await import('/assets/js/engine/validate.js');
      const { saveDraft, setActiveSlot, markSubmitted, setUi } = await import('/assets/js/store.js');
      const brief = { ...EXAMPLE_HANBIT, ...change, transportUsd: 0, mealsUsd: null };
      if (change.paid) brief.targets = [...brief.targets, { kind: 'session', refId: 'session-sdv-scale', priority: 'must' }];
      setActiveSlot('own');
      saveDraft(briefToDraft(brief));
      markSubmitted();
      setUi({ optionId: null, stopNumber: null });
    }, change);
    await page.goto(base + '/routes');
    const state = await page.locator('table.compare .amt-s').first().innerText();
    check(`비용 표시 ${name}`, state === expected, state);
    const cost = await page.locator('.cost-table').innerText();
    check(`비용 구성 ${name}: 입장비·교통비 0과 식비 미산정 유지`, cost.includes('입장비') && cost.includes('입력값 $0') && cost.includes('식비') && cost.includes('미산정') && (!change.paid || cost.includes('추가금')), cost.replace(/\n/g, ' / '));
    const memo = await copyMemo(page);
    check(`미팅 메모 ${name}: 실제 미팅 희망과 후속 문의 연결`, memo.includes('담당팀 미팅을 직접 문의할 수 있습니다') && memo.includes('미확정'));
  }
  await ctx.close();
}

async function companyEvidence(width, height, tag) {
  const { ctx, page, log } = await newPage(width, height);
  await fillBrief(page, {product:'food-analysis', productName:'휴대형 식품 검사기', counterpart:'integration-partner',
    salesMarket:'미국', nextStep:'demo', date:'2027-01-07'});
  const primary = page.locator('[data-registration="0014V00001gaXFvQAM"]');
  const conditional = page.locator('[data-registration="001Pp00001Q9KMmIAN"]');
  check(tag+' 식품 검사기 통합 후보', await primary.count() === 1 && await conditional.count() === 1);
  await conditional.getByText('제품·거래·방문 근거', {exact:true}).click();
  const conditionalText = await conditional.innerText();
  check(tag+' 조건과 미팅 근거', conditionalText.includes('추가 확인 필요') && conditionalText.includes('확인해야') &&
    conditionalText.includes('상대 기업의 회신') && (await conditional.locator('a.src-link').count()) > 1);
  await noOverflow(page,tag+' 기업 추천');
  await primary.getByRole('button',{name:'이 기업 제외'}).click();
  await page.reload();
  check(tag+' 제외 유지',await primary.count() === 0);
  await page.getByRole('button',{name:'MantiSpectra BV 제외 취소'}).click();
  await openLegacyReport(page);
  check(tag+' 자동 방문 제안', await primary.count() === 1 && await conditional.count() === 0 && (await page.locator('.proposed-companies').innerText()).includes('시간 미정'));
  await page.goto(base+'/booths');
  await primary.getByText('방문 활동 선택',{exact:true}).click();
  const pavilion = primary.locator('button[data-visit-kind="company"]').first();
  await pavilion.click();
  await conditional.getByText('방문 활동 선택',{exact:true}).click();
  await conditional.locator('button[data-visit-id$="/meeting"]').click();
  check(tag+' 미팅은 확인 목록에만 담김', await page.getByText('미팅 문의를 확인 목록에 담았습니다.',{exact:true}).count()===1 &&
    (await conditional.innerText()).includes('상대 기업이 일시와 장소를 수락하면 확정됩니다.'));
  await page.reload();
  await primary.getByText('방문 활동 선택',{exact:true}).click();
  check(tag+' 공동관 선택 새로고침 유지', await pavilion.getAttribute('aria-pressed')==='true');
  await openLegacyReport(page);
  const route = await page.locator('.timeline').innerText();
  check(tag+' 실제 공동관 일정',route.includes('62100') && route.includes('MantiSpectra') && route.includes('방문 제안'));
  check(tag+' 미팅 준비를 확인 목록에 보관', (await page.locator('.saved-visits').innerText()).includes('Tunoptix') && !route.includes('미팅 신청 준비'));
  check(tag+' 메모에 선택한 장소와 미팅 준비 반영',(await copyMemo(page)).includes('미팅 신청 준비'));
  await noOverflow(page,tag+' 공동관 방문안');
  await page.goto(base+'/booths');
  await primary.getByText('방문 활동 선택',{exact:true}).click();
  await pavilion.click();
  await openLegacyReport(page);
  check(tag+' 취소한 공동관의 시간 배정 해제', !(await page.locator('.timeline').allInnerTexts()).join('').includes('62100'));
  await page.goto(base+'/booths');
  await editPurpose(page,{counterpart:'distributor'});
  const text = await page.locator('main').innerText();
  check(tag+' 유통 목적 전환',text.includes('Exertis') && text.includes('미국 시장') && await primary.count()===0);
  check(tag+' 기업 추천 콘솔', log.errors.length===0, log.errors.join(' | '));
  await ctx.close();
}

async function candidateBrowsing(width, height, tag) {
  const {ctx, page, log} = await newPage(width, height);
  try {
    await page.goto(base + '/program');
    const directory = page.locator('#exhibitors');
    await page.getByRole('button', { name: '전시사 명부 검색' }).click();
    check(tag+' 전시사와 발표 검색 구분', await directory.isVisible() && !await page.locator('#sessions').isVisible());
    await directory.locator('input').focus();
    const label = await directory.locator('label').boundingBox();
    const input = await directory.locator('input').boundingBox();
    check(tag+' 전시사 라벨과 입력란 간격', input.y - label.y - label.height >= 8 && input.x + input.width <= width);
    await directory.locator('li').first().waitFor();
    check(tag+' 검색 전 명부 첫 페이지 표시', await directory.locator('li').count() === 40);
    await directory.locator('input').fill('inc');
    await directory.locator('.result-range').filter({hasText:/1–40건 표시/}).waitFor();
    await directory.getByRole('button',{name:'다음 결과'}).click();
    check(tag+' 실제 명부 첫 40건 이후 탐색', /41–80건 표시/.test(await directory.locator('.result-range').innerText()));
    await directory.locator('input').fill('없는 전시사 EXAMPLE-900000');
    check(tag+' 명부 검색 결과가 비면 재검색 안내', (await directory.locator('.result-range').innerText()).includes('일치하는 전시사가 없습니다'));

    await page.getByRole('button', { name: '발표·행사 일정' }).click();
    check(tag+' 일정 복귀', !await directory.isVisible() && await page.locator('#program-date').isVisible());

    // Simulate the planned data volume without inserting test rows into the ledger.
    await page.evaluate(async () => {
      const {companyCards}=await import('/assets/js/ui/companyCards.js');
      const {CES_COMPANY_CATALOG:{registrations}}=await import('/assets/js/events/ces2027/companyCatalog.js');
      const rows=registrations.flatMap(company=>company.capabilities.map(capability=>({company,capability,missing:[],key:company.id})));
      const reference=rows.find(m=>m.capability.goal==='distribute' && !m.capability.supportingRole && m.capability.evidence.checked);
      const candidates=Array.from({length:750},(_,i)=>({...reference,key:'test-'+i,
        company:{...reference.company,id:'test-'+i,name:'가상 후보 '+String(i+1).padStart(3,'0')}}));
      const container=document.querySelector('main');
      container.replaceChildren(companyCards('추천 기업',candidates));
    });
    const cards=page.locator('.company-card');
    check(tag+' 750개에서 처음 12개만 표시', await cards.count()===12);
    await page.getByRole('button',{name:'다음 결과',exact:true}).click();
    check(tag+' 기업 후보 다음 페이지', /013/.test(await cards.first().locator('h3').innerText()));
    await page.getByRole('searchbox',{name:'기업 이름 또는 부스 번호'}).fill('가상 후보 750');
    check(tag+' 마지막 후보 직접 검색 및 역할 표시', await cards.count()===1 &&
      (await cards.first().innerText()).includes('판매 대행 근거 확인'));
    await cards.first().getByText('제품·거래·방문 근거',{exact:true}).click();
    check(tag+' 역할 근거 원문과 확인일', await cards.first().locator('details a.src-link').count()>=2 &&
      /확인일 20\d{2}-\d{2}-\d{2}/.test(await cards.first().locator('details').innerText()));
    await noOverflow(page,tag+' 대량 기업 목록');
    check(tag+' 대량 기업 목록 콘솔 오류 없음',log.errors.length===0);
  } finally { await ctx.close(); }
}

async function companyVisitFlow(width, height, tag) {
  const {ctx, page, log} = await newPage(width, height, {today:'2026-12-07T20:00:00Z'});
  await fillBrief(page, {product:'food-analysis', productName:'식품 검사기', counterpart:'integration-partner',
    nextStep:'demo',date:'2027-01-07',budget:1000});
  const manti = page.locator('[data-registration="0014V00001gaXFvQAM"] .company-visits');
  const tunoptix = page.locator('[data-registration="001Pp00001Q9KMmIAN"] .company-visits');
  await manti.locator('summary').click();
  await manti.locator('button').click();
  await tunoptix.locator('summary').click();
  await tunoptix.getByRole('button',{name:'방문 계획에 담기'}).click();
  await tunoptix.getByRole('button',{name:'확인 목록에 담기'}).click();
  await page.reload();
  check(tag+' 기업 방문 선택 3건 유지', await page.locator('.company-visits button[aria-pressed=true]').count() === 3);
  await openLegacyReport(page);
  const timeline = await page.locator('.timeline').innerText();
  check(tag+' 공동관·개별 부스·실제 셔틀 구간',timeline.includes('62100') && timeline.includes('MantiSpectra') &&
    timeline.includes('36830') && timeline.includes('배차 10분') && timeline.includes('도착 시각 미확인'));
  check(tag+' 미팅 별도·입장비 한 번', (await page.locator('.saved-visits').innerText()).includes('미팅 신청 준비') &&
    !timeline.includes('미팅 신청 준비') && (await page.locator('.cost-table').innerText()).includes('$350'));
  const memo = await copyMemo(page);
  check(tag+' 메모에도 미확정 미팅 구분',memo.includes('추가 확인 · Tunoptix') && memo.includes('62100'));
  await noOverflow(page,tag+' 기업 방문안');
  await page.goto(base+'/booths');
  await manti.locator('summary').click();
  await manti.getByRole('button',{name:'선택 취소'}).click();
  await openLegacyReport(page);
  check(tag+' 취소한 공동관은 시간표에서 제외',!(await page.locator('.timeline').innerText()).includes('62100'));
  await ctx.close();

  const fresh = await newPage(width,height);
  await fillBrief(fresh.page,{product:'other',productName:'양자',counterpart:'product-provider',
    nextStep:'demo',date:'2027-01-06',start:'09:00',end:'14:00'});
  const panel = fresh.page.locator('[data-registration="001Pp00001TRnBZIA1"] .company-visits');
  await panel.locator('summary').click();
  const talk = panel.locator('li').filter({hasText:'Can You Optimize the Impossible'});
  check(tag+' 공식 시연 회차와 날짜 구분', (await talk.innerText()).includes('시연을 예고한 회차') &&
    (await panel.innerText()).includes('현재 방문일과 다른 날짜'));
  await talk.locator('button').click();
  await openLegacyReport(fresh.page);
  check(tag+' 기업에서 선택한 발표가 시간표에 반영', (await fresh.page.locator('.timeline').innerText()).includes('Can You Optimize the Impossible'));
  check(tag+' 기업 방문 콘솔', !log.errors.length && !fresh.log.errors.length);
  await fresh.ctx.close();
}

async function programFlow(width, height, tag) {
  const {ctx, page, log} = await newPage(width, height, {today: '2026-12-07T20:00:00Z'});
  await page.goto(base + '/');
  await page.getByRole('link', {name: 'CES 전체 일정 보기'}).click();
  const rows = page.locator('.program-results article');
  check(tag+' 전체 465회 열람', await rows.count() === 465);
  await page.locator('#program-date').selectOption('2027-01-07');
  check(tag+' 1월 7일 168회', await rows.count() === 168);
  await page.locator('#program-query').fill('The Invisible Health System');
  const selected = rows.first();
  const id = await selected.getAttribute('data-id');
  await selected.locator('.program-evidence summary').click();
  const text = await selected.innerText();
  check(tag+' 발표 원문·장소·패스 차이', await rows.count() === 1 && text.includes('4404') && text.includes('Premium 포함') &&
    text.includes('Standard 추가금 미확인') && !!await selected.getByRole('link', {name:'회차 원문'}).getAttribute('href'));
  await selected.getByRole('button').click();
  await page.waitForURL('**/brief');
  await page.reload();
  await fillBrief(page, {product:'food-analysis',counterpart:'integration-partner',nextStep:'demo',
    date:'2027-01-07', fromProgram:true, interests:[], targets:[['session',id,'must']]});
  await page.goto(base + '/routes');
  const route = await page.locator('.timeline').innerText();
  check(tag+' 조회한 발표가 실제 시간표와 비용에 연결', route.includes('The Invisible Health System') && route.includes('15:00') &&
    route.includes('4404') && (await page.locator('.terms').innerText()).includes('미확인'));
  await page.goto(base + '/program');
  await page.locator('#program-query').fill('no-match-no-event');
  check(tag+' 빈 검색 결과', (await page.locator('.program-results').innerText()).includes('조건에 맞는 회차가 없습니다.'));
  await page.locator('#program-query').fill('AI Solutions Design');
  check(tag+' 1월 9일 교육 티켓', (await rows.first().innerText()).includes('$495'));
  await noOverflow(page,tag+' 전체 일정');
  check(tag+' 전체 일정 콘솔 오류 없음', !log.errors.length,log.errors.join(' | '));
  await ctx.close();
}

async function purchaseFlow(width, height, tag) {
  const {ctx,page,log}=await newPage(width,height,{today:'2026-12-07T20:00:00Z'});
  await page.goto(base+'/program');
  await page.locator('#program-query').fill('AI Solutions Design');
  const id=await page.locator('.program-results article').getAttribute('data-id');
  const input={product:'food-analysis',counterpart:'integration-partner',nextStep:'demo',date:'2027-01-09',
    start:'08:00',end:'16:00',heldPass:'premium',budget:300,targets:[['session',id,'must']]};
  await fillBrief(page,{...input,budgetPolicy:'target'});
  const panel=page.locator('.purchase-host');
  const openBreakdown = async (host) => {
    const details = host.locator('section.purchase-review > details');
    if (!(await details.evaluate(el => el.open))) await details.locator(':scope > summary').click();
  };
  await openBreakdown(panel);
  const group=(title)=>panel.locator(`[data-scope="${title}"]`);
  check(tag+' 희망 예산은 교육을 유지하고 195달러 초과 표시',
    (await group('필수 방문').innerText()).includes('$195') && await group('필수 방문').getAttribute('data-state')==='over-target');
  await fillBrief(page,{...input,budgetPolicy:'limit'});
  check(tag+' 절대 예산과 필수 교육 충돌',await group('필수 방문').getAttribute('data-state')==='over-limit');
  await page.goto(base+'/routes');
  check(tag+' 절대 상한 초과 교육을 일정에 추천하지 않음',
    await page.locator('.timeline').count()===0 && (await page.locator('main').innerText()).includes('$195'));
  await page.goto(base+'/booths');
  const manti=page.locator('[data-registration="0014V00001gaXFvQAM"] .company-visits');
  await manti.locator('summary').click();
  await manti.locator('button').click();
  await panel.getByRole('combobox',{name:/AI Solutions Design.*방문 우선순위/}).selectOption('nice');
  check(tag+' 필수 부스와 선택 교육의 비용 분리',await group('필수 방문').getAttribute('data-state')==='confirmed' &&
    await group('필수와 선택 방문 전체').getAttribute('data-state')==='over-limit');
  await page.reload();
  check(tag+' 새로고침 후 우선순위 유지',await panel.getByRole('combobox',{name:/AI Solutions Design.*방문 우선순위/}).inputValue()==='nice');
  await page.goto(base+'/routes');
  check(tag+' 선택 교육 제외 후 이미 보유한 패스로 부스 방문',
    (await page.locator('.timeline').innerText()).includes('62100') && !(await page.locator('.timeline').innerText()).includes('AI Solutions Design'));
  await fillBrief(page,{...input,budgetPolicy:'limit',paidTicket:id});
  await openBreakdown(panel);
  check(tag+' 교육 티켓 재청구 없음',(await group('필수 방문').innerText()).includes('$0') &&
    await group('필수 방문').getAttribute('data-state')==='confirmed');
  await page.goto(base+'/program');
  await page.locator('#program-query').fill('Global Hardware Festival');
  const external=await page.locator('.program-results article').getAttribute('data-id');
  const separate=await newPage(width,height,{today:'2026-12-07T20:00:00Z'});
  await fillBrief(separate.page,{product:'other',productName:'전시 조사',counterpart:'product-provider',nextStep:'demo',
    date:'2027-01-07',budget:120,budgetPolicy:'limit',targets:[['session',external,'must']]});
  const externalPanel=separate.page.locator('.purchase-host');
  const access=externalPanel.getByRole('combobox',{name:/Global Hardware Festival.*입장 확인/});
  const choice=externalPanel.locator('[data-scope="필수 방문"]');
  check(tag+' 외부 행사 확인 전에는 구매 보류', await choice.getAttribute('data-state')==='check-access');
  await access.selectOption('denied');
  check(tag+' 개별 입장 불가',await choice.getAttribute('data-state')==='ineligible');
  await access.selectOption('confirmed');
  await openBreakdown(externalPanel);
  check(tag+' 외부 승인 확보 후 별도 요금 100달러',await choice.getAttribute('data-state')==='confirmed' &&
    (await choice.innerText()).includes('$100') && !(await choice.innerText()).includes('$350'));
  await separate.page.reload();
  check(tag+' 개별 자격 보존',await access.inputValue()==='confirmed' && !separate.log.errors.length);
  await separate.ctx.close();
  await page.goto(base+'/booths');
  await noOverflow(page, tag+' 구매안');
  check(tag+' 구매안 콘솔 오류 없음',!log.errors.length);
  await ctx.close();
}

async function movementFlow(width,height,tag) {
  const {page,ctx,log}=await newPage(width,height,{today:'2026-12-08T20:00:00Z'});
  const booth='ces27-booth-0013000001NBPgYAAX-B-1-20154';
  const session='CES27-8e2bc83576d41861';
  const input={product:'other',productName:'현장 방문',counterpart:'product-provider',nextStep:'demo',date:'2027-01-07',
    start:'13:45',end:'15:40',heldPass:'standard',budget:1000,targets:[['booth',booth,'must'],['session',session,'nice']]};
  await fillBrief(page,input);
  await openLegacyReport(page);
  const timeline=page.locator('.timeline');
  const details=await timeline.innerText();
  check(tag+' Insta360에서 15시 발표까지 50분 간격·도착 미확인',details.includes('20154') && details.includes('일정 사이 50분') && details.includes('도착 시각 미확인') && details.includes('Marcello 4404'));
  check(tag+' 실제 도보·승차·하차 구간 및 근거',details.includes('Central 2 Entrance') && details.includes('Sands') && details.includes('배차 10분') && await timeline.locator('.transport-leg a').count()>=3);
  const memo=await copyMemo(page);
  check(tag+' 복사 메모에 같은 경로와 근거',memo.includes('배차 10분') && memo.includes('도착 시각 미확인') && memo.includes('Central Plaza'));
  await noOverflow(page, tag+' 이동 근거');
  await fillBrief(page,{...input,start:'14:15'});
  await openLegacyReport(page);
  const short=await timeline.innerText();
  check(tag+' 계획 여유 부족 시 필수 부스만 배치',short.includes('20154') && !short.includes('The Invisible Health System'));
  // 기대값 변경: 필수 부스와 함께 넣을 수 없는 Health 발표는 희망 목록 견적에서도 빼고, 뺀 이유를 따로 보입니다.
  const requested=await page.locator('.requested-summary').textContent();
  check(tag+' 남은 활동의 입장비와 최초 요청 비교', (await page.locator('.cost-table').innerText()).includes('$0') &&
    !requested.includes('Health 트랙 추가금') && requested.includes('시간이 맞지 않아 구매 판단에서 뺀 활동') && requested.includes('The Invisible Health System'));
  check(tag+' 이동 판정 콘솔',!log.errors.length,log.errors.join(' | '));
  await ctx.close();
}

async function foodBriefReview(width,height,tag) {
  const {ctx,page,log}=await newPage(width,height,{today:'2026-12-08T18:00:00Z'});
  const boothPage=base+'/booths';
  await fillBrief(page,{product:'food-analysis',productName:'휴대형 식품 품질 검사기',counterpart:'integration-partner',
    salesMarket:'미국',nextStep:'joint-validation',date:'2027-01-07',start:'10:00',end:'16:00',budget:300,budgetPolicy:'limit',heldPass:'standard'});
  const primary=page.locator('[data-registration="0014V00001gaXFvQAM"]');
  const tunoptix=page.locator('[data-registration="001Pp00001Q9KMmIAN"]');
  const exertis=page.locator('[data-registration="001Pp00002HtmPNIAZ"]');
  await tunoptix.getByText('제품·거래·방문 근거', {exact:true}).click();
  check(tag+' A 기술 통합 기업과 확인 질문', /ChipSense/.test(await primary.innerText()) &&
    (await tunoptix.innerText()).includes('파장'));
  await primary.locator('.company-visits summary').click();
  await primary.locator('.company-visits button').first().click();
  await tunoptix.locator('.company-visits summary').click();
  await tunoptix.locator('button[data-visit-id$="/meeting"]').click();
  await openLegacyReport(page);
  const timeline=page.locator('.timeline');
  const aText=await timeline.innerText();
  const pending=page.locator('.saved-visits');
  const memo=await copyMemo(page);
  check(tag+' A 일정에 공동관 한 곳만 배치',await timeline.locator('li.stop').count()===1 &&
    aText.includes('62100') && aText.includes('MantiSpectra') && !aText.includes('Tunoptix'));
  check(tag+' A 시간표에 모듈 통합 근거와 질문 보존',aText.includes('모듈') &&
    await timeline.locator('a[href*="mantispectra.com/partners"]').count()>0);
  check(tag+' A 상담 준비와 확정 비용 분리', (await pending.innerText()).includes('Tunoptix') &&
    (await pending.innerText()).includes('시간·비용 미정') && (await page.locator('.cost-table').innerText()).includes('$0'));
  check(tag+' A 메모에 기술 질문·기업 근거 보존',memo.includes('파장') && memo.includes('https://www.mantispectra.com/partners') && memo.includes('미팅 신청 준비'));
  await page.goto(boothPage);
  await tunoptix.locator('.company-visits summary').click();
  await tunoptix.locator('button[data-visit-kind="company"]').filter({hasText:'방문 계획에 담기'}).click();
  await openLegacyReport(page);
  const twoStops=await timeline.innerText();
  check(tag+' A 두 부스를 선택했을 때 셔틀 배차·도착 미확인과 비용 유지', await timeline.locator('li.stop').count()===2 &&
    twoStops.includes('62100') && twoStops.includes('36830') && twoStops.includes('배차 10분') &&
    twoStops.includes('도착 시각 미확인') && (await page.locator('.cost-table').innerText()).includes('$0'));
  await page.goto(boothPage);
  // All dates, product, budget, held pass, market and meeting objective stay fixed.
  await editPurpose(page,{counterpart:'distributor'});
  await page.reload();
  check(tag+' B 목적 전환 후 이전 선택 제거',!await primary.count() && !await tunoptix.count() &&
    await exertis.count()===1 && !(await page.locator('.purchase-host').innerText()).includes('62100'));
  const action=routeCta(page);
  check(tag+' B 우선 후보 0곳에서도 결과 진입',await action.count()===1);
  await openLegacyReport(page);
  const bText=await page.locator('main').innerText();
  check(tag+' B 빈 결과에 미국·유통 근거와 확인 후보 보존',bText.includes('Exertis') && bText.includes('미국') &&
    bText.includes('유통') && !(await timeline.count()) && !await page.locator('.cost-table').count());
  await page.goto(boothPage);
  await exertis.locator('.company-visits summary').click();
  await exertis.locator('.company-visits button').first().click();
  await openLegacyReport(page);
  const bSaved=await pending.innerText();
  check(tag+' B 스위트는 확인 목록·거래 질문에만 반영',bSaved.includes('29-221') && bSaved.includes('미국') &&
    bSaved.includes('유통') && !await timeline.count() && !await page.locator('.cost-table').count());
  observations[tag+'-food-brief']={technicalStop:aText,technicalTwoStops:twoStops, pendingDistribution:bSaved, unselectedDistribution:bText.slice(0,750)};
  await noOverflow(page,tag+' 유통 결과');
  check(tag+' 두 의뢰 콘솔 오류 없음',!log.errors.length);
  await ctx.close();
}

// 개발 중 일부만 돌릴 때: E2E_ONLY=mainFlow,layoutWidths
const only = process.env.E2E_ONLY ? new Set(process.env.E2E_ONLY.split(',')) : null;
const run = (name, fn) => (!only || only.has(name) ? fn() : undefined);
try {
  await run('costLabels', costLabels);
  await run('hosting', () => hosting('static'));
  for (const [w, hgt, tag] of [
    [390, 844, 'm390'],
    [1280, 900, 'd1280'],
  ]) {
    await run('revisitPlan',()=>revisitPlan(w,tag));
    await run('application',()=>applicationFlow(w,hgt,tag));
    await run('passUI', async () => {
      const {ctx, page} = await newPage(w,hgt);
      try {
        await passUiFlow(page, base);
        check(tag + ' 새 패스 비교·최종안·상담 흐름', true);
      } finally { await ctx.close(); }
    });
    await run('decisionReview', async () => {
      const {ctx,page}=await newPage(w,hgt);
      try { await reviewDecisionFlow(page,base); check(tag+' 예산 경계·미팅·대안 상담 상태',true); } finally { await ctx.close(); }
    });
    await run('tripSurvey', async () => {
      const {ctx,page}=await newPage(w,hgt);
      try { await tripSurveyFlow(page,base); check(tag+' 복수 목적·방문일과 패스 구매 판단',true); } finally { await ctx.close(); }
    });
    await run('foodBriefReview', () => foodBriefReview(w,hgt,tag));
    await run('movementFlow', () => movementFlow(w,hgt,tag));
    await run('purchaseFlow', () => purchaseFlow(w,hgt,tag));
    await run('companyVisitFlow', () => companyVisitFlow(w, hgt, tag));
    await run('programFlow', () => programFlow(w, hgt, tag));
    await run('companyEvidence', () => companyEvidence(w, hgt, tag));
    await run('candidateBrowsing', () => candidateBrowsing(w, hgt, tag));
    await run('mainFlow', () => mainFlow(w, hgt, tag));
    await run('briefSteps', () => briefSteps(w, hgt, tag));
    await run('scenarioAB', () => scenarioAB(w, hgt, tag));
    await run('specialText', () => specialText(w, hgt, tag));
  }
  await run('exampleEqualsManual', () => exampleEqualsManual(1280, 900, 'd1280'));
  await run('exampleEqualsManual', () => exampleEqualsManual(390, 844, 'm390'));
  await run('exampleOwn', () => exampleOwn(390, 844, 'm390'));
  await run('clipboardDenied', () => clipboardDenied('d1280'));
  await run('layoutWidths', async () => layoutWidths(await seedW218()));
  await run('operatorData', () => operatorData(1280, 900, 'd1280'));
  await run('oldStorage', () => oldStorage(390, 844, 'm390'));
  await run('boothPlanCalls', () => boothPlanCalls(1280, 900, 'd1280'));
} finally {
  await browser.close();
  server.close();
}
writeFileSync(join(outDir, 'results.json'), JSON.stringify(results, null, 2));
writeFileSync(join(outDir, 'observations.json'), JSON.stringify(observations, null, 2));
console.log(`\n${results.length - failed}/${results.length} 통과`);
process.exit(failed ? 1 : 0);
