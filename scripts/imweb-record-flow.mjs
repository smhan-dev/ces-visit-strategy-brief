// Check customer records against a local stand-in for Imweb's input form. Nothing is sent to a real site.
// IMWEB_FORM_SCRIPTS (comma-separated URLs) replaces the stand-in scripts with Imweb's public form scripts.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { verifyRecord } from './verify-imweb-record.mjs';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const widget = readFileSync('artifacts/imweb/planner-widget.txt', 'utf8');
const plannerPath = widget.match(/ data-planner="([^"]+)"/)[1];
const attributes = ' data-record="/ces-record" data-retention="수집일부터 1년 (시험 문구)"';
const configured = widget.includes(' data-record="')
  ? widget
  : widget.replace(/(data-contact="[^"]*")/, '$1' + attributes);
const recordPath = configured.match(/ data-record="([^"]+)"/)[1];
const names = [
  '기록 번호',
  '진행 단계',
  '기업명',
  '회원 참고값',
  '활용 동의',
  '설문 내용',
  '최초 추천 결과',
  '최종 방문안',
  '원본 자료',
];
const code = 'w20270101test';
const standIn = `<script>
  const listeners = [];
  window.jQuery = () => ({ ajaxComplete: fn => listeners.push(fn) });
  window.SITE_FORM = { submit(code) {
    const form = document.getElementById('addForm' + code);
    fetch('/ajax/form_add.cm', { method: 'POST', body: new URLSearchParams(new FormData(form)) })
      .then(async r => {
        const responseText = await r.text();
        const isJson = (r.headers.get('content-type') || '').includes('application/json');
        let responseJSON;
        if (isJson) { try { responseJSON = JSON.parse(responseText); } catch {} }
        if (responseJSON?.captcha_required) document.getElementById('captcha').hidden = false;
        listeners.forEach(fn => fn({}, { responseJSON, responseText }, { url: '/ajax/form_add.cm' }));
      });
  } };
</script>`;
const formScripts = process.env.IMWEB_FORM_SCRIPTS
  ? process.env.IMWEB_FORM_SCRIPTS.split(',')
      .map((src) => `<script src="${src}"></script>`)
      .join('') +
    `<script>window.SITE = { applySubmissionCaptcha: () => { document.getElementById('captcha').hidden = false; } }</script>`
  : standIn;

const globals = (member) =>
  `<script>window.other=atob('bm90IGpzb24=')</script><script>(function(){var _d=JSON.parse(atob('${Buffer.from(JSON.stringify({ MEMBER_UID: member, IS_GUEST: !member })).toString('base64')}'));for(var k in _d)window[k]=_d[k];})();</script>`;
async function site(options = {}) {
  const s = { member: 'virtual-a', mode: 'ok', records: [], posts: 0, ...options };
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (path === plannerPath && req.headers['sec-fetch-dest'] === 'empty') {
      s.checks = (s.checks ?? 0) + 1;
      if (s.holdCheck) await s.holdCheck;
      if (s.mode === 'redirect') return res.writeHead(302, { Location: '/login' }).end();
      if (s.mode === 'unauthorized') return res.writeHead(401).end('unauthorized');
      if (s.mode === 'forbidden') return res.writeHead(403).end('forbidden');
      if (s.mode === 'unreadable') return res.end('<!DOCTYPE html>no member data');
      const decoy = '<!-- <div id=bnp-ces-2027> --><div data-id="bnp-ces-2027"></div>';
      const container = s.unquotedId ? '<div id=bnp-ces-2027></div>' : '<div id="bnp-ces-2027"></div>';
      return res.end(globals(s.member) + (s.mode === 'revoked' ? '' : s.mode === 'decoy' ? decoy : container));
    }
    if (path === plannerPath) {
      if (s.mode === 'redirect') return res.writeHead(302, { Location: '/login' }).end();
      if (['unauthorized', 'forbidden', 'revoked', 'decoy'].includes(s.mode)) return res.end('<p id="denied">접근 제한</p>');
      return res.end(`<!DOCTYPE html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}</style>
        ${s.member === null ? '' : globals(s.member)}<a id="logout" href="/logout.cm?back_url=x">로그아웃</a>${s.widget ?? configured}`);
    }
    if (s.recordRedirect && path === recordPath) return res.writeHead(302, { Location: s.recordRedirect }).end();
    if (path === recordPath || (s.recordRedirect && path === s.recordRedirect)) {
      s.formLoads = (s.formLoads ?? 0) + 1;
      if (s.delay && req.headers['sec-fetch-dest'] === 'iframe') {
        s.loading = true;
        await s.delay;
      }
      if (s.mode === 'unreadable') return res.end('<!DOCTYPE html>no member data');
      if (s.mode === 'denied') return res.writeHead(302, { Location: '/login' }).end();
      const fields = names
        .filter((n) => !(s.mode === 'missing' && n === '원본 자료'))
        .map(
          (n, i) => {
            const field = i < 4 && s.shortFields
              ? `<input name="textarea_${i}">`
              : `<textarea name="textarea_${i}"></textarea>`;
            return `<div class="form-group" id="textarea_${i}"><label>${n}<i class="icon-required"></i></label>${field}</div>`;
          },
        )
        .join('');
      return res.end(`<!DOCTYPE html>${globals(s.member)}${formScripts}
        <form id="addForm${code}"><input type="hidden" name="write_token" value="t">${fields}
        <p id="captcha" hidden>자동입력 방지 <input id="answer" name="answer"></p></form>
        <button id="native" onclick="SITE_FORM.submit('${code}')">작성</button>`);
    }
    if (path === '/ajax/form_add.cm') {
      let body = '';
      for await (const chunk of req) body += chunk;
      s.posts++;
      const data = new URLSearchParams(body);
      const reply = (o) => {
        res.setHeader('Content-Type', s.mode === 'text-json' ? 'text/html; charset=utf-8' : 'application/json');
        res.end(JSON.stringify(o));
      };
      if (s.mode === 'fail') return reply({ msg: '오류' });
      if (s.mode === 'captcha' && data.get('answer') !== 'ok')
        return reply({
          captcha_required: true,
          msg: 'SUCCESS',
          captcha_img: 'x',
          key: 'k',
          refresh_token: 't2',
          refresh_token_key: 'k2',
        });
      s.records.push({
        writer: s.member,
        ...Object.fromEntries(names.map((n, i) => [n, data.get('textarea_' + i)])),
      });
      if (s.holdReply) await s.holdReply;
      return reply({ msg: 'SUCCESS', form_add_end_msg: '', form_url_data: { form_url: '' } });
    }
    res.end('<!DOCTYPE html>login');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  s.url = `http://127.0.0.1:${server.address().port}${plannerPath}`;
  s.close = () => server.close();
  return s;
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  ignoreDefaultArgs: ['--disable-back-forward-cache'],
});

