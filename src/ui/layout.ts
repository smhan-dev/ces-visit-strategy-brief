import { recordControls } from '../imweb/record.js';
import { serverMode } from '../api/client.js';
import { compactNavigation } from './phone.js';
import { BRAND } from '../config.js';
import { cesIntroduction } from '../events/ces2027/introduction.js';
import { CES_DATASET } from '../events/ces2027/program.js';
import { isSubmitted, setStep } from '../store.js';
import { savedPlan } from './selection.js';
import { plannerProfile } from './consultation.js';
import { appHref, imweb } from '../base.js';
import { h } from './dom.js';
import { sourceLink } from './links.js';

export function productTitle(): string {
  return BRAND.productName;
}

const journey = [
  ['/brief', '방문 조건'],
  ['/purpose', '방문 목적'],
  ['/recommend', '추천 방문안'],
  ['/compare', '패스 비교'],
  ['/plan', '최종 방문안'],
] as const;

export function plannerSteps(
  path: string,
  form?: { step: number; goTo: (n: 1 | 2) => void },
  planLabel?: string,
) {
  const structured = !!plannerProfile();
  const submitted = isSubmitted();
  const steps = structured ? [journey[1],journey[0],...journey.slice(2)] : journey;
  const active = form
    ? [2, 1, 3].indexOf(form.step)
    : path === '/booths' || path === '/routes'
      ? 2
      : steps.findIndex(([href]) => href === (path==='/review'?'/brief':path));
  return steps.map(([href, stepLabel], i) => {
    const label = path === '/review' && href === '/brief' ? '입력 확인'
      : href === '/plan' && planLabel ? planLabel : stepLabel;
    const current = i === active;
    const section = i === 0 ? 2 : 1;
    const locked = !submitted && (i >= 2 || (i === 1 && active === 0));
    let control: HTMLElement;
    const editingVisits = i === 2 && (form?.step === 3 || path === '/booths' || path === '/routes');
    if ((current && !editingVisits) || locked) {
      control = h('span', { class: 'step-btn' }, label);
    } else if (form && i < 2) {
      control = h('button', { class: 'step-btn', type: 'button', onclick: () => form.goTo(section) }, label);
    } else {
      const legacyStep = !structured && i < 2;
      control = h(
        'a',
        {
          class: 'step-btn',
          href: appHref(legacyStep ? '/brief' : href),
          'data-link': true,
          onclick: legacyStep ? () => setStep(section) : undefined,
        },
        label,
      );
    }
    return h(
      'li',
      { class: current ? 'step current' : 'step', 'aria-current': current ? 'step' : null },
      control,
    );
  });
}

function footer(path: string) {
  const record = imweb ? recordControls(path) : null;
  const { links, photo } = cesIntroduction;
  const showLinks = path !== '/apply' && !path.startsWith('/operator');
  return h(
    'footer',
    { class: 'site-footer no-print' },
    record?.alert,
    h(
      'div',
      { class: 'wrap footer-inner' },
      h(
        'div',
        { class: 'footer-row' },
        h('a', { href: 'https://bnpvc.com/', class: 'footer-brand', target: imweb ? '_top' : undefined }, BRAND.operatorName),
        showLinks && path !== '/program'
          ? h('a', { href: appHref('/program'), 'data-link': true }, 'CES 전체 일정 보기')
          : null,
        h(
          'details',
          { class: 'service-info' },
          h('summary', null, '이용 안내 및 출처'),
          h(
            'div',
            { class: 'service-notes' },
            record?.controls,
            h(
              'p',
              null,
              'BLT & Partners가 CES·CTA와 독립적으로 운영합니다. ',
              serverMode
                ? '작성 중인 내용은 현재 탭에 임시 저장됩니다. 제출한 신청서와 저장한 방문안은 내 계정에서 확인할 수 있습니다.'
                : '입력 내용은 현재 탭에 임시 저장됩니다.',
            ),
            h('p', null, CES_DATASET.label, ' · 일정 확인일 ', CES_DATASET.verifiedAt),
            h(
              'nav',
              { class: 'event-sources', 'aria-label': 'CES 공식 자료' },
              links.map((link) => sourceLink(link.label, link.href)),
            ),
            !imweb && h(
              'p',
              null,
              '사진 · ',
              photo.caption,
              ' / ',
              sourceLink(photo.credit, photo.source),
              ' / ',
              sourceLink(photo.license, photo.licenseUrl),
              ' (일부 잘라 사용)',
            ),
            showLinks && !imweb
              ? h(
                  'div',
                  { class: 'foot-links' },
                  h('a', { href: appHref('/tour'), 'data-link': true }, '부스·발표 동선 예시'),
                  serverMode ? h('a', { href: appHref('/apply'), 'data-link': true }, '신청 내역') : null,
                )
              : null,
          ),
        ),
      ),
    ),
  );
}

