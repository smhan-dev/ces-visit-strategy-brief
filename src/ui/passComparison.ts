import {multiDayResult, purchaseConclusion, priceText} from './tripComparison.js';
import {planCesTripFromDraft} from '../events/ces2027/trip.js';
import { appHref } from '../base.js';
import { BRAND } from '../config.js';
import { DATE_SHORT } from '../data/labels.js';
import { PRICING } from '../data/pricing.js';
import { usd } from '../engine/format.js';
import type { PassPlanPrice, PassPlanResult } from '../engine/passPlans.js';
import type { Brief, RouteOption } from '../engine/types.js';
import { toHHMM } from '../engine/time.js';
import { validateAll } from '../engine/validate.js';
import { planCesVisit } from '../events/ces2027/plan.js';
import type { View } from '../router.js';
import { getActiveSlot, getDraft, getPassChoice, isSubmitted, setPassChoice } from '../store.js';
import { isLocalDemo, setConsultPlan } from './consultation.js';
import { h } from './dom.js';
import { companyRationale } from './companyCards.js';
import { sourceLink } from './links.js';
import { moneyNode } from './shared.js';
import { stopPlace, activityTitle, itinerary, stopQuestions, stopSummary, type VisitPlan } from './visitItinerary.js';

interface Choice {
  key: string;
  plan: PassPlanResult;
  title: string;
  option: RouteOption | null;
  price: PassPlanPrice;
  activityIds: string[];
  alternate: boolean;
}

// 트랙을 검토한 결과도 기본 패스만 필요한 경우가 있다. 방문·금액·조건이
// 같은 대표안만 한 번 보여주고, 같은 그룹의 예산 대안은 독립적으로 남긴다.
function representativeKey(p: PassPlanResult) {
  return JSON.stringify([p.purchaseLabel, p.option?.stops, p.option?.lunch, p.option?.lunchWarning,
    p.option?.unverified, p.mustMet, p.mustMissed, p.purchases, p.price, p.alreadyPurchased]);
}

function choicesFor(plans: PassPlanResult[]): Choice[] {
  return plans.flatMap(plan => {
    const choices: Choice[] = [{ key:plan.id, plan, title:plan.label, option:plan.option,
      price:plan.price, activityIds:plan.activityIds, alternate:false }];
    const earlier = plan.noExtraBenefit && plans.find(p => p.id === plan.sameStopsAs);
    if (earlier && representativeKey(plan) === representativeKey(earlier)) choices.length = 0;
    const alt = plan.budgetAlternative;
    if (alt) choices.push({ key:plan.id + '/' + alt.kind, plan, title:alt.option.title,
      option:alt.option, price:alt.price, activityIds:alt.activityIds, alternate:true });
    return choices;
  });
}

