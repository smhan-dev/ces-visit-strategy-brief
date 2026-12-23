// Records rely on Imweb's page scripts, which are not a published interface. Read the public files and
// report a change before customers meet it. Read-only: nothing is submitted.
// Usage: node scripts/check-imweb-form.mjs https://bnpvc.com
import { createHash } from 'node:crypto';

// Last version checked with scripts/imweb-record-flow.mjs and IMWEB_FORM_SCRIPTS.
const verified = '0ad9164f5b4fcdb2';
try {
  const url = new URL(process.argv[2] ?? 'https://bnpvc.com');
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw Error();
  const origin = url.origin;
  const text = async (path) => {
    const response = await fetch(origin + path, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(path + ' HTTP ' + response.status);
    return response.text();
  };
  const page = await text('/');
  const script = await text('/js/site_form.js');
  let globals = {};
  for (const [, encoded] of page.matchAll(/atob\('([\w+/=]+)'\)/g)) {
    try {
      globals = { ...globals, ...JSON.parse(atob(encoded)) };
    } catch {
      /* Other encoded values are irrelevant. */
    }
  }
  const checks = {
    '회원 식별값': typeof globals.MEMBER_UID === 'string',
    '로그인 상태 확인': page.includes('_imweb_login_state'),
    '로그아웃 주소': page.includes('/logout.cm'),
    '제출 함수': /\bsubmit\s*:\s*function\s*\(\s*widget_code/.test(script),
    '제출 주소': script.includes('/ajax/form_add.cm'),
    '완료 응답': /msg\s*==\s*'SUCCESS'/.test(script),
    '자동입력 방지 응답': script.includes('captcha_required'),
  };
  for (const [name, ok] of Object.entries(checks)) console.log((ok ? '확인 · ' : '변경됨 · ') + name);
  const hash = createHash('sha256').update(script.replaceAll('\r\n', '\n')).digest('hex').slice(0, 16);
  const failed = Object.values(checks).includes(false);
  if (failed)
    console.log(
      '기록 전달이 중단될 수 있습니다. 시험 회원으로 확인하고, 필요하면 위젯 첫 줄의 data-record 항목을 지워 기록을 멈추십시오.',
    );
  else if (hash !== verified)
    console.log(
      '아임웹 제출 스크립트가 바뀌었습니다(' + hash + '). 시험 회원으로 기록 전달을 한 번 확인하십시오.',
    );
  else console.log('전달받은 제출 스크립트 기준과 일치합니다. 실제 접수 여부는 별도 확인이 필요합니다.');
  process.exitCode = failed || hash !== verified ? 1 : 0;
} catch {
  console.error('공개 HTTPS 주소와 연결 상태를 확인하십시오.');
  process.exitCode = 2;
}
