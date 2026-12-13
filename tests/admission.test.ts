import assert from 'node:assert/strict';
import {describe,it} from 'node:test';
import {comparePurchases, requestedGroups} from '../src/engine/admission.js';
import {EXAMPLE_HANBIT} from '../src/data/examples.js';
import type {Brief} from '../src/engine/types.js';
import {planCesVisit} from '../src/events/ces2027/plan.js';
import {CES_DATASET} from '../src/events/ces2027/program.js';
import {visitChoices} from '../src/events/ces2027/visits.js';
import {briefToDraft, validateAll} from '../src/engine/validate.js';
import {sanitizeDraft} from '../src/store.js';

const activities = CES_DATASET.activities;
const trainings = activities.filter((a) => a.facts.access.kind === 'separate-ticket');
const course = trainings[0]!;
function request(ids:string[], changes:Partial<Brief> = {}): Brief {
  return {...EXAMPLE_HANBIT, date:'2027-01-09',registrationDate:'2026-12-07',availStart:'08:00',availEnd:'18:00',
    interests:[],interestCompanies:[], targets:ids.map((refId) => ({kind:'session',refId,priority:'must'})),
    budgetUsd:300, heldPass:'premium', ...changes};
}

describe('고객이 담은 활동의 입장·구매 판단', () => {
  it('같은 교육은 희망 예산이면 선택할 수 있고 절대 상한이면 필수 일정과 동시에 충족할 수 없습니다', () => {
    const soft=planCesVisit(request([course.id]));
    const hard=planCesVisit(request([course.id],{budgetPolicy:'limit'}));
    assert.equal(soft.requestedPasses.groups[0]!.state,'over-target');
    assert.equal(soft.rec.status,'ok');
    assert.equal(hard.requestedPasses.groups[0]!.state,'over-limit');
    assert.equal(hard.requestedPasses.groups[0]!.lower,495);
    assert.equal(hard.rec.options.length,0);
    assert.match(hard.rec.reason,/195/);
    const paid=planCesVisit(request([course.id],{budgetPolicy:'limit',ownedTickets:[course.id],budgetUsd:0}));
    assert.equal(paid.requestedPasses.groups[0]!.state,'confirmed');
    assert.equal(paid.rec.options[0]!.pass.options[0]!.spend.known,0);
  });
  it('희망 목록 전체를 먼저 견적 내고, 패스와 개별 트랙은 중복 청구하지 않습니다', () => {
    const health=activities.filter((a)=>a.facts.access.kind==='track' && a.facts.access.trackId==='Health').slice(0,2);
    const brief=request(health.map((a)=>a.id),{heldPass:'standard',budgetPolicy:'limit',budgetUsd:0});
    const open=planCesVisit(brief).requestedPasses.groups[0]!;
    // 트랙 추가금과 Premium 업그레이드 정산액은 금액을 몰라도 0보다 크므로 $0 절대 예산은 초과입니다.
    assert.equal(open.state,'over-limit');
    assert.equal(open.pass!.options[0]!.spend.unknown.length,1);
    const paid=planCesVisit({...brief,ownedTracks:['Health']}).requestedPasses.groups[0]!;
    assert.equal(paid.pass!.options[0]!.spend.known,0);
    assert.equal(paid.state,'confirmed');
    const reg=planCesVisit({...brief,heldPass:'none',budgetUsd:1750}).requestedPasses.groups[0]!;
    assert.equal(reg.decision!.best!.id,'premium');
    assert.equal(reg.decision!.cheapestKnown,false);
  });
  it('우선순위를 바꾸면 필수 방문 견적이 달라지고 두 동시 교육을 함께 구매하도록 권하지 않습니다', () => {
    const brief=request(trainings.map((a) => a.id),{budgetUsd:500});
    brief.targets[1]!.priority='nice';
    const {groups}=planCesVisit(brief).requestedPasses;
    assert.deepEqual(groups.map((g)=>g.state),['confirmed','exclusive']);
    assert.equal(groups[0]!.lower,495);
    assert.equal(groups[1]!.pass,null);
    const v=visitChoices('0014V00001gaXFvQAM')[0]!;
    const m=planCesVisit({...brief,productCategory:'food-analysis',counterpart:'integration-partner',companyVisits:[v.id],optionalCompanyVisits:[v.id]});
    assert.equal(m.selection.brief.targets.find((t)=>t.refId===v.activityId)!.priority,'nice');
    assert.equal(m.requestedPasses.items.find((i)=>i.key===v.id)!.priority,'nice');
  });
  it('초청 확보와 가격 확인을 독립적으로 판정하고, 입장 불가 회차나 외부 티켓에 기본 패스를 강매하지 않습니다', () => {
    const invite=activities.find((a)=>a.facts.access.kind==='invite-only')!;
    const foreign=activities.find((a)=>a.facts.program?.externalFee===100)!;
    const review=(id:string, extra:Partial<Brief>)=>planCesVisit(request([id],extra)).requestedPasses.groups[0]!;
    assert.equal(review(invite.id,{confirmedAccess:[invite.id]}).state,'check-access');
    assert.equal(review(invite.id,{deniedAccess:[invite.id]}).state,'ineligible');
    assert.equal(review(foreign.id,{budgetPolicy:'limit',budgetUsd:80}).state,'over-limit');
    const cleared=review(foreign.id,{confirmedAccess:[foreign.id],heldPass:'none'});
    assert.equal(cleared.state,'confirmed');
    assert.equal(cleared.pass,null);
    assert.equal(cleared.lower,100);
    const lounge=activities.find((a)=>a.facts.program?.includedAfterApproval)!;
    assert.equal(review(lounge.id,{confirmedAccess:[lounge.id]}).state,'confirmed');
    assert.equal(review(lounge.id,{}).state,'check-access');
  });
  it('조건부 할인만으로 절대 예산을 충족했다고 표시하지 않고 일반 구매도 비교합니다', () => {
    const brief=request([course.id],{delegation:'secured',heldPass:'none',budgetPolicy:'limit',budgetUsd:800});
    assert.equal(planCesVisit(brief).requestedPasses.groups[0]!.state,'unconfirmed');
    const confirmed=planCesVisit({...brief,budgetUsd:845}).requestedPasses.groups[0]!;
    assert.equal(confirmed.decision!.best!.id,'public-standard');
    assert.equal(confirmed.decision!.upper,845);
  });
  it('예산·구매 입력은 새로고침 후 유지되고 이전 버전의 숫자 예산은 희망 예산으로 이어집니다', () => {
    const d=briefToDraft(request([course.id],{budgetPolicy:'limit',ownedTickets:[course.id]}));
    assert.equal(validateAll(sanitizeDraft(d)).brief!.budgetPolicy,'limit');
    assert.deepEqual(validateAll(sanitizeDraft(d)).brief!.ownedTickets,[course.id]);
    const {budgetPolicy: _ignored,...legacy}=d;
    assert.equal(sanitizeDraft(legacy).budgetPolicy,'target');
  });
  it('공통 비교는 다른 행사에서 제공한 입장권과 통화 단위만 사용합니다', () => {
    const included={label:'원화 일일권 보유',spend:{known:0,unknown:[]},conditional:null,unavailable:null};
    assert.equal(comparePurchases([included],0,'limit').best!.label,'원화 일일권 보유');
    assert.equal(comparePurchases([{...included,spend:{known:15000,unknown:[]}}],10000,'limit').state,'over-limit');
    assert.equal(requestedGroups([{priority:'must' as const},{priority:'nice' as const}]).length,2);
  });
});
