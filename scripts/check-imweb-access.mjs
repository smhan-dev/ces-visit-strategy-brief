// Inspect only the unauthenticated response to operator-supplied public menu URLs.
// An absent marker does not prove server-side access control.
const urls = process.argv.slice(2);
if (!urls.length) {
  console.error('확인할 메뉴 주소를 입력하십시오.');
  process.exit(2);
}
let exposed = false;
let unknown = false;
for (const [i, raw] of urls.entries()) {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw Error();
    const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
    const html = await response.text();
    const found = [
      html.includes('bnp-ces-2027') && '방문 계획 위젯',
      html.includes('최초 추천 결과') && '기록 양식',
    ].filter(Boolean);
    exposed ||= found.length > 0;
    const inconclusive =
      (!response.ok && ![401, 403].includes(response.status)) || new URL(response.url).origin !== url.origin;
    unknown ||= inconclusive;
    console.log(
      '메뉴',
      i + 1,
      '· HTTP',
      response.status,
      '·',
      found.length
        ? '비회원 응답에 포함된 항목 · ' + found.join(', ')
        : inconclusive
          ? '확인 불가'
          : '검사한 문구가 없습니다.',
    );
  } catch {
    unknown = true;
    console.error('메뉴', i + 1, '· 공개 HTTPS 주소와 연결 상태를 확인하십시오.');
  }
}
console.log('비회원 응답만 검사했습니다. 회원 상태별 페이지 접근과 제출 권한은 별도로 확인하십시오.');
process.exitCode = exposed ? 1 : unknown ? 2 : 0;
