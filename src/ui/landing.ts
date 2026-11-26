import { BRAND, DATA_VERIFIED_AT } from '../config.js';
import { EXAMPLE_HANBIT, withSessionMust } from '../data/examples.js';
import { DATE_SHORT } from '../data/labels.js';
import { SAMPLE_DATASET } from '../data/sample.js';
import { planFromBrief } from '../engine/plan.js';
import type { Recommendation } from '../engine/types.js';
import { usd } from '../engine/format.js';
import { toHHMM } from '../engine/time.js';
import { loadExample, setActiveSlot } from '../store.js';
import type { View } from '../router.js';
import { h } from './dom.js';
import { appHref } from '../base.js';
import { productTitle } from './layout.js';

interface PreviewRow {
  goal: string;
  result: string;
  detail: string;
}

/** 랜딩 미리보기도 같은 추천 엔진에 가상 프로필을 넣어 계산한다. */
function previewRow(goal: string, rec: Recommendation, activityId: string): PreviewRow | null {
  const o = rec.options[0];
  const stop = o?.stops.find((s) => s.activityId === activityId);
  const a = SAMPLE_DATASET.activities.find((x) => x.id === activityId);
  if (!o || !stop || !a) return null;
  const company = SAMPLE_DATASET.companies.find((c) => c.id === a.facts.companyIds[0])?.name ?? '';
  const where = a.type === 'booth' ? `부스 ${a.facts.venue.booth}` : `발표 ${a.facts.venue.room}`;
  const result = `${company} ${where} / ${o.pass.shortLabel}`;
  let detail: string;
  if (o.pass.mode === 'standard-or-premium') {
    const st = o.pass.options.find((p) => p.id === 'standard-tracks');
    const pr = o.pass.options.find((p) => p.id === 'premium');
    detail = `${toHHMM(stop.start)} 발표 · ${usd(st?.spend.known ?? 0)} + ${o.pass.trackNames.join(', ')} 추가금(미확인) 또는 Premium ${usd(pr?.spend.known ?? 0)}`;
  } else {
    const std = o.pass.options[0];
    detail = `입장비 ${usd(std?.spend.known ?? 0)} · 담당자 미팅은 별도 요청`;
  }
  return { goal, result, detail };
}

export const landingView: View = (ctx) => {
  // 결과 화면과 같은 경로(부스 발견 → 담은 부스 정리 → 루트 계산)로 계산한다.
  const boothRec = planFromBrief(EXAMPLE_HANBIT).rec;
  const sessionRec = planFromBrief(withSessionMust(EXAMPLE_HANBIT)).rec;
  const rows = [
    previewRow('Sonatus 부스 방문', boothRec, 'booth-sonatus'),
    previewRow('Sonatus CMO 발표', sessionRec, 'session-sdv-scale'),
  ].filter((r): r is PreviewRow => r !== null);

  const boothCount = SAMPLE_DATASET.activities.filter((a) => a.type === 'booth').length;
  // 부스 수는 전시사 데이터(src/data/exhibitors.ts)에서, 세션 수는 세션 목록에서 온다.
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
          h(
            'div',
            { class: 'cta-row' },
            h('a', { class: 'btn btn-primary', href: appHref('/brief'), onclick: openOwn }, '우리 회사 루트 설계'),
            h('button', { type: 'button', class: 'btn btn-on-ink', onclick: openExample }, '모빌리티 팀 예시 보기'),
          ),
        ),
        h(
          'aside',
          { class: 'hero-preview', 'aria-labelledby': 'preview-title' },
          h('h2', { id: 'preview-title', class: 'preview-title' }, '같은 고객이 목표 하나만 바꾸면'),
          h(
            'table',
            { class: 'preview-table' },
            h('thead', null, h('tr', null, h('th', { scope: 'col' }, '필수 목표'), h('th', { scope: 'col' }, '추천 결과'))),
            h(
              'tbody',
              null,
              rows.map((r) =>
                h(
                  'tr',
                  null,
                  h('th', { scope: 'row', class: 'pv-goal' }, r.goal),
                  h('td', { class: 'pv-result' }, r.result, h('span', { class: 'pv-detail' }, r.detail)),
                ),
              ),
            ),
          ),
          h(
            'p',
            { class: 'preview-foot' },
            `가상 기업 ‘한빛모빌리티’ · ${DATE_SHORT[EXAMPLE_HANBIT.date]} ${EXAMPLE_HANBIT.availStart}–${EXAMPLE_HANBIT.availEnd} · 결과 화면과 같은 계산`,
          ),
        ),
      ),
    ),
    h(
      'section',
      { class: 'band-paper', 'aria-labelledby': 'how-title' },
      h(
        'div',
        { class: 'wrap' },
        h('h2', { id: 'how-title', class: 'sr-only' }, '진행 순서'),
        h(
          'ol',
          { class: 'steps' },
          h('li', null, h('h3', null, '회사 브리프'), h('p', null, '우리 제품, 만나고 싶은 상대, 방문일과 입장 예산을 적습니다.')),
          h('li', null, h('h3', null, '부스 발견'), h('p', null, '공식 자료로 근거를 확인한 부스만 후보로 보고 담거나 뺍니다.')),
          h('li', null, h('h3', null, '루트 비교'), h('p', null, '패스·입장비·동선이 다른 안을 비교하고 메모와 인쇄본을 받습니다.')),
        ),
        h('h2', null, '지원 범위'),
        h(
          'dl',
          { class: 'scope' },
          h('dt', null, '행사·일자'),
          h('dd', null, 'CES 2027, 1월 6일(수) 또는 7일(목) 중 하루, 1인 기준'),
          h('dt', null, '데이터'),
          h('dd', null, `모빌리티·차량 소프트웨어·피지컬 AI 검증 표본(부스 ${boothCount}곳, 세션·행사 ${sessionCount}개), 확인일 `, h('span', { class: 'num' }, DATA_VERIFIED_AT)),
          h('dt', null, '하지 않는 것'),
          h('dd', null, '미팅 예약, 패스 결제, 숙박 예약, 실시간 좌석·혼잡도 확인'),
        ),
      ),
    ),
  );
  return { title: `${productTitle()} | ${BRAND.operatorName}`, node };
};
