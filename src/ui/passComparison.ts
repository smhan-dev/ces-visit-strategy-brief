import {multiDayResult, passChoiceButton, planChanges, purchaseConclusion, priceText, actionLabel, budgetLabel, costSummary, outstanding, pendingNotice, planHeading, reviewOnly} from './tripComparison.js';
import {compareCesDraft} from '../events/ces2027/trip.js';
import { appHref } from '../base.js';
import { cesIntroduction } from '../events/ces2027/introduction.js';
import { BRAND } from '../config.js';
import { DATE_SHORT } from '../data/labels.js';
import { PRICING } from '../data/pricing.js';
import { usd } from '../engine/format.js';
import type { PassPlanPrice, PassPlanResult } from '../engine/passPlans.js';
import type { Brief, RouteOption } from '../engine/types.js';
import { toHHMM } from '../engine/time.js';
import type { View } from '../router.js';
import { getActiveSlot, getDraft, getPassChoice, isSubmitted, setPassChoice, openPlanDetail } from '../store.js';
import { isLocalDemo, setConsultPlan } from './consultation.js';
import { h } from './dom.js';
import { companyRationale } from './companyCards.js';
import { sourceLink } from './links.js';
import { moneyNode } from './shared.js';
import { stopZone, stopPlace, activityTitle, itinerary, stopQuestions, stopSummary, type VisitPlan } from './visitItinerary.js';

type Trip = NonNullable<ReturnType<typeof compareCesDraft>>['trip'];
interface Choice {
  key: string;
  plan: PassPlanResult;
  title: string;
  option: RouteOption | null;
  price: PassPlanPrice;
  activityIds: string[];
  alternate: boolean;
  tripPlan:Trip['plans'][number];
}

// 트랙을 검토한 결과도 기본 패스만 필요한 경우가 있다. 방문·금액·조건이
// 같은 대표안만 한 번 보여주고, 같은 그룹의 예산 대안은 독립적으로 남긴다.
function representativeKey(p: PassPlanResult) {
  return JSON.stringify([p.purchaseLabel, p.option?.stops, p.option?.lunch, p.option?.lunchWarning,
    p.option?.unverified, p.mustMet, p.mustMissed, p.purchases, p.price, p.alreadyPurchased]);
}

function choicesFor(plans: PassPlanResult[], trip:Trip): Choice[] {
  const choices:Choice[]=[];
  for(const tripPlan of trip.plans) {
    const plan=plans.find(p=>p.id===tripPlan.purchasePlanId)!;
    const key=tripPlan.id;
    const earlier = plan.noExtraBenefit && plans.find(p => p.id === plan.sameStopsAs);
    if (key===plan.id && earlier && representativeKey(plan)===representativeKey(earlier)) continue;
    const option = key===plan.id ? plan.option : key.includes('/conflict/')
      ? plan.conflictOptions.find(o=>key===plan.id+'/conflict/'+o.id) : plan.budgetAlternative?.option;
    choices.push({key,plan,title:tripPlan.label,option:option??null,price:tripPlan.price,
      activityIds:tripPlan.days[0]!.activityIds,alternate:key!==plan.id,tripPlan});
  }
  return choices;
}

function link(text: string, path: string, cls='btn btn-secondary') {
  return h('a', {class:cls, href:appHref(path), 'data-link':true}, text);
}

function result(title: string, node: Node) { return {title:title+' · '+BRAND.operatorName, node}; }

function empty(title: string, description: string, path: string, action: string) {
  return result(title,h('section',{class:'wrap pc-page'},h('h1',null,title),h('p',null,description),link(action,path,'btn btn-primary')));
}

function header(title: string, brief: Brief) {
  return h('header',{class:'pc-head'},h('h1',null,title),
    h('p',null,getActiveSlot() !== 'own' ? '가상 기업 예시 · ' : '',DATE_SHORT[brief.date], ' · ',
      brief.availStart,'–',brief.availEnd,' · 라스베이거스 현지 시각',
      brief.budgetUsd !== null ? ` · ${brief.budgetPolicy === 'limit' ? '입장비 상한' : '희망 입장비'} ${usd(brief.budgetUsd)}` : ''));
}

function purchaseLabel(choice: Choice) {
  return (choice.alternate ? choice.option?.title : choice.plan.purchaseLabel) ?? choice.title;
}

function purchaseDetails(choice: Choice, brief: Brief) {
  const o = choice.option;
  if (!o) return null;
  return h('details',{class:'pc-disclosure'},h('summary',null,'구매 항목과 가격 근거'),
    h('p',null,'등록 예정일 ',brief.registrationDate,' 기준 1인 추가 입장비입니다.'),
    o.pass.alreadyPurchased?.length ? h('p',null,'보유 항목 · ',o.pass.alreadyPurchased.join(', ')) : null,
    o.pass.options.map(p => h('div',{class:'pc-receipt'},h('strong',null,p.label),' ',moneyNode(p),
      p.conditional ? h('p',null,p.conditional) : null,p.unavailable ? h('p',null,p.unavailable) : null,
      p.tickets?.map(t => h('p',null,t.label,' · ',usd(t.amount))),
      p.spend.unknown.map(u => h('p',null,u.label,' · ',u.reason)))),
    h('p',{class:'pc-caption'},PRICING.sources.map(s=>sourceLink(s.label,s.url))));
}

