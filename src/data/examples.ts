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

export const EXAMPLE_LABEL = '가상 기업 ‘한빛모빌리티’ 사업개발 담당 예시';
