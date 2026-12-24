import { h } from './dom.js';
import { button } from './input.js';
import { questionRow } from './plannerForm.js';
import { visitChoices } from '../events/ces2027/visits.js';
import { CES_COMPANY_CATALOG } from '../events/ces2027/companyCatalog.js';
import { CES_DATASET } from '../events/ces2027/program.js';
import { getDraft, saveDraft, read } from '../store.js';
import type { Target } from '../engine/types.js';
import { DATE_SHORT } from '../data/labels.js';

type Destination = {refId:string;activityId:string;kind:'booth'|'session';label:string};
let destinations: Destination[] | undefined;
function list() {
  return destinations ??= [
    ...CES_COMPANY_CATALOG.registrations.flatMap(c=>visitChoices(c.id).flatMap(v=>
      v.activityId ? [{refId:v.id,activityId:v.activityId,kind:'booth' as const,label:[c.name,v.label].join(' · ')}] : [])),
    ...CES_DATASET.activities.flatMap(a=>{
      const t=a.facts.timing;
      if (a.type!=='session'||t.kind!=='fixed')return [];
      return [{refId:a.id,activityId:a.id,kind:'session' as const,label:a.facts.title+' · '+DATE_SHORT[t.date]+' '+t.start}];
    }),
  ];
}
export function destinationLabel(t:Target) {
  return list().find(v=>v.refId===t.refId)?.label ??
    CES_DATASET.activities.find(a=>a.id===t.refId || a.facts.program?.id===t.refId)?.facts.title ??
    (t.kind==='meeting'?'미팅 신청 준비':'방문 정보 확인 필요');
}

export function mustVisits() {
  const box=h('div',{class:'must-visits'});
  const status=h('p',{class:'ux-hint',role:'status'});
  const results=h('div',{class:'must-options'});
  const picked=h('div',{class:'must-options'});
  const input=h('input',{type:'search',id:'must-search',placeholder:'예) LG, Robotics, 62100',autocomplete:'off',oninput:draw});
  function add(t:Destination){
    const d=getDraft();
    const targets=d.targets.filter(other=>other.refId!==t.refId);
    if(targets.length>=60){status.textContent='선택한 활동을 먼저 줄이십시오.';return;}
    targets.push({kind:t.kind,refId:t.refId,priority:'must'});
    saveDraft({...d,targets});
    input.value='';
    draw();
  }
  function draw(){
    const d=getDraft();
    const excluded=new Set(read<string[]>('excluded.ces-2027')??[]);
    const term=input.value.trim().toLowerCase();
    const selected=d.targets.filter(t=>t.priority==='must');
    const matches=term ? list().filter(v=>v.label.toLowerCase().includes(term) &&
      !selected.some(t=>t.refId===v.refId || t.refId===v.activityId) && !excluded.has(v.refId.split('/')[1]??'') &&
      !d.excludedSessions.includes(v.refId) && !d.excludedSessions.includes(v.activityId) &&
      !d.deniedAccess.includes(v.refId) && !d.deniedAccess.includes(v.activityId)) : [];
    status.textContent=term ? (matches.length ? '검색 결과 '+matches.length+'건 · 최대 8건 표시' :
      '추가할 수 있는 방문지가 없습니다. 다른 검색어를 입력하십시오.') : '';
    results.replaceChildren(...matches.slice(0,8).map(v=>button(v.label,()=>add(v))));
    picked.replaceChildren(...selected.map(t=>h('div',null,h('span',null,destinationLabel(t)),
      button('선택 해제',()=>{
        const draft=getDraft();saveDraft({...draft,targets:draft.targets.filter(v=>v.refId!==t.refId)});draw();
      }))));
  }
  draw();
  box.append(h('label',{class:'ux-field'},'기업명·부스 번호·공식 행사명 검색',input),status,results,picked);
  return questionRow('꼭 방문할 곳','원하는 부스나 행사가 있으면 우선 배정합니다. 입장과 미팅 예약은 별도 확인이 필요합니다.',box);
}
