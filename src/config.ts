/**
 * 운영사·상품명과 계획 규칙을 한 곳에서 바꾸는 설정 파일.
 * 화면 문구 중 운영사·상품명은 모두 이 값을 참조한다.
 */
export const BRAND = {
  operatorName: 'BLT & Partners',
  productName: 'CES 2027 방문 전략',
  /** 상품명이 확정되면 빈 문자열로 바꾼다. */
  productNameNote: '가칭',
} as const;

/** 데이터 확인일(고정 기준일). 가격 계산용 등록 예정일과는 별개다. */
export const DATA_VERIFIED_AT = '2026-11-26';

/** 날짜를 지정하지 않은 신규 의뢰는 행사 현지의 오늘을 기준으로 계산한다. */
export function registrationToday(): string {
  return new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit'}).format(new Date());
}

export const EVENT = {
  name: 'CES 2027',
  timezoneLabel: '현지 시각(PST, America/Los_Angeles)',
  supportedDates: ['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08', '2027-01-09'] as const,
  officialMapUrl: 'https://www.ces.tech/explore-ces/maps-and-locations/',
};

/**
 * 계획용 여유 시간. 실제 도보·이동 소요 시간이 아니라 보수적으로 남겨 두는 최소 간격이다.
 */
export const PLAN_CONFIG = {
  /** 같은 홀(같은 건물) 안에서 다음 활동까지 남기는 최소 여유(분) */
  bufferSameZoneMin: 10,
  /** 같은 행사장의 다른 홀로 옮길 때 남기는 최소 여유(분) */
  bufferCrossZoneMin: 30,
  /**
   * 다른 행사장으로 옮길 때 자동 추천이 남기는 최소 여유(분). 승차장까지 걷기·대기·주행·하차 후 이동을 포함한 계획값이다.
   * 실측값이 아니므로 현장 경험이 있는 담당자가 확인하고 조정한다.
   */
  bufferCrossCampusMin: 60,
  /**
   * 한 행사장으로 묶는 구역. 목록에 없는 장소는 각각 다른 행사장으로 본다.
   * CES는 Fontainebleau를 LVCC 캠퍼스에 포함해 안내한다: https://www.ces.tech/explore-ces/maps-and-locations/lvcc-campus/
   */
  campuses: [/^(?:LVCC|Fontainebleau)\b/i, /^Venetian\b/],
  /** 방문 사이가 점심·이동·기존 일정을 빼고도 이 시간(분)을 넘게 비면 부스를 그 사이로 당겨 배치한다. */
  idleToleranceMin: 90,
  /** 부스 방문 제안 범위. 공식 운영시간이 아니라 시연용 제안 범위다. */
  boothWindow: { start: '10:30', end: '16:30' },
  /** 부스 1곳 방문 제안 길이(분) */
  boothVisitMin: 25,
  /** 이 길이(분) 이상 머무는 날에는 점심·휴식 여유를 남긴다. */
  lunchRequiredWhenSpanMin: 300,
  lunchWindow: { start: '11:30', end: '14:00' },
  lunchMin: 40,
  /** 부스 제안 시각 탐색 간격(분) */
  slotStepMin: 5,
  /** 한 루트에 넣는 최대 활동 수 */
  maxStops: 5,
  /** 후보 활동 최대 개수(조합 탐색 상한) */
  maxPool: 7,
} as const;

export type PlanConfig = typeof PLAN_CONFIG;
