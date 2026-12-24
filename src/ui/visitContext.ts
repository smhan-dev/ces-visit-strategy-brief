import { imweb } from '../base.js';
import { jobOptions, type BlockedTime, type VisitContext } from '../api/contracts.js';
import { DATE_SHORT } from '../data/labels.js';
import type { DateId } from '../engine/types.js';

import { passFacts } from '../events/ces2027/passFacts.js';
import { exhibitHours } from '../events/ces2027/visitFacts.js';
import { h } from './dom.js';
import { button, choice, fieldLabel, labels, note, picks, textInput } from './input.js';
import { questionRow } from './plannerForm.js';
import { sourceLink } from './links.js';

const experience = { unknown:'미정', yes:'첫 방문', no:'방문 경험 있음' };
export function freshVisit() {
  return {
    party:'1', attendeeRoles:[] as string[], firstVisit:'unknown' as VisitContext['firstVisit'],
    total:'', lodging:'', support:'', note:'', blockedTimes:[] as BlockedTime[],
  };
}
type Input = ReturnType<typeof freshVisit>;
type Window = {date:DateId;availStart:string;availEnd:string};
export function validatedContext(a:Input, days:Window[]) {
  const partySize=Number(a.party);
  if (!Number.isSafeInteger(partySize)||partySize<1||partySize>100) throw Error('참관 인원은 1명부터 100명까지 입력하십시오.');
  const raw=a.total.trim().replace(/^\$\s*/,'');
  const totalBudgetUsd=raw?Number(raw.replaceAll(',','')):undefined;
  if (a.total.trim() && (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(raw) || totalBudgetUsd!>100_000_000))
    throw Error('전체 출장 예산은 0~100,000,000달러 범위에서 입력하십시오.');
  const windows=[...a.blockedTimes].sort((a,b)=>a.date.localeCompare(b.date)||a.start.localeCompare(b.start));
  for (const [index,w] of windows.entries()) {
    const day=days.find(d=>d.date===w.date);
    if (!day||!w.start||!w.end||w.start>=w.end||w.start<day.availStart||w.end>day.availEnd)
      throw Error('기존 일정은 선택한 방문일의 방문 가능 시간 안에 입력하십시오.');
    const prev=windows[index-1];
    if (prev && prev.date===w.date && prev.end>w.start) throw Error('같은 날짜에 겹치는 기존 일정은 하나로 합쳐 입력하십시오.');
  }
  const visitContext:VisitContext={
    partySize,attendeeRoles:a.attendeeRoles,firstVisit:a.firstVisit,
    totalBudgetUsd, lodging:a.lodging.trim()||undefined,
    support:a.support.trim()||undefined,note:a.note.trim()||undefined,
  };
  return {visitContext,blockedTimes:windows.length?windows:undefined};
}