function notesFor(plan: VisitPlan, choice: Choice) {
  const o = choice.option;
  return [...new Set([
    ...(o?.unverified ?? []),
    ...(o?.lunchWarning ? [o.lunchWarning] : []),
    ...plan.visits.filter(v => !v.activityId || !choice.activityIds.includes(v.activityId)).map(v => v.companyName+' · '+v.label+' · '+v.note),
    ...plan.selection.brief.unlisted.map(u => u.name + ' · ' + (u.priority === 'must' ? '필수' : '선택') + ' · 공개 자료에서 방문 조건을 확인해야 합니다.'),
    ...plan.inactiveVisits.map(v => v.companyName+' · '+v.label+' · '+v.reason),
    ...plan.rec.meetings.map(m => m.companyName+' · 미팅 희망. 상대 기업에 가능 여부를 확인해야 합니다.'),
  ])];
}

function missed(choice: Choice) {
  const skipped = [...(choice.option?.skipped ?? choice.plan.skipped)];
  for (const missing of choice.tripPlan.missedMust) {
    if (!skipped.some(s=>s.activityId===missing.id)) {
      skipped.push({activityId:missing.id, label:activityTitle(missing.id),reason:missing.reason,isMust:true,isNice:false});
    }
  }
  return skipped.length ? h('details',{class:'pc-disclosure'},h('summary',null,`일정에서 빠진 활동과 이유 · ${skipped.length}건`),
    h('ul',null,skipped.map(s=>h('li',null,h('strong',null,s.label),h('p',null,s.reason))))) : null;
}

function companyFollowUp(plan: VisitPlan, choice: Choice) {
  const notes = plan.visits.filter(v => !v.activityId || !choice.activityIds.includes(v.activityId));
  const matches = [...plan.companyMatches.priority, ...plan.companyMatches.conditional];
  const candidates = matches.filter(m => !choice.option || notes.some(v => v.companyId === m.company.id));
  if (!candidates.length) return null;
  return h('details',{class:'pc-disclosure', open:!choice.option},
    h('summary',null,'기업별 확인 질문 · '+candidates.length+'곳'),
    candidates.map(m=>h('div',{class:'pc-receipt'},h('strong',null,m.company.name),
      companyRationale(m,'문의할 질문'),sourceLink('CES 참가 기록',m.company.directory))));
}

function noticeList(items: string[]) {
  return items.length ? h('details',{class:'pc-disclosure'},h('summary',null,'방문 전 확인할 사항 · '+items.length+'건'),
    h('ul',null,items.map(t=>h('li',null,t)))) : null;
}

function readComparison() {
  if (!isSubmitted()) return null;
  const draft=getDraft();
  const result=compareCesDraft(draft);
  if(!result) return null;
  const brief=result.normalized;
  const signature=JSON.stringify(draft.visitDays?.length ? {...brief,visitDays:draft.visitDays} : brief);
  return { ...result, brief, signature };
}

function changeConditions() {
  return empty('방문 조건을 입력하십시오','방문일과 목적을 입력하면 기업·활동에 맞는 패스와 방문안을 비교할 수 있습니다.','/brief','방문 조건 입력');
}

