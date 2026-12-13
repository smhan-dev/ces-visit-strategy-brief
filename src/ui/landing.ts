import { BRAND } from '../config.js';
import { appHref } from '../base.js';
import type { View } from '../router.js';
import { h } from './dom.js';

export interface EventIntroduction {
  name: string;
  dates: string;
  place: string;
  organizer: string;
  overview: string;
  visitNote: string;
  links: {label:string; href:string}[];
  photo: {file:string; alt:string; caption:string; credit:string; source:string; license:string; licenseUrl:string};
  example: {label:string; path:string};
}

export function eventLanding(event: EventIntroduction): View {
  return () => {
    const photo = event.photo;
    const heading = event.name + ' 방문 계획';
    return {title:heading + ' | ' + BRAND.operatorName, node:h('div',{class:'event-landing'},
      h('section',{class:'event-intro','aria-labelledby':'edition-name'},h('div',{class:'wrap'},
        h('div',{class:'event-layout'},
          h('div',{class:'event-copy'},
            h('h1',{id:'edition-name'},event.name),
            h('p',{class:'event-dateline'},event.dates,' · ',event.place),
            h('p',{class:'event-overview'},event.overview),
            h('p',{class:'event-notes'},event.visitNote),
            h('p',{class:'event-organizer'},'주최 · ',event.organizer)),
          h('figure',{class:'event-figure'},
            h('img',{src:appHref('/assets/images/'+photo.file),alt:photo.alt,width:1440,height:960,fetchpriority:'high'}),
            h('figcaption',null,photo.caption))))),
      h('section',{class:'event-apply','aria-labelledby':'apply-title'},h('div',{class:'wrap event-apply-inner'},
        h('div',null,h('h2',{id:'apply-title'},'BNP 기업 방문 계획'),h('p',null,'출장 목적에 맞는 기업과 패스를 추천하고 날짜별 방문 일정을 제안합니다.')),
        h('div',{class:'event-actions'},h('a',{class:'btn btn-primary',href:appHref('/apply'),'data-link':true},'방문 계획 신청'),
          h('a',{href:appHref(event.example.path),'data-link':true},event.example.label)))) )};
  };
}