// Observe a real cache restoration, not a reload or a synthetic pageshow. Inspect the
// restored iframe through its parent because automation frame handles may be stale.
async function restore(s, page) {
  const before = s.checks ?? 0;
  const seen = await page.evaluate(() => {
    window.addEventListener('pageshow', e => {
      if (e.persisted) window.restores = (window.restores ?? 0) + 1;
    }, { once: true });
    const link = document.createElement('a');
    link.id = 'away';
    link.href = '/away';
    link.textContent = '다른 페이지';
    document.body.prepend(link);
    return window.restores ?? 0;
  });
  await page.locator('#away').first().click();
  await page.waitForURL('**/away');
  s.holdCheck = new Promise(resolve => { s.release = resolve; });
  await page.goBack({ waitUntil: 'commit' });
  await page.waitForFunction(n => window.restores === n + 1, seen);
  const end = Date.now() + 3000;
  while (s.checks === before || s.checks === undefined) {
    assert.ok(Date.now() < end, '복원 시 회원 확인이 필요합니다.');
    await page.waitForTimeout(30);
  }
  assert.ok(await page.evaluate(() => {
    document.getElementById('away').remove();
    const app = document.querySelector('iframe').contentDocument.getElementById('app');
    return app.hidden && app.inert;
  }));
  s.release();
  s.holdCheck = undefined;
}
async function open(s, width = 1280) {
  const page = await browser.newPage({
    viewport: { width, height: 900 },
    isMobile: width < 600,
    hasTouch: width < 600,
  });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  await page.route('**/*', (route) => {
    const target = route.request().url();
    if (
      new URL(target).origin === new URL(s.url).origin ||
      (process.env.IMWEB_FORM_SCRIPTS?.split(',').includes(target) && route.request().method() === 'GET')
    )
      return route.continue();
    return route.abort();
  });
  await page.goto(s.url);
  const frame = page.frameLocator('iframe').first();
  const $ = (selector) => frame.locator(selector);
  const click = (text) => frame.getByText(text, { exact: true }).filter({ visible: true }).first().click();
  const status = (text) => frame.locator('.record-status [role=alert]').filter({ hasText: text }).waitFor();
  const until = async (count) => {
    const end = Date.now() + 15000;
    while (s.records.length < count && Date.now() < end) await page.waitForTimeout(50);
    assert.equal(s.records.length, count);
  };
  async function begin() {
    await $('#company').waitFor();
    assert.equal(await $('#record-consent, [name=goal-0]').count(), 0);
    assert.equal(await $('#company').inputValue(), '');
    assert.equal(await $('[name=business-role]').count(), 0);
    await $('#company').fill('시험 기업');
    await click('방문 목적 입력');
    await $('[name=goal-0]').first().waitFor();
  }
  async function company(name) {
    await click('기업 정보 설정');
    await $('#company').fill(name);
    await click('방문 목적 입력');
  }
  async function purpose(goal = 'general') {
    await $(`[name=goal-0][value=${goal}]`).check();
    await click('다음 단계 · 방문 조건');
  }
  async function review(day = '2027-01-07', held = 'none') {
    await $(`[name=days][value="${day}"]`).check();
    await $(`[name=held][value=${held}]`).check();
    await click('입력 내용 확인');
    await frame.getByText(/^(추천 방문안 보기|방문안 다시 계산)$/).waitFor();
  }
  async function recommend(allow = true) {
    if (allow) await $('#record-consent').check();
    await frame.getByText(/^(추천 방문안 보기|방문안 다시 계산)$/).click();
    await $('.pc-stop').first().waitFor();
  }
  async function choose() {
    await $('.phone-confirm').filter({ visible: true }).first().click();
    await $('.print-plan').waitFor({ state: 'attached' });
  }
  async function footer() {
    if (!(await $('details.service-info').evaluate((el) => el.open))) await click('이용 안내 및 출처');
  }
  async function revoke() {
    await footer();
    await click('기록 전달 동의 철회');
  }
  async function clear() {
    await click('입력 지우기');
    await $('#clear-confirm .reset-accept').click();
    await $('#company').waitFor();
  }
  async function consentLater() {
    await footer();
    await click('방문안 전달 설정');
    await click('이후 선택하는 방문안 전달에 동의');
  }
  const back = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const stored = () => page.evaluate(() => JSON.stringify({ ...sessionStorage }).includes('가상기업 갑'));
  return {
    page,
    frame,
    $,
    click,
    status,
    until,
    begin,
    company,
    purpose,
    review,
    recommend,
    choose,
    revoke,
    clear,
    consentLater,
    back,
    stored,
    errors,
  };
}

