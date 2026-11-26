import type { Pricing } from '../engine/types.js';
import { PASS_SOURCES } from './sources.js';

/**
 * 1인 패스 정가(USD). 가격이 바뀌면 이 표의 숫자만 고친다.
 * - until 이후 날짜는 판매 기간 밖으로 처리한다(행사 후 구매 가능으로 표시하지 않음).
 * - 개별 트랙 단가는 공개 가격을 확인하지 못했으므로 여기에 넣지 않는다(0이나 추정값 금지).
 */
export const PRICING: Pricing = {
  currency: 'USD',
  tiers: [
    { from: null, until: '2026-11-30', standard: 149, premium: 1450 },
    { from: '2026-12-01', until: '2027-01-09', standard: 349, premium: 1750 },
  ],
  delegation: {
    /** 한국 대표단 초청 확보 + 전용 경로 이용 가정에서만 적용 */
    standardFree: true,
    premiumDiscountRate: 0.25,
  },
  sources: PASS_SOURCES,
};
