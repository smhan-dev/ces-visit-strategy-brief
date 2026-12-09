import { BRAND } from '../config.js';
import { CES_DATASET } from '../events/ces2027/program.js';
import { isLocalDemo } from './consultation.js';
import { appHref } from '../base.js';
import { h } from './dom.js';

export function productTitle(): string {
  return BRAND.productName;
}

const STEPS: [string, string][] = [
  ['/brief', '방문 조건'],
  ['/booths', '기업·활동'],
  ['/compare', '패스 비교'],
  ['/plan', '최종 방문안'],
];

/**
 * 헤더의 세 역할을 분리한다.
 * - 발행 주체: BLT & Partners 텍스트 워드마크(공식 로고 파일이 저장소에 없어 기존 워드마크를 쓴다). 홈 링크.
 * - 도구명: CES 2027 방문 전략. 넓은 화면은 워드마크 아래 작은 줄, 좁은 화면은 워드마크와 한 줄.
 * - 탐색: 순서 목록(ol)으로 된 세 화면. 브리프 안의 1·2·3단계 번호와 겹치지 않도록 숫자는 붙이지 않는다.
 *   모바일에서는 둘째 줄로 내려 제목을 밀어내지 않는다.
 */
export function layout(path: string, content: Node): Node {
  const intro = path === '/' || path === '/apply';
  const operator = path === '/operator';
  const navItems: [string,string][] = operator ? [['/operator','운영자 대시보드'], ['/','고객 화면']] : STEPS;
  const onDark = intro || operator;
  return h(
    'div',
    { class: 'shell' },
    h('a', { class: 'skip-link', href: '#main' }, '본문 바로가기'),
    h(
      'header',
      { class: `site-header${intro ? ' intro-header' : ''}${onDark ? ' on-ink' : ''}` },
      h(
        'div',
        { class: 'wrap header-inner' },
        h(
          'a',
          // 접근 가능한 이름은 이전과 같게 유지한다(가칭 표기 포함). 화면에서 ‘가칭’은 바닥글로 옮겼다.
          { class: 'brand', href: appHref('/'), 'data-link': true, 'aria-label': `${BRAND.operatorName} ${BRAND.productName}${BRAND.productNameNote ? ` (${BRAND.productNameNote})` : ''} 처음으로` },
          h('span', { class: 'wordmark' }, BRAND.operatorName),
          h('span', { class: 'product' }, operator ? 'CES 운영자 미리보기' : BRAND.productName),
        ),
        intro ? null : h(
          'nav',
          { class: 'site-nav no-print', 'aria-label': operator ? '운영 메뉴' : '진행 단계' },
          h(
            'ol',
            null,
            navItems.map(([href, label]) =>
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
        path === '/apply' ? null : h('div', {class:'foot-links'}, h('a',{href:appHref('/program'),'data-link':true},'CES 전체 일정 보기'), h('a',{href:appHref('/tour'),'data-link':true},'부스·발표 동선 예시'), h('a',{href:'https://bnp.ac/'},'BLT & Partners 홈페이지 ↗'), onDark && !operator && isLocalDemo() ? h('button',{
          type:'button',class:'mobile-preview',onclick:() => window.open(appHref('/'),'_blank','popup,width=390,height=844,noopener'),
        },'모바일 크기로 처음부터 보기') : null, isLocalDemo() ? h('a',{href:appHref('/operator'),'data-link':true},'운영자 미리보기') : null),
        h('p', null, `${BRAND.operatorName} · CES 비즈니스 방문 계획 서비스. CES·CTA와 독립적으로 운영합니다.`),
        h(
          'p',
          null,
          `${CES_DATASET.label} · 일정 자료 확인일 ${CES_DATASET.verifiedAt} · 입력 내용은 현재 브라우저 탭에 임시 저장됩니다.`,
          BRAND.productNameNote ? ` ‘${BRAND.productName}’ 명칭은 ${BRAND.productNameNote}입니다.` : '',
        ),
      ),
    ),
  );
}
