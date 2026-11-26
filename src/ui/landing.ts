import { BRAND, DATA_VERIFIED_AT, PLAN_CONFIG } from '../config.js';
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
  number: number;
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
    detail = `공식 ${toHHMM(stop.start)} · 기본 ${usd(st?.spend.known ?? 0)} + ${o.pass.trackNames.join(', ')} 추가금 미확인, 또는 Premium ${usd(pr?.spend.known ?? 0)}`;
  } else {
    const std = o.pass.options[0];
    detail = `방문 제안 ${toHHMM(stop.start)} · 입장비 ${usd(std?.spend.known ?? 0)} · 담당자 미팅 미확정`;
  }
  return { goal, result, detail, number: stop.number };
}

export const landingView: View = (ctx) => {
  // 결과 화면과 같은 경로(부스 발견 → 담은 부스 정리 → 루트 계산)로 계산한다.
  const boothRec = planFromBrief(EXAMPLE_HANBIT).rec;
  const sessionRec = planFromBrief(withSessionMust(EXAMPLE_HANBIT)).rec;
  const rows = [
    previewRow('Sonatus 부스 방문을 필수로 두면', boothRec, 'booth-sonatus'),
    previewRow('Sonatus CMO 발표를 필수로 바꾸면', sessionRec, 'session-sdv-scale'),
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
          h('p', { class: 'kicker' }, 'CES 2027 · 한국 기업 출장 의사결정 보고서'),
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
          h('h2', { id: 'preview-title', class: 'preview-title' }, '같은 고객, 목표 하나만 바꾼 결과'),
          h(
            'p',
            { class: 'preview-cap' },
            `가상 기업 ‘한빛모빌리티’ 사업개발 담당 · ${DATE_SHORT[EXAMPLE_HANBIT.date]} ${EXAMPLE_HANBIT.availStart}–${EXAMPLE_HANBIT.availEnd} · 등록 ${EXAMPLE_HANBIT.registrationDate} 기준`,
          ),
          h(
            'ol',
            { class: 'preview-list' },
            rows.map((r) =>
              h(
                'li',
                { class: 'preview-row' },
                h('p', { class: 'pv-goal' }, r.goal),
                h('p', { class: 'pv-result' }, h('span', { class: 'pin-dot', 'aria-hidden': 'true' }, String(r.number)), r.result),
                h('p', { class: 'pv-detail' }, r.detail),
              ),
            ),
          ),
          h('p', { class: 'preview-foot' }, '미리 만든 화면이 아니라 결과 화면과 같은 추천 엔진으로 계산한 값입니다.'),
        ),
      ),
    ),
    h(
      'section',
      { class: 'band-paper', 'aria-labelledby': 'deliver-title' },
      h(
        'div',
        { class: 'wrap two-col' },
        h(
          'div',
          null,
          h('h2', { id: 'deliver-title' }, '받을 결과'),
          h(
            'ol',
            { class: 'numbered' },
            h('li', null, h('strong', null, '우리 회사에 맞는 부스 후보. '), '전시 제품이 우리 제품과 관련 있고, 만나고 싶은 상대 유형을 공식 자료로 확인한 부스만 보여주고 담기·제외할 수 있습니다.'),
            h('li', null, h('strong', null, '한 줄 판단과 비교표. '), '비용 절감·목적 우선·이동 최소 관점에서 실제로 다른 안만 나란히 놓고, 포기하는 활동을 밝힙니다.'),
            h('li', null, h('strong', null, '패스와 1인 비용 구성. '), '패스 정가와 지금부터의 추가 지출을 나누고, 확인되지 않은 트랙 추가금은 총액에 넣지 않습니다.'),
            h('li', null, h('strong', null, '시간표와 동선 개략도. '), '공식 시각과 방문 제안 시각을 구분하고, 같은 홀 이동과 건물 간 이동을 번호로 보여줍니다.'),
            h('li', null, h('strong', null, '미팅 준비 메모. '), '정차지마다 추천 이유, 현장에서 확인할 질문, 원본 출처를 붙여 복사·인쇄할 수 있습니다.'),
          ),
        ),
        h(
          'div',
          null,
          h('h2', null, '지원 범위'),
          h(
            'dl',
            { class: 'facts' },
            h('dt', null, '행사·일자'),
            h('dd', null, 'CES 2027, 1월 6일(수) 또는 7일(목) 중 하루'),
            h('dt', null, '기준'),
            h('dd', null, '한 사람의 참가 목적. 영업·기술 담당자는 브리프를 각각 만듭니다.'),
            h('dt', null, '분야'),
            h('dd', null, `모빌리티·차량 소프트웨어·피지컬 AI 중심 검증 표본(부스 ${boothCount}곳, 세션·행사 ${sessionCount}개)`),
            h('dt', null, '데이터 확인일'),
            h('dd', null, h('span', { class: 'num' }, DATA_VERIFIED_AT), ' · 전체 일정이나 실시간 정보가 아닙니다.'),
            h('dt', null, '계획 규칙'),
            h(
              'dd',
              null,
              `같은 홀 ${PLAN_CONFIG.bufferSameZoneMin}분, 다른 건물 ${PLAN_CONFIG.bufferCrossZoneMin}분의 계획용 여유를 둡니다. 실제 도보 시간이 아닙니다.`,
            ),
          ),
          h(
            'p',
            { class: 'muted small' },
            `${BRAND.operatorName} ${productTitle()}는 출장 판단을 돕는 보고서 도구입니다. 미팅 예약·패스 결제·숙박 예약은 하지 않습니다.`,
          ),
        ),
      ),
    ),
  );
  return { title: `${productTitle()} | ${BRAND.operatorName}`, node };
};
