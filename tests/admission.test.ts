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
    // 입력 변경: 두 Health 회차가 열리는 1/7로 방문일을 맞춥니다. 방문일이 다른 회차는 이제 그 방문일의 구매 판단에서 빠집니다.
    const brief=request(health.map((a)=>a.id),{heldPass:'standard',budgetPolicy:'limit',budgetUsd:0,date:'2027-01-07'});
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
    // 등록 상태를 확인하는 검사는 초청 행사가 실제 열리는 1/5 10:00~12:00을 포함한다.
    const invite=activities.find((a)=>a.id==='CES27-7eab133f76367d2c')!;
    const inviteDay={date:'2027-01-05' as const};
    const foreign=activities.find((a)=>a.facts.program?.externalFee===100)!;
    const review=(id:string, extra:Partial<Brief>)=>planCesVisit(request([id],extra)).requestedPasses.groups[0]!;
    assert.equal(review(invite.id,{...inviteDay,confirmedAccess:[invite.id]}).state,'check-access');
    assert.equal(review(invite.id,{...inviteDay,deniedAccess:[invite.id]}).state,'ineligible');
    // 입력 변경(round2, Codex X6): 이 외부 행사는 1/7에 열립니다. 이전 기대값은 1/9 방문의 견적에 1/7 티켓 $100을 합산했는데,
    // 다른 날 회차를 이 방문일 견적에서 빼는 현재 정책과 맞지 않아 해당 날짜로 맞추고, 다른 날이면 합산하지 않는지 따로 확인합니다.
    const festDay={date:'2027-01-07' as const};
    assert.equal(review(foreign.id,{...festDay,budgetPolicy:'limit',budgetUsd:80}).state,'over-limit');
    const cleared=review(foreign.id,{...festDay,confirmedAccess:[foreign.id],heldPass:'none'});
    assert.equal(cleared.state,'confirmed');
    assert.equal(cleared.pass,null);
    assert.equal(cleared.lower,100);
    const otherDay=review(foreign.id,{confirmedAccess:[foreign.id],heldPass:'none'});
    assert.equal(otherDay.state,'not-on-visit');
    assert.equal(otherDay.lower,0);
    // 입력 변경: 1/6 19:00 리셉션은 그날 저녁 가용 시간으로 확인합니다(다른 날·가용 시간 밖 회차는 구매 판단에서 빠집니다).
    const lounge=activities.find((a)=>a.facts.program?.includedAfterApproval)!;
    const evening={date:'2027-01-06' as const,availEnd:'21:00'};
    assert.equal(review(lounge.id,{...evening,confirmedAccess:[lounge.id]}).state,'confirmed');
    assert.equal(review(lounge.id,evening).state,'check-access');
    assert.equal(review(lounge.id,{confirmedAccess:[lounge.id]}).state,'not-on-visit');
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
