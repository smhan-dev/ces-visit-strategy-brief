// The operator supplies an authorized test recipient. Never print codes, cookies, or response bodies.
const [origin, email] = process.argv.slice(2);
if (!URL.canParse(origin) || new URL(origin).origin !== origin || !origin.startsWith('https://') ||
    !email || /[\s,;<>]/.test(email) || email.split('@').length !== 2) {
  console.error('사용법: node scripts/check-public-login.mjs <운영 HTTPS 주소> <수신을 승인한 시험 이메일>');
  process.exitCode = 2;
} else {
  let step = '운영 주소 상태 확인';
  try {
    const check = async (path, options) => {
      const response = await fetch(origin + '/api/v1' + path, {
        ...options, redirect: 'error', signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw Error(String(response.status));
      return response.json();
    };
    if ((await check('/health')).ready !== true) throw Error('response');
    step = '고객 인증번호 발송 접수';
    const result = await check('/auth/otp', {method:'POST', headers: {
      Origin: origin, 'Content-Type':'application/json',
    }, body: JSON.stringify({ portal:'customer', email })});
    if (typeof result.challengeId !== 'string') throw Error('response');
    console.log('운영 주소 확인과 발송 접수 성공. 시험 수신함을 확인한 뒤 신청 화면에서 새 인증번호로 로그인을 검증하십시오.');
  } catch (err) {
    const status = /^\d{3}$/.test(err.message) ? ' · HTTP ' + err.message : '';
    console.error(step + ' 실패' + status);
    process.exitCode = 1;
  }
}
