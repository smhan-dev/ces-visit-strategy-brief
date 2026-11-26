import { BRAND, DATA_VERIFIED_AT } from '../config.js';
import { SAMPLE_DATASET } from '../data/sample.js';
import { appHref } from '../base.js';
import { h } from './dom.js';

export function productTitle(): string {
  return BRAND.productName;
}

const STEPS: [string, string][] = [
  ['/brief', '방문 조건'],
  ['/booths', '부스 선택'],
  ['/routes', '일정 비교'],
];

/**
 * 헤더의 세 역할을 분리한다.
 * - 발행 주체: BLT & Partners 텍스트 워드마크(공식 로고 파일이 저장소에 없어 기존 워드마크를 쓴다). 홈 링크.
 * - 도구명: CES 2027 방문 전략. 넓은 화면은 워드마크 아래 작은 줄, 좁은 화면은 워드마크와 한 줄.
 * - 탐색: 순서 목록(ol)으로 된 세 화면. 브리프 안의 1·2·3단계 번호와 겹치지 않도록 숫자는 붙이지 않는다.
 *   모바일에서는 둘째 줄로 내려 제목을 밀어내지 않는다.
 */
export function layout(path: string, content: Node): Node {
  const onDark = path === '/';
  return h(
    'div',
    { class: 'shell' },
    h('a', { class: 'skip-link', href: '#main' }, '본문 바로가기'),
    h(
      'header',
      { class: `site-header${onDark ? ' on-ink' : ''}` },
      h(
        'div',
        { class: 'wrap header-inner' },
        h(
          'a',
          // 접근 가능한 이름은 이전과 같게 유지한다(가칭 표기 포함). 화면에서 ‘가칭’은 바닥글로 옮겼다.
          { class: 'brand', href: appHref('/'), 'data-link': true, 'aria-label': `${BRAND.operatorName} ${BRAND.productName}${BRAND.productNameNote ? ` (${BRAND.productNameNote})` : ''} 처음으로` },
          h('span', { class: 'wordmark' }, BRAND.operatorName),
          h('span', { class: 'product' }, BRAND.productName),
        ),
        h(
          'nav',
          { class: 'site-nav no-print', 'aria-label': '진행 단계' },
          h(
            'ol',
            null,
            STEPS.map(([href, label]) =>
              h('li', null, h('a', { href: appHref(href), 'data-link': true, 'aria-current': path === href ? 'page' : null }, label)),
            ),
          ),
        ),
      ),
    ),
    h('main', { id: 'main' }, content),
    h(
      'footer',
      { class: 'site-footer no-print' },
      h(
        'div',
        { class: 'wrap footer-inner' },
        h('p', null, `${BRAND.operatorName}가 운영하는 출장 검토 도구입니다. CES·CTA의 공식 서비스가 아니며 전시사 소개·미팅·투자를 약속하지 않습니다.`),
        h(
          'p',
          null,
          `${SAMPLE_DATASET.label} · 데이터 확인일 ${DATA_VERIFIED_AT} · 입력은 이 탭의 sessionStorage에만 저장됩니다.`,
          BRAND.productNameNote ? ` ‘${BRAND.productName}’는 ${BRAND.productNameNote}입니다.` : '',
        ),
      ),
    ),
  );
}