function budgetLabel(price: PassPlanPrice) {
  return {confirmed:'금액 확인', unconfirmed:'예산 충족 여부 미확인', unavailable:'구매 가능 여부 확인 필요',
    'over-limit':'예산 상한 초과', 'over-target':'희망 예산 초과', 'no-route':'방문 일정 없음'}[price.state];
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

function exactPrice(price: PassPlanPrice) {
  return !price.conditional && !price.unknown.length && price.confirmedUpper === price.knownLower
    ? price.knownLower : null;
}

function spendChange(choice: Choice, base: Choice) {
  if (!choice.option || !base.option) return '비교할 일정 없음';
  if (choice.key === base.key) return '기준 금액';
  const from = exactPrice(base.price);
  const to = exactPrice(choice.price);
  if (from === null || to === null) return '차액 확인 필요';
  const change = to - from;
  return change ? usd(Math.abs(change)) + (change > 0 ? ' 추가' : ' 절감') : '차이 없음';
}

function difference(choice: Choice, base: Choice) {
  const added = choice.option?.stops.filter(st => !base.activityIds.includes(st.activityId)) ?? [];
  const lost = base.option?.stops.filter(st => !choice.activityIds.includes(st.activityId)) ?? [];
  const missedIds = choice.option?.mustMissed ?? choice.plan.mustMissed;
  const first = choice.option?.stops[0];
  const cell = (term: string, value: string, note?: string) =>
    h('div',null,h('dt',null,term),h('dd',null,value),note ? h('dd',{class:'switch-note'},note) : null);
  const row = (term: string, st: NonNullable<Choice['option']>['stops'][number]) =>
    h('div',{class:'switch-event'},h('span',null,term),h('time',null,toHHMM(st.start)),
      h('strong',null,activityTitle(st.activityId)),h('small',null,stopPlace(st)));
  return h('section',{class:'pc-diff','aria-label':'선택한 안과 기본안의 차이'},
    h('p',{class:'pc-caption'},'현재 보는 안'),h('h2',null,choice.title),
    h('dl',{class:'switch-facts'},
      cell('1인 추가 입장비',priceText(choice.price),budgetLabel(choice.price)),
      cell('기본안 대비 지출',spendChange(choice,base)),
      cell('빠지는 필수 방문',missedIds.length ? missedIds.map(activityTitle).join(' · ') : '없음')),
    first ? h('div',{class:'mobile-first-stop'},h('strong',null,'첫 방문'),toHHMM(first.start),' · ',stopPlace(first)) : null,
    added.map(st=>row('추가',st)),
    lost.map(st=>row(added.some(other=>other.start < st.end && st.start < other.end) ? '겹쳐 제외' : '제외',st)),
    choice.key !== base.key && first && !added.length && !lost.length ? h('p',{class:'pc-caption'},'기본안과 방문 활동이 같습니다.') : null);
}

function missed(choice: Choice) {
  const skipped = choice.option?.skipped ?? choice.plan.skipped;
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

function readBrief() {
  return isSubmitted() ? validateAll(getDraft()).brief : null;
}

function changeConditions() {
  return empty('방문 조건을 입력하십시오','방문일과 목적을 입력하면 기업·활동에 맞는 패스와 방문안을 비교할 수 있습니다.','/brief','방문 조건 입력');
}

export const compareView: View = ctx => {
  const brief = readBrief();
  if (!brief) return changeConditions();
  const plan = planCesVisit(brief);
  const draft=getDraft();
  const trip=planCesTripFromDraft(draft).trip;
  if(!trip) return changeConditions();
  const signature=JSON.stringify(draft.visitDays?.length ? {...brief,visitDays:draft.visitDays} : brief);
  if((draft.visitDays?.length ?? 0)>1) return multiDayResult(trip,plan,signature,ctx,false);
  const choices = choicesFor(plan.passPlans.plans);
  if (!choices[0]) return empty('비교할 구매안이 없습니다.','방문 조건 또는 담은 활동을 조정할 수 있습니다.','/booths','기업·활동 다시 선택');
  const base = choices[0];
  const saved=getPassChoice();
  const remembered=saved?.viewedFor===signature || saved?.confirmedFor===signature ? saved.key : null;
  let current = choices.find(c=>c.key===remembered) ?? choices.find(c=>c.key===trip.recommendedPlanId)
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
    const subtotal = c.option?.mustMet.length ?? 0;
    const stops = c.option?.stops ?? [];
    const added = c.key !== base.key ? stops.find(st => !base.activityIds.includes(st.activityId)) : undefined;
    const highlight = added ?? stops[0];
    const btn = h('button',{type:'button', class:'pc-choice', 'data-pass-choice':c.key, 'aria-label':c.title+' · '+priceText(c.price)+' · '+budgetLabel(c.price), onclick:()=>activate(c)},
      h('span',{class:'pc-choice-kind'},c.alternate ? (c.price.state === 'over-limit' ? '예산 초과 대안' : '예산 내 대안') :
        (c.plan.id === 'tracks' ? '개별 트랙 검토' : c.key === base.key ? '기본안' : '패스 전환 검토')),
      h('strong',{class:'full-pass-name'},c.title),
      h('strong',{class:'mobile-pass-name','aria-hidden':'true'},
        c.key === base.key ? '기본안' : c.plan.id === 'premium' ? 'Premium' :
          c.plan.id === 'tracks' ? '트랙 추가' : c.title),
      h('span',{class:'pc-price'},priceText(c.price)),
      highlight ? h('span',{class:'pc-pick-activity'},h('b',null,toHHMM(highlight.start)),' ',activityTitle(highlight.activityId)) : null,
      h('span',{class:'pc-choice-foot'},budgetLabel(c.price),h('span',{class:'pc-counts'},' · 방문 ',c.activityIds.length,'곳',
        c.plan.mustTotal ? ` · 필수 ${subtotal}/${c.plan.mustTotal}` : '')));
    buttons.set(c.key,btn);
    controls.append(btn);
  }
  function update() {
    const c = current;
    buttons.forEach((btn,key)=>btn.setAttribute('aria-pressed',String(key === c.key)));
    const notes = notesFor(plan,c);
    const next = c.option && c.price.state !== 'unavailable'
      ? h('button',{type:'button',class:'btn btn-primary',onclick:()=>{
        setPassChoice(c.key,signature);
        ctx.navigate('/plan');
      }}, c.price.state === 'over-limit' ? '예산 초과 대안 자세히 보기' : '이 방문안 선택') : null;
    detail.replaceChildren(h('section',{class:'pc-selected','data-current-choice':c.key},
      difference(c,base),
      !c.alternate && c.plan.noExtraBenefit && c.plan.sameStopsAs !== base.plan.id
        ? h('p',{class:'pc-caption'},'앞서 제시한 구매안과 방문 활동이 같습니다.') : null,
      c.option ? itinerary(plan,c.option) : h('p',null,'현재 조건으로 이 구매안에 배치할 수 있는 방문이 없습니다.'),
      h('div',{class:'pc-actions no-print'},next,link('기업·활동 수정','/booths')),
      purchaseDetails(c,brief!),missed(c),companyFollowUp(plan,c),noticeList(notes)));
  }
  update();
  return result('패스별 방문안 비교', h('section',{class:'wrap pc-page'},header('패스별 방문안 비교',brief),
    purchaseConclusion(trip,brief.budgetPolicy==='limit'),
    controls, announcement, detail));
};

export const finalView: View = ctx => {
  const brief = readBrief();
  if (!brief) return changeConditions();
  const saved = getPassChoice();
  const draft=getDraft();
  const signature=JSON.stringify(draft.visitDays?.length ? {...brief,visitDays:draft.visitDays} : brief);
  if((draft.visitDays?.length ?? 0)>1){
    const trip=planCesTripFromDraft(draft).trip;
    if(!trip) return changeConditions();
    return multiDayResult(trip,planCesVisit(brief),signature,ctx,true);
  }
  if (!saved || saved.confirmedFor !== signature) return empty('방문안을 선택하십시오','현재 방문 조건으로 비교한 뒤 현장에서 사용할 방문안을 선택할 수 있습니다.','/compare','패스별 방문안 비교');
  const plan = planCesVisit(brief);
  const choice = choicesFor(plan.passPlans.plans).find(c => c.key === saved.key);
  if (!choice?.option) return empty('방문안을 다시 선택하십시오','현재 조건으로 이용할 수 있는 구매안을 확인할 수 있습니다.','/compare','패스별 방문안 비교');
  const o = choice.option;
  const title = choice.price.state === 'over-limit' ? '예산 초과 대안' : '최종 방문안';
  const notes = notesFor(plan,choice);
  const snapshot = { title:DATE_SHORT[brief.date]+' · '+o.title, purchase:purchaseLabel(choice),
    cost:priceText(choice.price)+' · '+budgetLabel(choice.price), stops:o.stops.map(stopSummary),
    notes:[...notes, ...o.stops.flatMap(st => stopQuestions(plan,st).map(q => `${st.number}번 현장 질문 · ${q}`)),
      ...o.skipped.map(sk => sk.label+' · '+sk.reason)] };
  const actions = h('div',{class:'pc-actions no-print'},
    isLocalDemo() ? h('button',{type:'button',class:'btn btn-primary',onclick:()=>{setConsultPlan(snapshot);ctx.navigate('/consult');}},'BLT 상담 신청') : null,
    link('패스 비교로 돌아가기','/compare'),
    h('button',{type:'button',class:'btn btn-secondary',onclick:()=>window.print()},'인쇄 / PDF 저장'));

  return result(title,h('section',{class:'wrap pc-page pc-final'},header(title,brief),
    h('section',{class:'final-cover'},h('div',{class:'pc-selected-head'},h('div',null,h('p',{class:'pc-caption'},'선택한 구매안'),h('h2',null,purchaseLabel(choice))),
      h('div',{class:'pc-selected-cost'},h('span',null,'1인 추가 입장비'), h('strong',null,priceText(choice.price)),h('small',null,budgetLabel(choice.price))),
      o.stops[0] ? h('div',{class:'final-first'},h('span',null,'첫 방문지'),h('strong',null,stopPlace(o.stops[0])),h('p',null,toHHMM(o.stops[0].start),' · ',activityTitle(o.stops[0].activityId))) : null),
      h('figure', {class:'final-photo'}, h('img',{src:appHref('/assets/images/las-vegas-west-hall.webp'),alt:'라스베이거스 컨벤션센터 웨스트홀 전경'}),
        h('figcaption',null,'LVCC West Hall · CES 2025 · ',sourceLink('Xuthoria','https://commons.wikimedia.org/wiki/File:CES_2025_-_LVCC_01.jpg'),' · ',sourceLink('CC BY-SA 4.0','https://creativecommons.org/licenses/by-sa/4.0/'),' · 크롭'))),
    itinerary(plan,o,true), purchaseDetails(choice,brief),missed(choice),companyFollowUp(plan,choice),noticeList(notes),actions));
};
