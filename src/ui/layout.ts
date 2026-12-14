import { compactNavigation } from './phone.js';
import { BRAND } from '../config.js';
import { cesIntroduction } from '../events/ces2027/introduction.js';
import { CES_DATASET } from '../events/ces2027/program.js';
import { getActiveSlot, isSubmitted, setStep } from '../store.js';
import { approvedProfile, isLocalDemo } from './consultation.js';
import { appHref } from '../base.js';
import { h } from './dom.js';
import { sourceLink } from './links.js';

export function productTitle(): string {
  return BRAND.productName;
}

const steps = [
  { path: '/brief', label: '방문 조건', section: 2 },
  { path: '/brief', label: '방문 목적', section: 1 },
  { path: '/booths', label: '기업·활동 선택', section: 3 },
  { path: '/compare', label: '패스 비교' },
  { path: '/plan', label: '최종 방문안' },
] as const;

export function plannerSteps(path: string, form?: { step: number; goTo: (n: 1 | 2) => void }) {
  const example = !form && getActiveSlot() !== 'own' && ['/recommend', '/compare', '/plan'].includes(path);
  if (approvedProfile() || example) {
    const journey = [
      ['/brief', '방문 조건'],
      ['/purpose', '방문 목적'],
      ['/recommend', '추천 방문안'],
      ['/compare', '패스 비교'],
      ['/plan', '최종 방문안'],
    ];
    return journey.map(([href, label], i) => {
      const current = path === href || (path === '/booths' && i === 2);
      const disabled = current || (!isSubmitted() && i > 0 && path === '/brief') || (!isSubmitted() && i > 1);
      return h(
        'li',
        { class: current ? 'step current' : 'step', 'aria-current': current ? 'step' : null },
        disabled
          ? h('span', { class: 'step-btn' }, label)
          : h(
              'a',
              {
                class: 'step-btn',
                href: appHref(example && i === 1 ? '/brief' : href!),
                'data-link': true,
                onclick: example && i < 2 ? () => setStep(i === 0 ? 2 : 1) : undefined,
              },
              label,
            ),
      );
    });
  }
  const active = steps.findIndex((item) =>
    form ? 'section' in item && item.section === form.step : item.path === path,
  );
  const submitted = isSubmitted();
  return steps.map((item, index) => {
    const current = index === active;
    const label =
      item.label === '기업·활동 선택' ? ['기업·활동', h('span', { class: 'sr-only' }, ' 선택')] : item.label;
    const previous = form && item.path === '/brief' && index < active;
    let control: HTMLElement;
    if (previous) {
      control = h(
        'button',
        { class: 'step-btn', type: 'button', onclick: () => form.goTo(item.section) },
        label,
      );
    } else if (current || (form && !submitted && index > active)) {
      control = h('span', { class: 'step-btn' }, label);
    } else {
      control = h(
        'a',
        {
          class: 'step-btn',
          href: appHref(item.path),
          'data-link': true,
          onclick: item.path === '/brief' ? () => setStep(item.section) : undefined,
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
  const { links, photo } = cesIntroduction;
  const showLinks = path !== '/apply' && path !== '/operator';
  return h(
    'footer',
    { class: 'site-footer no-print' },
    h(
      'div',
      { class: 'wrap footer-inner' },
      h(
        'div',
        { class: 'footer-row' },
        h('a', { href: 'https://bnp.ac/', class: 'footer-brand' }, BRAND.operatorName),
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
            h(
              'p',
              null,
              'BLT & Partners가 CES·CTA와 독립적으로 운영합니다. 입력 내용은 현재 탭에 임시 저장됩니다.',
            ),
            h('p', null, CES_DATASET.label, ' · 일정 확인일 ', CES_DATASET.verifiedAt),
            h(
              'nav',
              { class: 'event-sources', 'aria-label': 'CES 공식 자료' },
              links.map((link) => sourceLink(link.label, link.href)),
            ),
            h(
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
            showLinks
              ? h(
                  'div',
                  { class: 'foot-links' },
                  h('a', { href: appHref('/tour'), 'data-link': true }, '부스·발표 동선 예시'),
                  isLocalDemo()
                    ? h('a', { href: appHref('/operator'), 'data-link': true }, '운영자 미리보기')
                    : null,
                  isLocalDemo() && path === '/'
                    ? h(
                        'button',
                        {
                          type: 'button',
                          class: 'mobile-preview',
                          onclick: () =>
                            window.open(appHref('/'), '_blank', 'popup,width=390,height=844,noopener'),
                        },
                        '모바일 크기로 처음부터 보기',
                      )
                    : null,
                )
              : null,
          ),
        ),
      ),
    ),
  );
}

export function layout(path: string, content: Node, navigation?: HTMLElement): Node {
  const intro = path === '/' || path === '/apply';
  const operator = path === '/operator';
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
    !navigation &&
    (approvedProfile() || ['/compare', '/recommend', '/plan'].includes(path));
  const closeMenu = compact ? compactNavigation(nav) : undefined;
  return h(
    'div',
    {
      class: 'shell' + (operator ? ' operator-shell' : ' customer-shell'),
      onpointerdown: (e: PointerEvent) => {
        if (closeMenu && e.target instanceof Node && !nav.contains(e.target)) closeMenu();
      },
    },
    h('a', { class: 'skip-link', href: '#main' }, '본문 바로가기'),
    h(
      'header',
      { class: 'site-header' + (intro ? ' intro-header on-ink' : operator ? ' on-ink' : '') },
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
            ? null
            : h('span', { class: 'product' }, operator ? 'CES 운영자 미리보기' : BRAND.productName),
        ),
        intro ? null : nav,
      ),
    ),
    h('main', { id: 'main' }, content),
    footer(path),
  );
}
