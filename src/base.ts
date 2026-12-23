/**
 * 배포 기준 경로. main.js가 {기준 경로}assets/js/ 아래에 있으므로 스크립트 위치에서 거꾸로 계산한다.
 * 도메인 루트(/)와 하위 경로(예: GitHub Pages 프로젝트 사이트 /저장소이름/) 모두 별도 설정 없이 동작한다.
 */
declare const __IMWEB__: boolean;
export const imweb = typeof __IMWEB__ !== 'undefined' && __IMWEB__;

export const BASE_PATH: string = (() => {
  try {
    return new URL('../../', import.meta.url).pathname;
  } catch {
    return '/';
  }
})();

/** 앱 경로(/brief) → 실제 링크 주소({기준 경로}brief) */
export function appHref(path: string): string {
  if (imweb) return '#' + path;
  return BASE_PATH + path.replace(/^\/+/, '');
}

/** 실제 주소 경로 → 앱 경로. 기준 경로 밖이면 그대로 돌려 ‘없는 화면’으로 처리된다. */
export function toAppPath(pathname: string): string {
  if (pathname.startsWith(BASE_PATH)) return '/' + pathname.slice(BASE_PATH.length);
  if (pathname + '/' === BASE_PATH) return '/';
  return pathname;
}