export function travelFields(a:Input, days:Window[], save:()=>void, refresh:()=>void) {
  const roles = h('details', {
    class: 'ux-expand attendee-roles',
    open: Number(a.party) > 1 || a.attendeeRoles.length > 0,
  },
    h('summary', null, fieldLabel('참관자 담당 업무', '선택', '복수 선택')),
    note(imweb ? '참관자의 주요 업무를 선택할 수 있습니다.' : '신청자와 실제 참관자가 다르거나 여러 부서가 동행하는 경우 선택하십시오.'),
    picks('attendee-role', labels(jobOptions(a.attendeeRoles)), a.attendeeRoles, (values) => {
      a.attendeeRoles = values;
      save();
    }),
  );
  return [
    questionRow('참관 인원','함께 움직이는 일행을 기준으로 작성합니다.',
      h('div',{class:'ux-pair'},
        textInput('party-size', '전체 인원(명)', a.party, (value) => {
          a.party = value;
          if (Number(value) > 1) roles.open = true;
          save();
        }, { type: 'number', min: 1, max: 100, step: 1 }),
        choice('first-visit','CES 참관 경험',experience,a.firstVisit,v=>{a.firstVisit=v as VisitContext['firstVisit'];save();})),
      roles),
    questionRow('기존 일정','미팅이나 이동 등으로 방문할 수 없는 시간을 지정할 수 있습니다.',
      !days.length?note('방문 날짜를 정하면 제외할 시간을 등록할 수 있습니다.'):null,
      a.blockedTimes.map((w,i)=>h('div',{class:'visit-window'},
        choice('hold-date-'+i,'방문일',Object.fromEntries(days.map(d=>[d.date,DATE_SHORT[d.date]])),w.date,v=>{w.date=v;save();}),
        textInput('hold-start-'+i,'시작',w.start,v=>{w.start=v;save();},{type:'time'}),
        textInput('hold-end-'+i,'종료',w.end,v=>{w.end=v;save();},{type:'time'}),
        button('삭제',()=>{a.blockedTimes.splice(i,1);refresh();}))),
      days.length && a.blockedTimes.length<12?button('시간 비워 두기',()=>{
        const d=days[0]!;
        a.blockedTimes.push({date:d.date,start:'',end:''});refresh();
        document.getElementById('hold-start-'+(a.blockedTimes.length-1))?.focus();
      }):null),
    ...(imweb ? [] : [h('details',{class:'ux-expand visit-extra',open:!!(a.total||a.support||a.lodging)},
      h('summary',null,fieldLabel('출장 예산과 추가 요청', '선택')),
      note('상담에 참고할 선택 정보입니다. 추천 금액은 1인 추가 입장비를 기준으로 하며, 숙소 경로와 별도 서비스는 자동으로 배정되지 않습니다.'),
      h('div',{class:'ux-pair'},
        textInput('trip-budget','일행 전체 출장 예산 (USD)',a.total,v=>{a.total=v;save();},{inputmode:'decimal',required:false,placeholder:'미정이면 비워 두십시오.'}),
        textInput('lodging','숙소 또는 출발 지역',a.lodging,v=>{a.lodging=v;save();},{maxLength:120,required:false})),
      textInput('support','추가 요청',a.support,v=>{a.support=v;save();},{maxLength:300,required:false,placeholder:'예) 기술 세션 통역, 이동 편의 지원'}))]),
  ];
}
export function contextRows(v?:VisitContext, blocked:BlockedTime[]=[]):[string,string][] {
  const rows:[string,string][]=[];
  if (v) {
    rows.push(['참관 인원', v.partySize + '명']);
    if (v.attendeeRoles.length) rows.push(['참관자 업무', v.attendeeRoles.join(' · ')]);
    if (v.firstVisit !== 'unknown') rows.push(['참관 경험', experience[v.firstVisit]]);
  }
  if(blocked.length)rows.push(['제외 시간',blocked.map(t=>DATE_SHORT[t.date as DateId]+' '+t.start+'–'+t.end).join(' / ')]);
  if(!v)return rows;
  if(v.totalBudgetUsd!==undefined)rows.push(['전체 출장 예산','$'+v.totalBudgetUsd.toLocaleString('en-US')+' · 일행 전체']);
  if(v.lodging)rows.push(['숙소·출발 지역',v.lodging]);
  if(v.support)rows.push(['추가 요청',v.support]);
  if(v.note)rows.push(['방문 목표',v.note]);
  return rows;
}
export function preparation(date:string, days:Window[]) {
  if (imweb) return h('div', {class:'registration-note'},
    h('span', null, 'CES 일반 참관은 만 18세 이상 소비자 기술 업계 종사자만 신청할 수 있습니다.'),
    sourceLink('CES 등록 안내 ↗', passFacts.passSource));
  const tier=passFacts.tiers.find(t=>(!t.from||t.from<=date)&&date<=t.until);
  return h('section',{class:'visit-preparation'},
    h('h2',null,'등록 전 확인사항'),
    h('p',null,'일반 참관은 만 18세 이상 소비자 기술 업계 종사자를 대상으로 합니다. 회사의 업계 관련성과 본인의 재직을 확인할 수 있는 자료를 준비하십시오. 미디어와 전시 인력은 별도 심사를 받습니다.'),
    h('p',null,days.map(d=>{
      const slot=exhibitHours.find(e=>e.date===d.date);
      return DATE_SHORT[d.date]+(slot?' 전시 '+slot.start+'–'+slot.end:' 전시 개장 전 · 행사별 참가 자격 확인');
    }).join(' / ')||'방문일이 정해지면 전시 운영시간과 발표별 입장 조건을 확인하십시오.'),
    tier?h('p',null,date+' 등록 기준 1인 정가 · Standard $'+tier.standard.toLocaleString('en-US')+' / Premium $'+tier.premium.toLocaleString('en-US')):null,
    note('보유권과 초청 조건, 선택한 유료 프로그램에 따라 실제 추가 입장비가 달라집니다.'),
    sourceLink('CES 등록 및 자격 안내',passFacts.passSource),'　',sourceLink('공식 프로그램 안내',passFacts.trackSource));
}
