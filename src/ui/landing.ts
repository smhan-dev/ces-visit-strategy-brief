import { CES_COMPANY_CATALOG } from '../events/ces2027/companyCatalog.js';
import { BRAND } from '../config.js';
import { EXAMPLE_HANBIT } from '../data/examples.js';
import { CES_DATASET } from '../events/ces2027/program.js';
import { activityLabel, usd } from '../engine/format.js';
import { planCesVisit } from '../events/ces2027/plan.js';
import type { Brief, RouteOption } from '../engine/types.js';
import { shortActivityName } from '../engine/verdict.js';
import { loadExample, setActiveSlot } from '../store.js';
import type { View } from '../router.js';
import { h, type Child } from './dom.js';
import { appHref } from '../base.js';
import { productTitle } from './layout.js';
import { moneyNode } from './shared.js';

const ds = CES_DATASET;
const BOOTH = 'booth-sonatus';
const TALK = 'session-sdv-scale';

/** 예시 두 안: 부스만 / 부스 + CMO 발표. 결과 화면과 같은 계산 경로로 만든다. */
const EXAMPLES: { goal: string; brief: Brief }[] = [
  { goal: 'Sonatus 부스 방문', brief: EXAMPLE_HANBIT },
  { goal: '부스 방문 + CMO 발표', brief: { ...EXAMPLE_HANBIT, targets: [...EXAMPLE_HANBIT.targets, { kind: 'session', refId: TALK, priority: 'must' }] } },
];

function passName(o: RouteOption): string {
  const m = o.pass.mode;
  return m === 'standard-only' ? 'Standard' : m === 'standard-or-premium' ? 'Standard + 트랙' : m === 'premium-only' ? 'Premium' : (o.pass.options[0]?.label ?? '');
}

/** 예시 한 열: 목표 → 패스 → 금액(상태어) → 무엇이 들어가고 빠지는지 */
function exampleColumn(goal: string, brief: Brief): HTMLElement | null {
  const o = planCesVisit(brief).rec.options[0];
  if (!o) return null;
  const [p0, p1] = o.pass.options;
  const inRoute = (id: string) => o.stops.some((s) => s.activityId === id);
  const booth = ds.activities.find((a) => a.id === BOOTH)!;
  const talk = ds.activities.find((a) => a.id === TALK)!;
  const item = (ok: boolean, text: string) =>
    h('li', { class: ok ? 'is-in' : 'is-out' }, h('span', { class: `mk ${ok ? 'mk-check' : 'mk-cross'}`, 'aria-hidden': 'true' }), h('span', { class: 'sr-only' }, ok ? '포함: ' : '제외: '), text);
  const price: Child = p0 ? [h('span', { class: 'num' }, usd(p0.spend.known)), p0.spend.unknown.length ? ' + 추가금' : ''] : '—';
  return h(
    'section',
    { class: 'pv-col' },
    h('h3', { class: 'pv-goal' }, goal),
    h('p', { class: 'pv-pass' }, passName(o)),
    h('p', { class: 'pv-price' }, price),
    p0 && p0.spend.unknown.length
      ? h('p', { class: 'pv-note' }, h('span', { class: 'amt-s is-unknown' }, '추가금 미확인'), p1 ? [' 또는 ', `${p1.label} `, moneyNode(p1)] : null)
      : null,
    h(
      'ul',
      { class: 'pv-items' },
      item(inRoute(BOOTH), activityLabel(booth, ds)),
      inRoute(TALK) ? item(true, `${shortActivityName(talk, ds)} 입장 자격`) : item(false, `${shortActivityName(talk, ds)}`),
    ),
  );
}

