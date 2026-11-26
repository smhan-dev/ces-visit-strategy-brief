import type { SourceRef } from '../engine/types.js';

/** 세션 출처 URL 규칙: https://www.ces.tech/schedule/{slug}/ */
export const sessionUrl = (slug: string): string => `https://www.ces.tech/schedule/${slug}/`;

export const COMMON_SOURCES: SourceRef[] = [
  { label: 'CES 패스·트랙(Conference Program)', url: 'https://www.ces.tech/attend/conference-program/' },
  { label: 'CES 등록 자격(Registration Information)', url: 'https://www.ces.tech/attendee-guides/registration-information/' },
  { label: '1/6 Standard 필터 일정', url: 'https://www.ces.tech/schedule/?date=2027-01-06&ces=yes' },
  { label: '1/7 Standard 필터 일정', url: 'https://www.ces.tech/schedule/?date=2027-01-07&ces=yes' },
  { label: 'CES 공식 지도(LVCC Campus)', url: 'https://www.ces.tech/explore-ces/maps-and-locations/lvcc-campus/' },
  { label: '국제대표단 프로그램 조건', url: 'https://www.ces.tech/attendee-guides/international-delegation-program/' },
  {
    label: '주한미국대사관 CES 2027 한국 대표단 모집 안내',
    url: 'https://kr.usembassy.gov/091426-ces-2027-delegation-recruitment-notice-las-vegas-ict-consumer-electronics-show/',
  },
];

export const PASS_SOURCES: SourceRef[] = [COMMON_SOURCES[0]!, COMMON_SOURCES[1]!];
export const DELEGATION_SOURCES: SourceRef[] = [COMMON_SOURCES[5]!, COMMON_SOURCES[6]!];
