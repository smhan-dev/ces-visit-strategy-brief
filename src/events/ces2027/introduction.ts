import type { EventIntroduction } from '../../ui/landing.js';

export const cesIntroduction: EventIntroduction = {
  name: 'CES 2027',
  dates: '2027년 1월 6일–9일',
  place: '미국 라스베이거스',
  organizer: 'Consumer Technology Association (CTA)',
  overview: 'CES는 가전, 모빌리티, 인공지능, 로봇 분야의 신제품과 기술을 선보이는 국제 전시회입니다.',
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
  example: {label:'차량용 센서 기업 예시 보기', path:'/vehicles'},
};