export const landingView: View = (ctx) => {
  const boothCount = ds.activities.filter((a) => a.type === 'booth').length;
  const sessionCount = ds.activities.length - boothCount;

  const openExample = () => {
    loadExample();
    ctx.navigate('/routes');
  };
  const openOwn = (e: Event) => {
    e.preventDefault();
    setActiveSlot('own');
    ctx.navigate('/brief');
  };

  const node = h(
    'div',
    { class: 'landing' },
    h(
      'section',
      { class: 'hero hero-ces band-ink', 'aria-labelledby': 'hero-title' },
      h('div', {class:'wrap ces-hero-grid'},
        h('div', {class:'hero-copy'},
          h('p', {class:'edition-line'}, 'LAS VEGAS', h('span', {'aria-hidden':'true'}, ' / '), 'JANUARY 2027'),
          h('h1', {id:'hero-title', class:'display'}, h('span', {lang:'en'}, 'CES 2027'), h('span', {class:'accent'}, '방문 전략')),
          h('p', {class:'lead'}, '출장 목적에 맞는 전시 기업과 추천 이유를 확인하고, 방문 순서와 1인 입장비를 비교할 수 있습니다.'),
          h('div', {class:'cta-row'},
            h('a', {class:'btn btn-primary', href:appHref('/brief'), onclick:openOwn}, '방문 계획 작성'),
            h('a', {class:'btn hero-example', href:appHref('/example'), 'data-link':true}, '패스 비교 예시 보기')),
        ),
        h('figure', {class:'venue-photo'},
          h('img', {src:appHref('/assets/images/las-vegas-west-hall.webp'), alt:'CES 행사 표지가 걸린 라스베이거스 컨벤션센터 웨스트홀 외관', width:1440, height:960, fetchpriority:'high'}),
          h('figcaption', null, h('span', {lang:'en'}, 'Las Vegas Convention Center'), 'West Hall · CES 2025')),
      ),
    ),
    h('section', {class:'band-ink case-study', 'aria-labelledby':'preview-title'},
      h('div', {class:'wrap'},
        // 서비스 설명 대신 결과물을 미리 보여 준다: 목표 하나가 바뀌면 패스와 금액이 어떻게 달라지는지
        h(
          'aside',
          { class: 'hero-preview', 'aria-labelledby': 'preview-title' },
          h('h2', { id: 'preview-title', class: 'preview-title' }, '모빌리티 기업 방문 예시'),
          h('p', { class: 'preview-sub' }, 'CES 2027 · 2026년 11월 26일 등록 가정 · 1인 기준'),
          h('div', { class: 'pv-cols' }, EXAMPLES.map((x) => exampleColumn(x.goal, x.brief))),
          h('button', { type: 'button', class: 'btn btn-text btn-on-ink-text', onclick: openExample }, '전체 방문 계획 예시 보기'),
          h('p', { class: 'preview-foot' }, `CES 2027 공개 일정·전시사 자료 기준 · ${ds.verifiedAt} 확인`),
        ),
      ),
    ),
    h(
      'section',
      { class: 'band-paper', 'aria-labelledby': 'scope-title' },
      h(
        'div',
        { class: 'wrap' },
        h('h2', { id: 'scope-title' }, '이용 범위 및 자료 출처'),
        h('div',{class:'cta-row'},
          h('a', {class:'btn btn-secondary',href:appHref('/program'),'data-link':true}, 'CES 전체 일정 보기'),
          h('a', {class:'btn btn-secondary',href:appHref('/tour'),'data-link':true}, '부스·발표 동선 예시')),
        h(
          'dl',
          { class: 'scope' },
          h('dt', null, '발행'),
          h('dd', null, `${BRAND.operatorName}. CES·CTA 공식 서비스가 아닙니다.`),
          h('dt', null, '대상'),
          h('dd', null, 'CES 2027, 1월 4일(월)~9일(토) 중 하루, 1인 기준'),
          h('dt', null, '자료'),
          h('dd', null, `기업 추천은 CES 전시사 ${CES_COMPANY_CATALOG.registrations.length}곳의 자료(${CES_COMPANY_CATALOG.version.slice(0,10)} 확인)를 사용합니다. 발표·행사 ${sessionCount}회는 날짜별로 조회할 수 있습니다. 선택하면 방문 시각을 제안하는 전시 부스·공동관은 ${boothCount}곳입니다. 일정 확인일 `, h('span', { class: 'num' }, ds.verifiedAt), '. 일정은 주최 측 공지에 따라 바뀔 수 있습니다.'),
          h('dt', null, '제공 범위'),
          h('dd', null, '기업 추천, 방문 일정·입장비 비교, 미팅 준비 메모 및 인쇄'),
          h('dt', null, '행사장 사진'),
          h('dd', null, h('a', {href:'https://commons.wikimedia.org/wiki/File:CES_2025_-_LVCC_01.jpg'}, 'Xuthoria · CES 2025 – LVCC 01'), ' · ',
            h('a', {href:'https://creativecommons.org/licenses/by-sa/4.0/'}, 'CC BY-SA 4.0'), ' · 크기·파일 형식 조정 및 화면에 맞춰 자름'),
        ),
      ),
    ),
  );
  return { title: `${productTitle()} | ${BRAND.operatorName}`, node };
};
