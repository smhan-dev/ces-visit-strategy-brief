import type { EventIntroduction } from '../../ui/eventContent.js';

export const cesIntroduction: EventIntroduction = {
  name: 'CES 2027',
  dates: '2027년 1월 6일–9일',
  place: '미국 라스베이거스',
  organizer: 'Consumer Technology Association (CTA)',
  overview: 'CES는 글로벌 기업과 스타트업이 가전·AI·로봇·모빌리티 분야의 신기술을 선보이는 국제 전시회입니다.',
  pastEdition: {
    label: 'CES 2026',
    exhibitors: '4,100여 곳',
    attendees: 148392,
    source: 'https://www.ces.tech/media/kghbnaej/ces2026_auditsummary.pdf#page=2',
  },
  compact: { venues:'LVCC · Venetian · C Space', preview:'1월 4~5일' },
  visitNote: '전시는 LVCC, Venetian, C Space 세 캠퍼스에서 열립니다. 미디어 데이는 1월 4~5일입니다.',
  links: [
    {label:'전시 분야', href:'https://www.ces.tech/topics/'},
    {label:'일정·운영시간', href:'https://www.ces.tech/plan-your-visit/dates-and-hours/'},
    {label:'행사장 지도', href:'https://www.ces.tech/explore-ces/maps-and-locations/'},
    {label:'등록 안내', href:'https://www.ces.tech/attendee-guides/registration-information/'},
  ],
  photo: {file:'las-vegas-west-hall.webp', alt:'라스베이거스 컨벤션센터 웨스트홀 외관',
    caption:'LVCC West Hall · CES 2025', credit:'Xuthoria',
    source:'https://commons.wikimedia.org/wiki/File:CES_2025_-_LVCC_01.jpg',
    license:'CC BY-SA 4.0', licenseUrl:'https://creativecommons.org/licenses/by-sa/4.0/'},
  example: {label:'방문안 예시 보기', path:'/visit-example'},
};

// Korean display labels for verified CES 2027 sessions. The itinerary retains the complete source title.
export const sessionTopics:Record<string,string>={
 'session-ey-disposable-car':'EY · AI와 순환형 모빌리티',
 'session-sdv-scale':'소프트웨어 중심 차량과 표준 데이터',
};