export function layout(path: string, content: Node, navigation?: HTMLElement): Node {
  const intro = path === '/' || path === '/apply' || path === '/consult' || path === '/program';
  const operator = path === '/operator' || path.startsWith('/operator/');
  const nav = operator
    ? h(
        'nav',
        { class: 'site-nav', 'aria-label': '운영 메뉴' },
        h('a', { href: appHref('/'), 'data-link': true }, '고객 화면으로 돌아가기'),
      )
    : h(
        'nav',
        { class: 'site-nav', 'aria-label': '진행 단계' },
        navigation ?? h('ol', { class: 'stepper' }, plannerSteps(path)),
      );
  const compact =
    !intro &&
    !operator &&
    (navigation || plannerProfile() || ['/booths', '/compare', '/recommend', '/plan'].includes(path));
  const closeMenu = compact ? compactNavigation(nav) : undefined;
  return h(
    'div',
    {
      class: 'shell' + (operator ? ' operator-shell' : ' customer-shell'),
      onpointerdown: (e: PointerEvent) => {
        if (closeMenu && e.target instanceof Node && !nav.contains(e.target)) closeMenu();
      },
    },
    h('a', { class: 'skip-link', href: '#main', onclick: imweb ? (event: Event) => {
      event.preventDefault();
      document.querySelector('main')?.focus();
    } : undefined }, '본문 바로가기'),
    h(
      'header',
      { class: 'site-header' + (intro ? ' intro-header' : operator ? ' on-ink' : '') },
      h(
        'div',
        { class: 'wrap header-inner' },
        h(
          'a',
          {
            class: 'brand',
            href: appHref('/'),
            'data-link': true,
            'aria-label': BRAND.operatorName + ' 처음으로',
          },
          h('span', { class: 'wordmark' }, BRAND.operatorName),
          intro
            ? (!imweb || path !== '/') && h('span', { class: 'product' }, 'CES 2027')
            : h('span', { class: 'product' }, operator ? (serverMode ? 'CES 운영 관리' : 'CES 운영자 미리보기') : BRAND.productName),
        ),
        intro
          ? h('nav', { class: 'intro-links', 'aria-label': '참관 안내' },
              imweb && (path === '/' || path === '/apply') && isSubmitted() ? h('a', { href: appHref(savedPlan() ? '/plan' : '/recommend'), 'data-link': true }, '내 방문안') : null,
              path === '/program' ? h('a', { href: appHref('/'), 'data-link': true }, imweb ? '기업 정보' : '행사 소개')
                : h('a', { href: appHref('/program'), 'data-link': true }, '전체 일정'),
              path !== '/apply' && serverMode
                ? h('a', { href: appHref('/apply'), 'data-link': true }, '신청 내역')
                : null,
            )
          : nav,
      ),
    ),
    h('main', { id: 'main', tabindex: imweb ? -1 : undefined }, content),
    footer(path),
  );
}
