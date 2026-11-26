import { BRAND, DATA_VERIFIED_AT } from '../config.js';
import { EXAMPLE_HANBIT, withSessionMust } from '../data/examples.js';
import { DATE_SHORT } from '../data/labels.js';
import { SAMPLE_DATASET } from '../data/sample.js';
import { planFromBrief } from '../engine/plan.js';
import type { PassOption, Recommendation } from '../engine/types.js';
import { usd } from '../engine/format.js';
import { loadExample, setActiveSlot } from '../store.js';
import type { View } from '../router.js';
import { h } from './dom.js';
import { appHref } from '../base.js';
import { productTitle } from './layout.js';
import { TERMS } from './shared.js';

interface Judgment {
  goal: string;
  result: string;
  cost: string;
}

const money = (p: PassOption | undefined) => (p ? `${usd(p.spend.known)}${p.spend.unknown.length ? ` + ${p.spend.unknown.map((u) => u.label).join(', ')} ${TERMS.unknown}` : ` ${TERMS.confirmed}`}` : '—');

/** 랜딩 예시도 결과 화면과 같은 계산 경로로 만든다. */
function judgment(goal: string, rec: Recommendation, activityId: string): Judgment | null {
  const o = rec.options[0];
  const a = SAMPLE_DATASET.activities.find((x) => x.id === activityId);
  if (!o || !a || !o.stops.some((s) => s.activityId === activityId)) return null;
  const company = SAMPLE_DATASET.companies.find((c) => c.id === a.facts.companyIds[0])?.name ?? '';
  const where = a.type === 'booth' ? `부스 ${a.facts.venue.booth}` : `발표 ${a.facts.venue.room}`;
  const cost =
    o.pass.mode === 'standard-or-premium'
      ? `입장비 ${money(o.pass.options.find((p) => p.id === 'standard-tracks'))}, 또는 Premium ${money(o.pass.options.find((p) => p.id === 'premium'))}`
      : `입장비 ${money(o.pass.options[0])}`;
  return { goal, result: `${company} ${where} / ${o.pass.shortLabel}`, cost };
}

export const landingView: View = (ctx) => {
  const rows = [
    judgment('Sonatus 부스 방문이 필수면', planFromBrief(EXAMPLE_HANBIT).rec, 'booth-sonatus'),
    judgment('Sonatus CMO 발표가 필수면', planFromBrief(withSessionMust(EXAMPLE_HANBIT)).rec, 'session-sdv-scale'),
  ].filter((r): r is Judgment => r !== null);

  const boothCount = SAMPLE_DATASET.activities.filter((a) => a.type === 'booth').length;
  const sessionCount = SAMPLE_DATASET.activities.length - boothCount;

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
      { class: 'hero band-ink', 'aria-labelledby': 'hero-title' },
      h(
        'div',
        { class: 'wrap hero-grid' },
        h(
          'div',
          { class: 'hero-copy' },
          h('h1', { id: 'hero-title', class: 'display' }, 'CES에서 누구를 만날지, ', h('span', { class: 'accent' }, '어떤 패스로 갈지.')),
          h('p', { class: 'lead' }, '방문 목적과 예산을 기준으로 부스·세션·동선을 비교합니다.'),
          h('p', { class: 'lead-sub' }, '한국 기업 담당자 한 명의 CES 하루를 설계하고, 팀이 목표·비용·포기할 것을 한 장에서 검토하게 합니다.'),
          h(
            'div',
            { class: 'cta-row' },
            h('a', { class: 'btn btn-primary', href: appHref('/brief'), onclick: openOwn }, '우리 회사 루트 설계'),
            h('button', { type: 'button', class: 'btn btn-text btn-on-ink-text', onclick: openExample }, '모빌리티 팀 예시 보기'),
          ),
        ),
        h(
          'aside',
          { class: 'hero-preview', 'aria-labelledby': 'preview-title' },
          h('h2', { id: 'preview-title', class: 'preview-title' }, '핵심 판단 예시: 목표 하나가 바뀌면 패스가 달라집니다'),
          h(
            'ol',
            { class: 'judgments' },
            rows.map((r) => h('li', null, h('p', { class: 'jg-goal' }, r.goal), h('p', { class: 'jg-result' }, r.result), h('p', { class: 'jg-cost' }, r.cost))),
          ),
          h(
            'p',
            { class: 'preview-foot' },
            `주: 가상 기업 ‘한빛모빌리티’ 사업개발 담당, ${DATE_SHORT[EXAMPLE_HANBIT.date]} ${EXAMPLE_HANBIT.availStart}–${EXAMPLE_HANBIT.availEnd}, 1인. 결과 화면과 같은 계산입니다. 출처: CES 2027 공개 일정·전시사 자료, 확인일 ${DATA_VERIFIED_AT}.`,
          ),
        ),
      ),
    ),
    h(
      'section',
      { class: 'band-paper', 'aria-labelledby': 'answers-title' },
      h(
        'div',
        { class: 'wrap' },
        h('h2', { id: 'answers-title' }, '이 브리프가 답하는 질문'),
        h(
          'ol',
          { class: 'questions' },
          h('li', null, h('h3', null, '왜 이 기업인가'), h('p', null, '우리 제품과 만날 상대에 맞는 부스만, 공식 자료의 근거와 함께 보여줍니다.')),
          h('li', null, h('h3', null, '어떤 패스가 필요한가'), h('p', null, '꼭 들을 발표가 유료 트랙인지에 따라 Standard·트랙 추가·Premium을 비교합니다.')),
          h('li', null, h('h3', null, '무엇을 포기하는가'), h('p', null, '시간이 겹치거나 비용을 줄일 때 빠지는 활동과 확인되지 않은 비용을 밝힙니다.')),
        ),
        h('h2', null, '범위와 기준'),
        h(
          'dl',
          { class: 'scope' },
          h('dt', null, '발행'),
          h('dd', null, `${BRAND.operatorName}. CES·CTA 공식 서비스가 아닙니다.`),
          h('dt', null, '대상'),
          h('dd', null, 'CES 2027, 1월 6일(수) 또는 7일(목) 중 하루, 1인 기준'),
          h('dt', null, '데이터'),
          h('dd', null, `모빌리티·차량 소프트웨어·피지컬 AI 검증 표본(부스 ${boothCount}곳, 발표·행사 ${sessionCount}개). 확인일 `, h('span', { class: 'num' }, DATA_VERIFIED_AT), '. 전체 일정·실시간 정보가 아닙니다.'),
          h('dt', null, '하지 않는 것'),
          h('dd', null, '미팅 예약, 패스 결제, 숙박 예약, 투자 검토'),
        ),
      ),
    ),
  );
  return { title: `${productTitle()} | ${BRAND.operatorName}`, node };
};
