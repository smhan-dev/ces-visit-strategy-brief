import { PRICING } from './pricing.js';
import { priceTier } from '../engine/costs.js';
import type { Brief } from '../engine/types.js';

/**
 * 예시 보기용 가상 프로필. 실제 기업이 아니다.
 * 미리 만든 결과 화면이 아니라 이 입력을 추천 엔진에 그대로 넣어 결과를 만든다.
 */
export const EXAMPLE_HANBIT: Brief = {
  companyName: '한빛모빌리티',
  productCategory: 'vehicle-software',
  productName: '차량 데이터 수집 소프트웨어(가상)',
  counterpart: 'validation-partner',
  nextStep: 'demo',
  interestCompanies: [],
  excludedBooths: [],
  industry: 'oem-parts',
  industryOther: '',
  interests: ['sdv', 'physical-ai', 'mobility-business'],
  interestOther: '',
  role: 'bizdev',
  outcome: 'partner',
  targets: [
    { kind: 'booth', refId: 'booth-sonatus', priority: 'must' },
    { kind: 'meeting', refId: 'sonatus', priority: 'nice' },
  ],
  unlisted: [],
  date: '2027-01-06',
  availStart: '10:30',
  availEnd: '16:00',
  registrationDate: '2026-11-26',
  budgetUsd: 300,
  heldPass: 'none',
  delegation: 'none',
  transportUsd: null,
  mealsUsd: null,
};

/** 같은 고객이 목표만 ‘Sonatus CMO 발표 필수’로 바꾼 경우 */
export function withSessionMust(b: Brief): Brief {
  return {
    ...b,
    targets: [
      ...b.targets.filter((t) => t.refId !== 'booth-sonatus'),
      { kind: 'session', refId: 'session-sdv-scale', priority: 'must' },
    ],
  };
}


/** 차량용 센서 제조사가 검증 파트너의 부스와 같은 시간대의 차량 기술 발표를 비교한다. */
export const EXAMPLE_PASS_COMPARE: Brief = {
  ...EXAMPLE_HANBIT,
  companyName: '한빛센서 (가상)',
  productCategory: 'vehicle-sensor', productName: '차량용 인지 센서', counterpart: 'validation-partner',
  nextStep: 'joint-validation',
  date: '2027-01-06', registrationDate: '2026-12-08', availStart: '10:30', availEnd: '12:30',
  heldPass: 'none', budgetPolicy: 'limit', budgetUsd: priceTier('2026-12-08', PRICING)!.standard, interests: [],
  targets: [
    { kind: 'booth', refId: 'booth-dspace', priority: 'nice' },
    { kind: 'session', refId: 'session-ey-disposable-car', priority: 'nice' },
    { kind: 'session', refId: 'session-sdv-scale', priority: 'nice' },
  ],
};

/** 건물 간 이동 근거가 있는 부스와 고정 발표를 함께 담은 경우. */
export const EXAMPLE_VENUE_VISITS: Brief = {
  ...EXAMPLE_HANBIT,
  productCategory: 'other', productName: '현장 방문', counterpart: 'product-provider', interests: [],
  date: '2027-01-07', registrationDate: '2026-12-08',
  companyName: 'CES 현장 방문팀 (가상)', availStart: '13:45', availEnd: '15:40',
  heldPass: 'standard', budgetPolicy: 'target', budgetUsd: 1000,
  targets: [
    { kind: 'booth', refId: 'ces27-booth-0013000001NBPgYAAX-B-1-20154', priority: 'must' },
    { kind: 'session', refId: 'CES27-8e2bc83576d41861', priority: 'nice' },
  ],
};