export const compareView: View = ctx => {
  const display=readComparison();
  if(!display) return changeConditions();
  const {trip,day:plan,brief,signature}=display;
  if(!plan) return multiDayResult(trip,display.context,signature,ctx,false);
  const choices=choicesFor(plan.passPlans.plans,trip);
  if (!choices[0]) return empty('비교할 구매안이 없습니다.','방문 조건 또는 담은 활동을 조정할 수 있습니다.','/booths','기업·활동 다시 선택');
  const base = choices[0];
  const saved=getPassChoice();
  const remembered=saved?.viewedFor===signature || saved?.confirmedFor===signature ? saved.key : null;
  let current = choices.find(c=>c.key===remembered) ?? choices.find(c=>c.key===trip.decision.previewPlanId)
    ?? choices.find(c=>trip.decision.compareIds.includes(c.key)) ?? choices.find(c=>c.option) ?? base;
  const controls = h('div',{class:'pc-choices','aria-label':'비교할 구매안',role:'group'});
  const detail = h('div',{class:'pc-detail'});
  const buttons = new Map<string,HTMLButtonElement>();
  const announcement = h('p',{class:'sr-only',role:'status'});
  function activate(c: Choice) {
    current = c;
    setPassChoice(c.key,null,signature);
    update();
    announcement.textContent = c.title+' · '+priceText(c.price)+' · 방문 '+c.activityIds.length+'곳';
  }
  for (const c of choices) {
    const btn = passChoiceButton(c.tripPlan, () => activate(c));
    buttons.set(c.key,btn);
    controls.append(btn);
  }
  const update = () => {
    const c = current;
    buttons.forEach((btn,key)=>btn.setAttribute('aria-pressed',String(key === c.key)));
    const notes = notesFor(plan,c);
    const next = c.option && c.price.state !== 'unavailable'
      ? h('button',{type:'button',class:'btn btn-primary',onclick:()=>{
        openPlanDetail(c.key,signature,reviewOnly(trip,c.tripPlan));
        ctx.navigate('/plan');
      }}, actionLabel(trip,c.tripPlan)) : null;
    detail.replaceChildren(h('section',{class:'pc-selected','data-current-choice':c.key},
      planChanges(c.tripPlan,base.tripPlan),pendingNotice(trip,c.tripPlan),
      c.tripPlan.searchLimited ? h('p',{class:'small'},'방문 후보가 많아 일부 조합만 검토했습니다.') : null,
      !c.alternate && c.plan.noExtraBenefit && c.plan.sameStopsAs !== base.plan.id
        ? h('p',{class:'pc-caption'},'앞서 제시한 구매안과 방문 활동이 같습니다.') : null,
      c.option ? itinerary(plan,c.option) : h('p',null,'현재 조건으로 이 구매안에 배치할 수 있는 방문이 없습니다.'),
      h('div',{class:'pc-actions no-print'},next,link('기업·활동 수정','/booths')),
      purchaseDetails(c,brief),missed(c),companyFollowUp(plan,c),noticeList(notes)));
  }
  update();
  return result('패스별 방문안 비교', h('section',{class:'wrap pc-page'},header('패스별 방문안 비교',brief),
    purchaseConclusion(trip),
    h('p', {class:'pc-cost-label'}, '1인 추가 입장비'),
    controls, announcement, detail));
};

export const finalView: View = ctx => {
  const display=readComparison();
  if(!display) return changeConditions();
  const {trip,day:plan,brief,signature}=display;
  if(!plan) return multiDayResult(trip,display.context,signature,ctx,true);
  const saved=getPassChoice();
  const choice=choicesFor(plan.passPlans.plans,trip).find(c=>c.key===saved?.key);
  if(!choice?.option || !saved || (reviewOnly(trip,choice.tripPlan)?saved.previewFor:saved.confirmedFor)!==signature)
    return empty('방문안을 선택하십시오','현재 방문 조건으로 비교한 뒤 현장에서 사용할 방문안을 선택할 수 있습니다.','/compare','패스별 방문안 비교');
  const o = choice.option;
  const title = planHeading(trip,choice.tripPlan);
  const photo = cesIntroduction.photo;
  const visitsWestHall = o.stops.some(stop => stopZone(stop) === 'lvcc-west');
  const notes = notesFor(plan,choice);
  const snapshot = { title:title+' · '+DATE_SHORT[brief.date]+' · '+o.title, purchase:purchaseLabel(choice),
    cost:costSummary(trip,choice.tripPlan), stops:o.stops.map(stopSummary),
    notes:[...new Set([...notes,...outstanding(trip)]), ...o.stops.flatMap(st => stopQuestions(plan,st).map(q => `${st.number}번 현장 질문 · ${q}`)),
      ...o.skipped.map(sk => sk.label+' · '+sk.reason)] };
  const actions = h('div',{class:'pc-actions no-print'},
    isLocalDemo() ? h('button',{type:'button',class:'btn btn-primary',onclick:()=>{setConsultPlan(snapshot);ctx.navigate('/consult');}},'BLT 상담 신청') : null,
    link('패스 비교로 돌아가기','/compare'),
    h('button',{type:'button',class:'btn btn-secondary',onclick:()=>window.print()},'인쇄 / PDF 저장'));

  return result(title,h('section',{class:'wrap pc-page pc-final'},header(title,brief),
    h('section',{class:'final-cover'},h('div',{class:'pc-selected-head'},h('div',null,h('h2',null,purchaseLabel(choice))),
      h('div',{class:'pc-selected-cost'},h('span',null,'1인 추가 입장비'), h('strong',null,priceText(choice.price)),choice.price.state === 'confirmed' ? null : h('small',null,budgetLabel(choice.price))),
      o.stops[0] ? h('div',{class:'final-first'},h('span',null,'첫 방문지'),h('strong',null,stopPlace(o.stops[0])),h('p',null,toHHMM(o.stops[0].start),' · ',activityTitle(o.stops[0].activityId))) : null),
      visitsWestHall ? h('figure', {class:'final-photo'}, h('img',{src:appHref('/assets/images/'+photo.file),alt:photo.alt}),
        h('figcaption',null,photo.caption)) : null),
    pendingNotice(trip,choice.tripPlan), itinerary(plan,o,true), purchaseDetails(choice,brief),missed(choice),companyFollowUp(plan,choice),noticeList(notes),actions));
};