async function run(name, test, options = {}) {
  const s = await site(options);
  let t;
  try {
    t = await open(s, options.width);
    if (s.member) await t.begin();
    else await t.$('#member-required').waitFor();
    assert.equal(await t.$('.record-consent-page, #record-consent, .record-option').count(), 0);
    await test(s, t);
    assert.deepEqual(t.errors, []);
    console.log('통과 · ' + name);
  } finally {
    s.release?.();
    await t?.page.close();
    s.close();
  }
}

const cases = [
  [
    '전반 참관에는 환경 질문이 없고 로봇 도입에만 선택한 창고 조건을 적용합니다',
    async (s, t) => {
      await t.$('[name=goal-0][value=general]').check();
      assert.equal(await t.$('#use-0, #role-0').count(), 0);
      await t.$('[name=goal-0][value=source]').check();
      assert.equal(await t.$('#use-0').count(), 0);
      const robots = t.$('[name=target-0][value="physical-ai"]');
      if (!(await robots.count())) await t.click('탐색할 제품·기술 전체 보기 · 검색');
      await robots.check();
      assert.equal(await t.$('#use-0').inputValue(), '');
      await t.$('#use-0').selectOption('P161');
      await t.click('다음 단계 · 방문 조건');
      await t.review();
      assert.match(await t.$('main').innerText(), /창고 운영/);
      await t.recommend();
      await t.until(1);
      const record = JSON.parse(s.records[0]['원본 자료']);
      assert.deepEqual(record.first.request.primary.business.roles, ['R15']);
      assert.equal(record.first.request.primary.requiredUse, 'P161');
      assert.doesNotMatch(s.records[0]['설문 내용'], /사업 역할|사업 분야 · 기타 · 기타/);
      assert.match(s.records[0]['최초 추천 결과'], /창고/);
      assert.deepEqual(await verifyRecord(record), []);
      await t.click('방문 목적');
      assert.equal(await t.$('#use-0').inputValue(), 'P161');
      await t.$('[name=goal-0][value=general]').check();
      assert.equal(await t.$('#use-0').count(), 0);
      await t.click('다음 단계 · 방문 조건');
      await t.review();
      assert.doesNotMatch(await t.$('main').innerText(), /창고 운영/);
    },
  ],
  ...[
    ['차량용 센서', 'P028', 'vehicle-sensor', 'dSPACE', 390],
    ['의료기기', 'P094', 'medical-device-testing', 'Intertek', 1280],
  ].map(([name, item, target, company, width]) => [
    '같은 검증 의뢰에서 품목별 시험 대상과 추천 기업을 확인합니다 · ' + name,
    async (s, t) => {
      await t.click('기업 정보 설정');
      const search = t.$('#item-query');
      assert.equal(await t.$('#item').count(), 0);
      await search.fill(name);
      await search.press('Enter');
      assert.equal(await search.inputValue(), name);
      assert.equal(await t.$('.item-options button').count(), 0);
      await t.click('방문 목적 입력');
      await t.$('[name=goal-0][value=verify]').check();
      assert.match(await t.$('.ux-summary').first().innerText(), /시험 대상/);
      await t.click('다음 단계 · 방문 조건');
      await t.review();
      assert.ok((await t.$('main').innerText()).includes(name));
      await t.recommend();
      await t.until(1);
      const record = JSON.parse(s.records[0]['원본 자료']);
      assert.equal(record.first.request.primary.business.item, item);
      assert.deepEqual(record.first.request.primary.products, [target]);
      assert.ok(s.records[0]['최초 추천 결과'].includes(company));
      assert.ok((await t.$('main').innerText()).includes(company));
      assert.deepEqual(await verifyRecord(record), []);
    },
    {width},
  ]),
  [
    '검색어와 확정 품목을 구별하고 업종을 변경하면 다시 확인합니다',
    async (s, t) => {
      await t.click('기업 정보 설정');
      const query = t.$('#item-query');
      await t.$('#sector').selectOption('S04');
      assert.ok(await t.$('[data-item]').count() <= 5);
      await query.fill('센서');
      await query.press('Enter');
      assert.ok(await query.evaluate(el => !el.validity.valid));
      await t.click('다음 품목');
      await t.click('이전 품목');
      await query.fill('LiDAR');
      await t.$('[data-item=P028]').click();
      await query.fill('배터리');
      assert.equal(await t.$('[data-item=P028]').count(), 0);
      await t.$('[data-item=P078]').click();
      await t.$('#sector').selectOption('S05');
      assert.equal(await query.inputValue(), '');
      await t.click('방문 목적 입력');
      assert.ok(await query.evaluate(el => !el.validity.valid));
      await query.fill('가상신소재XYZ');
      assert.equal(await t.$('[data-item]').count(), 0);
      await t.click('입력한 이름 사용');
      await t.click('방문 목적 입력');
      await t.click('기업 정보 설정');
      assert.equal(await query.inputValue(), '가상신소재XYZ');
      await t.click('다른 품목 선택');
      await t.click('아직 정해지지 않음');
      await query.press('Enter');
      await t.$('[name=goal-0]').first().waitFor();
      assert.equal(await t.$('main').getByText('가상신소재XYZ').count(), 0);
      assert.equal(s.posts, 0);
    },
    {width:320},
  ],
  [
    '직접 입력한 제품은 고객이 확인한 시험 대상만 적용하고 선택안 전송에서 원문을 제외합니다',
    async (s, t) => {
      await t.click('기업 정보 설정');
      const phrase = '차량용 센서 시제품 ABC';
      await t.$('#item-query').fill(phrase);
      await t.click('입력한 이름 사용');
      await t.click('방문 목적 입력');
      await t.$('[name=goal-0][value=verify]').check();
      const idea = t.$('[id="idea-0-관련-제품-vehicle-sensor"]');
      assert.equal(await idea.getAttribute('aria-pressed'), 'false');
      await idea.click();
      await t.click('다음 단계 · 방문 조건');
      await t.review();
      await t.recommend(false);
      assert.ok((await t.$('main').innerText()).includes('dSPACE'));
      await t.consentLater();
      await t.choose();
      await t.until(1);
      assert.ok(!JSON.stringify(s.records).includes(phrase));
      const record = JSON.parse(s.records[0]['원본 자료']);
      assert.equal(record.final.request.primary.business.item, 'unlisted');
      assert.deepEqual(record.final.request.primary.products, ['vehicle-sensor']);
      assert.deepEqual(await verifyRecord(record), []);
    },
  ],
  [
    '선택 동의 후 최초 추천과 변경된 최종안 두 건만 저장하고 계산 원본을 재검증합니다',
    async (s, t) => {
      await t.company('=한빛센서(가상)');
      await t.$('#visit-note').fill('물류센터 센서의 측정 범위를 비교합니다.');
      await t.purpose();
      await t.review();
      assert.equal(s.posts, 0);
      assert.ok(!(await t.$('#record-consent').isChecked()));
      assert.equal(await t.$('#record-investment,#record-news').count(), 0);
      assert.equal(await t.$('.record-opt details').evaluate(el => el.open), false);
      assert.match(await t.$('.record-opt label').innerText(), /\[선택\].*설문과 방문안/);
      assert.equal(await t.$('.record-opt summary').innerText(), '개인정보 수집·이용 안내');
      await t.$('#record-consent').scrollIntoViewIfNeeded();
      await t.page.screenshot({ path: 'artifacts/imweb/390-record-inline.png' });
      await t.$('.record-opt summary').click();
      const notice = await t.$('.record-opt').innerText();
      assert.ok(notice.includes(await t.page.locator('#bnp-ces-2027').getAttribute('data-retention')));
      assert.match(notice, /직접 작성한 문장/);
      for (const text of ['이용 목적', '수집 항목', '보유·이용 기간', '동의 거부·철회', '동의하지 않아도', '최초 추천', '선택안'])
        assert.ok(notice.includes(text), text);
      assert.equal(s.formLoads ?? 0, 0);
      assert.equal(await t.$('#record-consent').isChecked(), false);
      assert.ok(await t.$('body').evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      await t.page.screenshot({ path: 'artifacts/imweb/390-record-details.png', fullPage: true });
      await t.recommend();
      await t.until(1);
      await t.click('조건 수정');
      await t.review('2027-01-06');
      assert.ok(await t.$('#record-consent').isChecked());
      await t.recommend();
      assert.equal(s.posts, 1);
      await t.choose();
      await t.until(2);
      await t.$('.record-frame').waitFor({ state: 'detached' });
      await t.page.reload();
      await t.click('내 방문안');
      await t.$('.print-plan').waitFor({ state: 'attached' });
      assert.equal(s.posts, 2);
      const [a, b] = s.records;
      assert.equal(a['기록 번호'], b['기록 번호']);
      assert.deepEqual(
        s.records.map((r) => r['진행 단계']),
        ['추천 확인', '방문안 선택 · 최종안'],
      );
      assert.match(a['설문 내용'], /방문일 · .*1\/7/);
      assert.match(a['최초 추천 결과'], /먼저 표시한 안[\s\S]*\d{2}:\d{2}/);
      assert.equal(a['최초 추천 결과'], b['최초 추천 결과']);
      assert.ok(b['설문 내용'].startsWith(a['설문 내용']));
      assert.match(b['설문 내용'], /\[변경한 조건\][\s\S]*1\/6/);
      assert.match(b['최종 방문안'], /1\/6/);
      assert.equal(b['기업명'], "'=한빛센서(가상)");
      assert.doesNotMatch(b['활용 동의'], /투자|사업 안내/);
      for (const row of s.records) {
        assert.match(row['설문 내용'], /물류센터 센서/);
        assert.ok(names.every((key) => row[key].length <= 32000));
        assert.deepEqual(await verifyRecord(JSON.parse(row['원본 자료'])), []);
      }
      const raw = JSON.parse(b['원본 자료']);
      assert.ok(raw.first.request.visitContext.note);
      for (const edit of [
        (x) => delete x.first,
        (x) => delete x.final,
        (x) => delete x.final.request,
        (x) => x.first.shown.pop(),
        (x) => (x.first.shown[0].result.days = []),
        (x) => x.final.result.days[0].visits.reverse(),
        (x) => x.final.result.days[0].visits[0][1]++,
        (x) => x.final.result.price.knownLower++,
        (x) => (x.final.result.price.state = 'unconfirmed'),
        (x) => (x.final.result.review = true),
        (x) => (x.stage = '방문안 선택 · 검토안'),
        (x) => (x.final.result.plan = 'missing'),
      ]) {
        const invalid = structuredClone(raw);
        edit(invalid);
        assert.ok((await verifyRecord(invalid)).length, String(edit));
      }
      assert.ok((await verifyRecord({ version: raw.version })).length);
      assert.ok(
        (await verifyRecord({ schema: 2, version: raw.version, scope: 'survey', stage: '추천 확인' })).length,
      );
      await t.$('.step-toggle').click();
      await t.click('방문 목적');
      await t.clear();
      await t.begin();
      await t.purpose();
      await t.review();
      assert.ok(!(await t.$('#record-consent').isChecked()));
      await t.recommend();
      await t.until(3);
      assert.notEqual(s.records[2]['기록 번호'], b['기록 번호']);
      assert.equal(s.records[2]['기업명'], '시험 기업');
    },
    { width: 390 },
  ],
  [
    '미동의 시 목적 입력부터 최종 선택까지 전송이 없습니다',
    async (s, t) => {
      await t.purpose();
      await t.review();
      await t.recommend(false);
      await t.choose();
      await t.back();
      await t.$('#app').waitFor({ state: 'visible' });
      assert.equal(s.posts, 0);
      assert.equal(s.formLoads ?? 0, 0);
      assert.equal(await t.$('.record-frame').count(), 0);
    },
  ],
  [
    '실패·양식 변경·접근 거부는 표시하고 재시도 중복을 방지합니다',
    async (s, t) => {
      await t.purpose();
      await t.review();
      await t.recommend();
      await t.status('전달 여부');
      s.mode = 'missing';
      await t.click('다시 전달');
      await t.status('기록 양식');
      s.mode = 'denied';
      await t.click('다시 전달');
      await t.status('이용 승인');
      assert.equal(s.posts, 1);
      s.mode = 'ok';
      await t.page.reload();
      await t.status('이용 승인');
      await t.click('다시 전달');
      await t.until(1);
      assert.equal(s.posts, 2);
    },
    { mode: 'fail' },
  ],
  [
    '자동입력 방지를 완료하면 한 번만 접수됩니다',
    async (s, t) => {
      await t.purpose();
      await t.review();
      await t.recommend();
      await t.status('자동입력 방지 문자');
      const frame = t.frame.frameLocator('.record-captcha');
      assert.equal(s.records.length, 0);
      await frame.locator('#answer').fill('ok');
      await frame.locator('#native').click();
      await t.until(1);
      await t.$('.record-frame').waitFor({ state: 'detached' });
    },
    { mode: 'captcha' },
  ],
  [
    '입력 삭제 시 자동입력 방지 창과 기업명, 동의, 대기열까지 지웁니다',
    async (s, t) => {
      await t.company('가상기업 갑');
      await t.purpose();
      await t.review();
      await t.recommend();
      await t.status('자동입력 방지 문자');
      await t.click('방문 목적');
      await t.clear();
      assert.equal(await t.$('.record-frame').count(), 0);
      assert.ok(!(await t.stored()));
      assert.equal(s.records.length, 0);
      await t.page.reload();
      await t.$('#company').waitFor();
      assert.equal(s.posts, 1);
    },
    { mode: 'captcha' },
  ],
  [
    '같은 탭 회원 교체 후에는 이전 회원의 실패 기록도 복원하지 않습니다',
    async (s, t) => {
      await t.company('가상기업 갑');
      await t.purpose();
      await t.review();
      await t.recommend();
      await t.status('전달 여부');
      s.member = 'virtual-b';
      s.mode = 'ok';
      await t.page.reload();
      await t.$('#company').waitFor();
      assert.ok(!(await t.stored()));
      await t.begin();
      await t.purpose();
      await t.review();
      assert.ok(!(await t.$('#record-consent').isChecked()));
      await t.recommend();
      await t.until(1);
      assert.equal(s.records[0].writer, 'virtual-b');
      assert.equal(s.records[0]['기업명'], '시험 기업');
    },
    { mode: 'fail' },
  ],
  [
    '다른 탭 회원 교체 후 폼이 열리면 제출 전에 차단합니다',
    async (s, t) => {
      await t.purpose();
      await t.review();
      s.member = 'virtual-b';
      await t.recommend();
      await t.status('이용 승인');
      assert.equal(s.posts, 0);
    },
  ],
  [
    '입력폼을 여는 중 동의를 철회하면 전송이 없습니다',
    async (s, t) => {
      s.delay = new Promise((resolve) => {
        s.release = resolve;
      });
      await t.purpose();
      await t.review();
      await t.recommend();
      await t.$('.record-frame').waitFor({ state: 'attached' });
      await t.revoke();
      assert.ok(s.loading);
      assert.equal(await t.$('.record-frame').count(), 0);
      s.release();
      await t.page.waitForTimeout(350);
      await t.choose();
      assert.equal(s.posts, 0);
    },
  ],
  [
    '실패 후 철회하면 재방문·재시도에서도 전송하지 않습니다',
    async (s, t) => {
      await t.purpose();
      await t.review();
      await t.recommend();
      await t.status('전달 여부');
      await t.revoke();
      s.mode = 'ok';
      await t.page.reload();
      await t.click('내 방문안');
      await t.choose();
      assert.equal(s.posts, 1);
      assert.equal(s.records.length, 0);
    },
    { mode: 'fail' },
  ],
  [
    '철회 후 다시 동의하면 그 이후 선택만 별도 기록으로 남깁니다',
    async (s, t) => {
      await t.company('가상기업 갑');
      await t.$('#visit-note').fill('이전 목표 원문');
      await t.purpose();
      await t.review();
      await t.recommend();
      await t.until(1);
      await t.revoke();
      await t.consentLater();
      await t.choose();
      await t.until(2);
      const [first, choice] = s.records;
      assert.notEqual(first['기록 번호'], choice['기록 번호']);
      assert.doesNotMatch(JSON.stringify(choice), /가상기업 갑|이전 목표 원문|먼저 표시한 안/);
      const raw = JSON.parse(choice['원본 자료']);
      assert.equal(raw.scope, 'choice');
      assert.equal(raw.first, undefined);
      assert.deepEqual(await verifyRecord(raw), []);
    },
  ],
  [
    '회원이 빠르게 교체돼도 복귀 즉시 가리고 이전 자료를 지웁니다',
    async (s, t) => {
      await t.company('가상기업 갑');
      await t.back();
      await t.$('#app').waitFor({ state: 'visible' });
      s.member = 'virtual-b';
      await Promise.all([t.page.waitForNavigation(), t.back()]);
      await t.$('#company').waitFor();
      assert.ok(!(await t.stored()));
      assert.ok(!(await t.$('main').innerText()).includes('가상기업 갑'));
    },
  ],
  [
    '회원 확인이 실패하면 확인 전까지 이전 화면을 숨깁니다',
    async (s, t) => {
      await t.company('가상기업 갑');
      s.mode = 'unreadable';
      await t.back();
      await t.frame.getByText('다시 확인', { exact: true }).waitFor();
      assert.ok(!(await t.$('#app').isVisible()));
      s.mode = 'ok';
      await t.click('다시 확인');
      await t.$('#app').waitFor({ state: 'visible' });
      assert.ok(await t.stored());
    },
  ],
  [
    '로그아웃과 뒤로가기 복원에서 이전 내용을 남기지 않습니다',
    async (s, t) => {
      await t.company('가상기업 갑');
      assert.ok(await t.stored());
      await t.page.locator('#logout').click();
      await t.page.waitForURL(/logout/);
      assert.ok(!(await t.stored()));
      s.member = 'virtual-b';
      await t.page.goBack({ waitUntil: 'commit' });
      await t.$('#company').waitFor();
      assert.ok(!(await t.stored()));
      await t.begin();
      await t.company('가상기업 갑');
      await t.page.evaluate(() => {
        document.cookie = '_imweb_login_state=N';
      });
      await Promise.all([t.page.waitForNavigation(), t.back()]);
      assert.ok(!(await t.stored()));
    },
  ],
  [
    '소유자가 없는 자료는 복원하지 않습니다',
    async (s, t) => {
      await t.company('가상기업 갑');
      await t.page.evaluate(() => sessionStorage.removeItem('bnp.imweb.ces27.member'));
      await t.page.reload();
      await t.$('#company').waitFor();
      assert.ok(!(await t.stored()));
    },
  ],
  [
    '사업 분야 변경은 새 기록을 시작하며 회사명만 정정할 때는 방문안을 유지합니다',
    async (s, t) => {
      await t.company('가상기업 갑');
      await t.purpose();
      await t.review();
      await t.recommend();
      await t.until(1);
      await t.click('방문 목적');
      await t.company('가상기업 갑 정정');
      await t.click('추천 방문안');
      await t.choose();
      await t.until(2);
      assert.equal(s.records[0]['기록 번호'], s.records[1]['기록 번호']);
      assert.equal(s.records[1]['기업명'], '가상기업 갑 정정');
      await t.click('방문 목적');
      await t.click('기업 정보 설정');
      await t.$('#company').fill('가상기업 을');
      await t.$('#sector').selectOption('S04');
      await t.$('[data-item="P028"]').click();
      await t.click('방문 목적 입력');
      await t.purpose();
      await t.review('2027-01-06');
      assert.ok(!(await t.$('#record-consent').isChecked()));
      await t.recommend();
      await t.until(3);
      assert.notEqual(s.records[0]['기록 번호'], s.records[2]['기록 번호']);
      assert.doesNotMatch(JSON.stringify(s.records[2]), /가상기업 갑/);
      assert.match(s.records[2]['설문 내용'], /가상기업 을/);
    },
  ],
  [
    '개인 일정 작성 도중 목적을 수정해도 조건 단계로 복귀할 수 있습니다',
    async (s, t) => {
      await t.purpose();
      await t.$('[name=days][value="2027-01-07"]').check();
      await t.click('시간 비워 두기');
      await t.$('#hold-start-0').fill('11:00');
      await t.click('방문 목적 수정');
      await t.click('다음 단계 · 방문 조건');
      assert.equal(await t.$('#hold-start-0').inputValue(), '11:00');
      await t.$('[name=held][value=none]').check();
      await t.click('입력 내용 확인');
      assert.ok(await t.$('#hold-end-0').evaluate((el) => el.validity.valueMissing));
      await t.$('#hold-end-0').fill('10:00');
      await t.click('입력 내용 확인');
      assert.match(await t.$('.ux-error').innerText(), /기존 일정/);
      await t.$('#hold-end-0').fill('12:00');
      await t.click('입력 내용 확인');
      await t.$('#record-consent').waitFor();
      assert.equal(s.posts, 0);
    },
  ],
  [
    '미확인 보유권의 검토안을 최종안으로 기록하지 않습니다',
    async (s, t) => {
      await t.purpose();
      await t.review('2027-01-07', 'unknown');
      await t.recommend();
      await t.until(1);
      await t.choose();
      await t.until(2);
      const item = s.records[1];
      assert.equal(item['진행 단계'], '방문안 선택 · 검토안');
      const raw = JSON.parse(item['원본 자료']);
      assert.ok(raw.final.result.review);
      assert.deepEqual(await verifyRecord(raw), []);
      raw.stage = '방문안 선택 · 최종안';
      assert.ok((await verifyRecord(raw)).length);
    },
  ],
  [
    '기록에 처음 동의한 시점이 추천 후라면 이전 설문은 전송하지 않습니다',
    async (s, t) => {
      await t.$('#visit-note').fill('미동의 본문');
      await t.purpose();
      await t.review();
      await t.recommend(false);
      await t.consentLater();
      assert.equal(s.posts, 0);
      await t.choose();
      await t.until(1);
      assert.doesNotMatch(JSON.stringify(s.records), /미동의 본문/);
      assert.equal(s.records[0]['최초 추천 결과'], '미전달');
      assert.deepEqual(await verifyRecord(JSON.parse(s.records[0]['원본 자료'])), []);
    },
  ],
  [
    '기록 저장 공간이 부족해도 추천과 선택을 계속할 수 있습니다',
    async (s, t) => {
      await t.purpose();
      await t.review();
      await t.$('body').evaluate(() => {
        const save = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (key.endsWith('.record')) throw new DOMException('full', 'QuotaExceededError');
          return save.call(this, key, value);
        };
      });
      await t.recommend();
      await t.status('저장 공간');
      await t.choose();
      assert.equal(s.posts, 0);
    },
  ],
  [
    '다른 창 전환 뒤 위젯 화면을 직접 눌러 복귀해도 잠금이 풀립니다',
    async (s, t) => {
      await t.company('가상기업 갑');
      await t.page.evaluate(() => {
        const orig = document.hasFocus.bind(document);
        document.hasFocus = () => false;
        window.dispatchEvent(new Event('blur'));
        document.hasFocus = orig;
      });
      await t.$('#app').waitFor({ state: 'hidden' });
      await t.page.mouse.click(640, 300);
      await t.$('#app').waitFor({ state: 'visible' });
      assert.ok(await t.stored());
    },
  ],
  [
    '실제 뒤로 가기를 반복해도 확인 후에만 열리고, 통신 오류는 다시 확인할 수 있습니다',
    async (s, t) => {
      await t.company('가상기업 갑');
      const visible = () => t.page.waitForFunction(() =>
        document.querySelector('iframe')?.contentDocument?.getElementById('app')?.hidden === false);
      for (let i = 0; i < 2; i++) {
        await restore(s, t.page);
        await visible();
        assert.ok(await t.stored());
      }
      s.mode = 'unreadable';
      await restore(s, t.page);
      await t.page.waitForFunction(() =>
        document.querySelector('iframe')?.contentDocument?.body.innerText.includes('다시 확인'));
      s.mode = 'ok';
      await t.page.evaluate(() => document.querySelector('iframe').contentDocument.querySelector('body > [role=status] button').click());
      await visible();
      assert.ok(await t.stored());
      assert.equal(s.formLoads ?? 0, 0);
    },
  ],
  ...['unauthorized', 'forbidden', 'guest', 'changed', 'revoked', 'decoy'].map((mode, i) => [
    '뒤로 가기 복원 중 이전 자료 삭제 · ' + ['401', '403', '로그아웃', '회원 변경', '동일 회원의 200 접근 제한', '주석과 data-id만 있는 제한 화면'][i],
    async (s, t) => {
      await t.company('가상기업 갑');
      assert.ok(await t.stored());
      s.mode = mode;
      if (mode === 'guest' || mode === 'changed') s.member = mode === 'guest' ? '' : 'virtual-b';
      await restore(s, t.page);
      await t.page.waitForFunction(() => document.getElementById('denied') ||
        (!window.restores && document.querySelector('iframe')?.contentDocument?.querySelector('#app h1')));
      assert.ok(!(await t.stored()));
      assert.equal(s.posts, 0);
    },
  ]),
  [
    '제출 직후 응답 대기 중 창을 전환하거나 새로고침해도 자동으로 중복 제출하지 않습니다',
    async (s, t) => {
      s.holdReply = new Promise(resolve => { s.release = resolve; });
      await t.purpose();
      await t.review();
      await t.recommend();
      await t.until(1);
      await t.back();
      await t.status('전달 여부');
      s.release();
      await t.page.reload();
      await t.status('전달 여부');
      assert.equal(await t.$('.record-frame').count(), 0);
      assert.equal(s.posts, 1);
    },
  ],
  [
    '복귀 확인에서 로그인 이동이나 접근 거부 응답이면 이전 자료를 지우고 다시 엽니다',
    async (s, t) => {
      await t.company('가상기업 갑');
      assert.ok(await t.stored());
      s.mode = 'redirect';
      await Promise.all([t.page.waitForURL(/\/login$/), t.back()]);
      assert.ok(!(await t.stored()));
    },
  ],
  [
    '추천 후 선택 동의 상태에서 조건을 다시 확인해도 선택 동의가 유지됩니다',
    async (s, t) => {
      await t.company('가상기업 갑');
      await t.$('#visit-note').fill('미동의 메모');
      await t.purpose();
      await t.review();
      await t.recommend(false);
      await t.consentLater();
      await t.click('조건 수정');
      await t.review('2027-01-06');
      assert.ok(!(await t.$('#record-consent').isChecked()));
      assert.match(await t.$('#record-scope').innerText(), /선택한 방문안과 계산 조건만/);
      await t.recommend(false);
      assert.equal(s.posts, 0);
      await t.choose();
      await t.until(1);
      assert.doesNotMatch(JSON.stringify(s.records), /가상기업 갑|미동의 메모/);
      assert.match(s.records[0]['최종 방문안'], /1\/6/);
      assert.deepEqual(await verifyRecord(JSON.parse(s.records[0]['원본 자료'])), []);
    },
  ],
  [
    '입력 확인에서 동의란을 해제했다가 다시 선택해도 최초 추천과 기록 번호를 유지합니다',
    async (s, t) => {
      await t.purpose();
      await t.review();
      await t.recommend();
      await t.until(1);
      await t.click('조건 수정');
      await t.review('2027-01-06');
      await t.$('#record-consent').uncheck();
      assert.match(await t.$('#record-scope').innerText(), /다시 계산하면/);
      await t.$('#record-consent').check();
      assert.ok(!(await t.$('#record-scope').isVisible()));
      await t.recommend();
      await t.choose();
      await t.until(2);
      assert.equal(s.records[0]['기록 번호'], s.records[1]['기록 번호']);
      assert.deepEqual(
        s.records.map((r) => r['진행 단계']),
        ['추천 확인', '방문안 선택 · 최종안'],
      );
      await t.click('방문 조건');
      await t.click('입력 내용 확인');
      await t.$('#record-consent').uncheck();
      await t.recommend(false);
      await t.choose();
      await t.page.waitForTimeout(250);
      assert.equal(s.records.length, 2);
    },
  ],
  [
    '입력폼을 불러오는 중 잠깐 다른 창으로 이동했다 돌아오면 같은 회원 확인 후 전달을 이어갑니다',
    async (s, t) => {
      await t.purpose();
      await t.review();
      await t.recommend();
      await t.until(1);
      s.delay = new Promise((resolve) => {
        s.release = resolve;
      });
      await t.choose();
      await t.$('.record-frame').waitFor({ state: 'attached' });
      await t.page.evaluate(() => {
        const orig = document.hasFocus.bind(document);
        document.hasFocus = () => false;
        window.dispatchEvent(new Event('blur'));
        document.hasFocus = orig;
      });
      await t.$('#app').waitFor({ state: 'hidden' });
      s.release();
      s.delay = undefined;
      await t.page.mouse.click(640, 300);
      await t.$('#app').waitFor({ state: 'visible' });
      await t.until(2);
      assert.equal(s.posts, 2);
      assert.equal(await t.$('.record-status [role=alert]').count(), 0);
    },
  ],
  [
    '전달에 실패한 방문안을 다시 선택하면 전달을 재시도합니다',
    async (s, t) => {
      await t.purpose();
      await t.review();
      await t.recommend();
      await t.until(1);
      s.mode = 'fail';
      await t.choose();
      await t.status('전달 여부');
      s.mode = 'ok';
      await t.click('패스 비교로 돌아가기');
      await t.choose();
      await t.until(2);
      assert.equal(await t.$('.record-status [role=alert]').count(), 0);
    },
  ],
  [
    '방문지 수정에서 제외한 부스는 방문 조건의 꼭 방문할 곳 검색에 나오지 않습니다',
    async (s, t) => {
      await t.purpose();
      await t.review();
      await t.recommend(false);
      await t.click('기업·활동 수정');
      await t.$('input[type=search]').fill('dSPACE');
      await t.$('#pick-booth-dspace').selectOption('out');
      await t.click('방문안 다시 계산');
      await t.$('.pc-stop').first().waitFor();
      await t.click('조건 수정');
      await t.$('#must-search').fill('dSPACE');
      assert.equal(await t.$('.must-options button').count(), 0);
    },
  ],
  [
    '단답형 필드에 유형 표시가 없고 응답이 문자열 JSON이어도 전달 완료로 처리합니다',
    async (s, t) => {
      await t.purpose();
      await t.review();
      await t.recommend();
      await t.until(1);
      await t.$('.record-frame').waitFor({ state: 'detached' });
      assert.ok(names.every(name => s.records[0][name]));
      assert.equal(await t.$('.record-status [role=alert]').count(), 0);
    },
    { mode: 'text-json', shortFields: true },
  ],
  [
    '기록 경로 대소문자가 달라지거나 위젯 id 따옴표가 생략돼도 정상 확인하고 전달합니다',
    async (s, t) => {
      await t.purpose();
      await t.review();
      await t.page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
        Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await t.$('#record-consent').waitFor({ state: 'visible' });
      await t.recommend();
      await t.until(1);
      await t.$('.record-frame').waitFor({ state: 'detached' });
      assert.equal(await t.$('.record-status [role=alert]').count(), 0);
    },
    { unquotedId: true, recordRedirect: recordPath.toUpperCase() + '/' },
  ],
  ...[{ member: '' }, { member: null }, { widget: configured.replace(/ data-record="[^"]*"/, '') }].map(
    (options, i) => [
      ['비회원', '회원 미확인', '기록 미설정'][i] + '은 동의 요청과 제출을 생략합니다',
      async (s, t) => {
        if (!s.member) {
          assert.equal(await t.$('#company, #record-consent, [name=goal-0]').count(), 0);
          assert.equal(s.formLoads ?? 0, 0);
          assert.equal(s.posts, 0);
          return;
        }
        await t.purpose();
        await t.review();
        assert.equal(await t.$('#record-consent').count(), 0);
        await t.recommend(false);
        assert.equal(s.posts, 0);
      },
      options,
    ],
  ),
];

let failed = 0;
try {
  const queue = [...cases];
  await Promise.all(
    [0, 1].map(async () => {
      while (queue.length) {
        const entry = queue.shift();
        try {
          await run(...entry);
        } catch (error) {
          failed++;
          console.error(
            '실패 · ' + entry[0],
            error.name,
            error.stack?.match(/imweb-record-flow.mjs:\d+/g)?.slice(0, 3),
          );
        }
      }
    }),
  );
} finally {
  await browser.close();
}
console.log(cases.length - failed + '/' + cases.length);
process.exitCode = failed ? 1 : 0;
