import type { EventIntroduction } from '../../ui/landing.js';

export const cesIntroduction: EventIntroduction = {
  name: 'CES 2027',
  dates: '2027년 1월 6일–9일',
  place: '미국 라스베이거스',
  organizer: 'Consumer Technology Association (CTA)',
  overview: 'CES는 가전·전자기기, 차량 기술, AI, 로봇 등 소비자기술을 다루는 전시회입니다. 참가 기업은 전시 부스에서 신제품과 기술을 선보이고, 컨퍼런스에서는 산업별 발표와 토론을 진행합니다.',
  visitNote: '행사장은 LVCC, Venetian, C Space 세 캠퍼스로 나뉩니다. 미디어 데이는 1월 4~5일이며, 일반 전시는 1월 6일에 시작합니다.',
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
  example: {label:'차량용 센서 기업 방문안 예시', path:'/vehicles'},
};
