import { CES_COMPANY_CATALOG } from '../events/ces2027/companyCatalog.js';
import { BRAND } from '../config.js';
import { EXAMPLE_PASS_COMPARE } from '../data/examples.js';
import { CES_DATASET } from '../events/ces2027/program.js';
import { activityLabel, usd } from '../engine/format.js';
import { planCesVisit } from '../events/ces2027/plan.js';
import type { RouteOption } from '../engine/types.js';
import type { PassPlanPrice } from '../engine/passPlans.js';
import { rangeText } from '../engine/time.js';
import { setActiveSlot } from '../store.js';
import type { View } from '../router.js';
import { h } from './dom.js';
import { appHref } from '../base.js';
import { productTitle } from './layout.js';

const ds = CES_DATASET;
function exampleColumn(option: RouteOption, price: PassPlanPrice) {
  const cost = price.knownLower === null ? '금액 미확인' : usd(price.knownLower);
  return h('section', {class:'pv-col'},
    h('h3',{class:'pv-goal'},option.title),
    h('p',{class:'pv-price'},cost,price.unknown.length ? h('small',null,' + 추가금 미확인') : null),
    h('ul',{class:'pv-items'},option.stops.map(stop => {
      const activity = ds.activities.find(a => a.id === stop.activityId)!;
      const venue = activity.facts.venue;
      const name = activity.type === 'booth' ? activityLabel(activity,ds) : (venue.room ?? '') + ' · ' + activity.facts.title;
      return h('li',null,h('time',null,rangeText(stop.start,stop.end)), h('span',null,name,
        activity.type === 'booth' ? ' · 방문 제안' : ''));
    })));
}

export const landingView: View = (ctx) => {
  const boothCount = ds.activities.filter((a) => a.type === 'booth').length;
  const sessionCount = ds.activities.length - boothCount;
  const engine = planCesVisit(EXAMPLE_PASS_COMPARE);
  const base = engine.passPlans.plans[0];
  const track = engine.passPlans.plans.find(p => p.id === 'tracks');
  const alternate = track?.budgetAlternative ?? track;
  const partner = engine.companyMatches.priority.find(m => m.company.id === '0013A00001eXqrVQAS');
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
        h(
          'aside',
          { class: 'hero-preview', 'aria-labelledby': 'preview-title' },
          h('h2', { id: 'preview-title', class: 'preview-title' }, '차량용 센서 검증 파트너를 찾는다면'),
          h('p', { class: 'preview-sub' }, partner ? `센서 시험 환경을 제공하는 ${partner.company.name}를 추천합니다. 부스에서 자사 센서 데이터를 입력하는 방식과 공동 시험 조건을 확인합니다.` : '차량용 센서 제조사의 조건으로 추천 기업을 확인합니다.'),
          h('div', { class: 'pv-cols' }, base?.option ? exampleColumn(base.option, base.price) : null, alternate?.option ? exampleColumn(alternate.option, alternate.price) : null),
          h('a', {class:'btn btn-text btn-on-ink-text', href:appHref('/vehicles'), 'data-link':true}, '추천 기업과 근거 보기'),
          h('p', { class: 'preview-foot' }, '가상 고객 사례 · 12월 8일 등록 가정 · 1인 기준'),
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
