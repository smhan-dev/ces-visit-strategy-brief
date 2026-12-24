// Loopback-only simulation of Imweb menu and form permissions, never a production auth service.
// The two fixed personas and review buttons exist only here, not in either widget.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const formNames = ['기록 번호','진행 단계','기업명','회원 참고값','활용 동의','설문 내용','최초 추천 결과','최종 방문안','원본 자료'];
function recordPage() {
  const fields = formNames.map(label => `<div class="form-group"><label>${label}</label><textarea></textarea></div>`).join('');
  return `<form id="addFormTrial">${fields}</form><script>
    let listener;
    window.jQuery = () => ({ajaxComplete: fn => listener = fn});
    window.SITE_FORM = {submit() {
      // Do not send the form body. Count only simulated submissions accepted by the test host.
      fetch('/__trial/record', {method:'POST'}).then(r =>
        listener({}, {responseJSON:{msg:r.ok?'SUCCESS':'DENIED'}}, {url:'/ajax/form_add.cm'}));
    }};
  </script>`;
}
function action(id, text) {
  return `<form method="post" action="/__trial/${id}"><button>${text}</button></form>`;
}
export async function preview() {
  const load = file => readFileSync('artifacts/imweb/' + file, 'utf8');
  const menus = JSON.parse(load('menus.json'));
  const intro = load('intro-widget.txt');
  const planner = load('planner-widget.txt');
  const members = { A: 'new', B: 'new' };
  const counts = { forms: 0, records: 0 };
  let base;
  const server = createServer((req, res) => {
    const path = req.url.split('?')[0];
    const deny = code => res.writeHead(code).end();
    if ('http://' + req.headers.host !== base) return deny(403);
    const who = req.headers.cookie?.match(/(?:^|; )ces_trial=([AB])(?:;|$)/)?.[1];
    const approved = !!who && members[who] === 'approved';
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','same-origin');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; form-action 'self'; frame-ancestors 'self'; img-src 'self' data: blob:; object-src 'none'");
    const redirect = url => res.writeHead(303,{Location:url}).end();
    if (req.method === 'POST') {
      if (req.headers.origin !== base) return deny(403);
      if (path === '/__trial/record') {
        if (!approved || !menus.record) return deny(403);
        counts.records++;
        return res.end('OK');
      }
      if (['/__trial/A','/__trial/B','/__trial/out'].includes(path)) {
        const uid = path.endsWith('/out') ? '' : path.at(-1);
        res.setHeader('Set-Cookie', 'ces_trial='+uid+'; HttpOnly; SameSite=Strict; Path=/');
        return redirect(uid ? menus.apply : menus.intro);
      }
      if (!who) return deny(401);
      if (path === '/__trial/apply' && ['new','revoked'].includes(members[who])) members[who] = 'pending';
      else if (path === '/__trial/approve' && members[who] === 'pending') members[who] = 'approved';
      else if (path === '/__trial/revoke' && approved) members[who] = 'revoked';
      else return deny(403);
      return redirect(menus.apply);
    }
    if (req.method !== 'GET') return deny(405);
    const data = Buffer.from(JSON.stringify({MEMBER_UID:who || '', IS_GUEST:!who})).toString('base64');
    const top = `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
      <title>CES 2027 · 아임웹 흐름 검수</title><style>
      body{margin:0;font:16px/1.6 system-ui;color:#161616}nav{background:#f6f6f4;padding:6px 4%;font-size:13px;display:flex;align-items:center;gap:12px;flex-wrap:wrap}
      nav a,a{color:inherit}main{max-width:680px;margin:8vh auto;padding:0 6%;word-break:keep-all}main h1{line-height:1.25}
      button{font:inherit;cursor:pointer;border:none}main button,main a{display:inline-block;padding:10px 18px;background:#ff692e;color:#111;text-decoration:none;font-weight:600;margin:6px 0}
      nav button{background:none;text-decoration:underline;padding:0}main small{display:block;color:#666;margin:20px 0}form{margin:0}
      @media print{nav{display:none}}</style><script>Object.assign(window,JSON.parse(atob('${data}')))</script>
      <body><nav>로컬 검수 · ${who ? '가상 회원 '+who : '비회원'} · 실제 접수 없음
      <a href="${menus.intro}">소개</a><a href="${menus.apply}">신청 상태</a>${who?action('out','로그아웃'):''}</nav>`;
    const screen = (title, body, status=200) => res.writeHead(status).end(top+`<main><h1>${title}</h1>${body}</main>`);
    if (path === '/') return redirect(menus.intro);
    if (path === menus.intro) return res.end(top+intro);
    if (path === menus.apply) {
      if (!who) return screen('BNP 회원 로그인','<p>시험할 가상 회원을 선택하십시오.</p>'+action('A','가상 회원 A 로그인')+action('B','가상 회원 B 로그인'));
      if (members[who] === 'pending') return screen('BNP 승인 대기','<p>담당자 검토 후 방문 계획을 이용할 수 있습니다.</p><small>아래 버튼은 로컬에서 담당자 승인을 재현합니다.</small>'+action('approve','시험 승인'));
      if (approved) return screen('승인 완료',`<a href="${menus.planner}">방문 계획 열기</a><small>검수용 담당자 기능</small>`+action('revoke','시험 승인 철회'));
      return screen(members[who] === 'revoked' ? '승인 철회' : 'CES 참관 신청',
        `<p>가상기업 ${who} · 가상 신청자 ${who} · ${who}@example.org</p><small>아임웹 신청서를 가상 자료로 대체합니다. 실제 고객 정보는 입력하지 마십시오.</small>`+action('apply','가상 신청 접수'));
    }
    if (path === menus.planner || path === menus.record) {
      if (!approved) return screen('CES 이용 승인이 필요합니다',`<a href="${menus.apply}">신청 및 승인 확인</a>`,who?403:401);
      if (path === menus.planner) return res.end(top+planner);
      counts.forms++;
      return res.end(top+recordPage());
    }
    return deny(404);
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  base = 'http://127.0.0.1:'+server.address().port;
  return { base, menus, counts, close: () => server.close() };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {base,menus} = await preview();
  console.log('로컬 전용 · 가상 회원 A/B · 서버 종료 시 초기화됩니다.',base+menus.intro);
}
