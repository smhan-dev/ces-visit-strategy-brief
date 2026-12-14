import {describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {EXAMPLE_HANBIT} from '../src/data/examples.js';
import type {Brief} from '../src/engine/types.js';
import {routeBooths} from '../src/events/ces2027/movement.js';
import {visitChoices,shuttleLeg} from '../src/events/ces2027/visits.js';
import {planCesVisit} from '../src/events/ces2027/plan.js';
import {CES_DATASET} from '../src/events/ces2027/program.js';
import {visitFacts} from '../src/events/ces2027/visitFacts.js';
import {companies} from '../src/events/ces2027/companyFacts.js';

const manti = '0014V00001gaXFvQAM';
const tunoptix = '001Pp00001Q9KMmIAN';
const food: Brief = {...EXAMPLE_HANBIT, date:'2027-01-07', heldPass:'standard', interests:[], targets:[],
  productCategory:'food-analysis', counterpart:'integration-partner', productName:'식품 검사기'};

describe('추천 기업에서 방문 선택', () => {
  it('원장의 기업별 배정을 유지하고 공동관은 한 곳으로 계산합니다', () => {
    assert.deepEqual(visitFacts.map(r => r.id), companies.map(c => c.id));
    assert.deepEqual(visitFacts.map(r => r.places.length), companies.map(c => c.locations.length));
    const publicVisits = visitFacts.filter(r => r.places.some(p => p.zone));
    const expected = new Set(publicVisits.flatMap(r => r.places.filter(p => p.zone)
      .map(p => JSON.stringify([p.floor, p.level, p.number]))));
    const booths = CES_DATASET.activities.filter(a => a.type === 'booth' && !routeBooths.includes(a));
    assert.equal(booths.length, expected.size);
    assert.ok(publicVisits.length >= 169 && booths.length >= 125);
    const a = visitChoices(manti)[0]!;
    assert.match(a.label,/네덜란드 공동관 62100/);
    const paired = visitFacts.filter((r)=>r.places.some((p)=>p.number==='62100')).flatMap((r)=>visitChoices(r.id).filter((v)=>v.activityId));
    assert.equal(new Set(paired.map((v)=>v.activityId)).size,1);
    const b=visitChoices(tunoptix).find((v)=>v.id.endsWith('/meeting'))!;
    const p=planCesVisit({...food,companyVisits:[a.id,b.id]});
    assert.equal(p.visits.length,2);
    assert.deepEqual(p.rec.options[0]!.stops.map((s)=>s.activityId),[a.activityId]);
    assert.equal(p.rec.options[0]!.pass.options[0]!.spend.known,0);
    assert.ok(!b.activityId);
    assert.equal(planCesVisit({...food,companyVisits:[a.id],excludedBooths:['ces-2027/'+manti]}).visits.length,0);
  });
  it('공개 부스, 시연 예고, 행사 면담 신청과 연도 상충을 구분합니다', () => {
    for (const [id, number] of [['00130000008RshUAAS','52039'], ['0014V00003nlZP6QAM','13312']] as const) {
      const choices = visitChoices(id);
      assert.ok(choices.some(v => v.activityId && v.label.includes(number)));
      for (const suffix of ['/meeting', '/demo']) {
        const pending = choices.find(v => v.id.endsWith(suffix));
        assert.ok(pending && !pending.activityId);
      }
    }
    const xperi = visitChoices('0013000001KaMLDAA3');
    assert.ok(xperi.some(v => v.activityId && v.label.includes('4140')));
    const request = xperi.find(v => v.id.endsWith('/meeting'));
    assert.ok(request && !request.activityId);
    assert.ok(request.sources.some(s => s.url.includes('xperi.com/ces-2027')));
  });
  it('전시장 개장일과 마지막 날 16시 폐장을 지킵니다', () => {
    const p = (date: Brief['date'],availStart:string) => planCesVisit({...food,date,availStart,availEnd:'18:00',companyVisits:[visitChoices(manti)[0]!.id]});
    assert.equal(p('2027-01-05','10:00').rec.options.length,0);
    assert.equal(p('2027-01-09','15:45').rec.options.length,0);
    assert.equal(p('2027-01-09','15:35').rec.options[0]!.stops[0]!.end,960);
  });
  it('셔틀은 두 캠퍼스 사이의 운행 시간에만 표시하며 배차와 총시간을 구분합니다', () => {
    const p=CES_DATASET.activities.find((a)=>a.id===visitChoices(manti)[0]!.activityId)!;
    const q=CES_DATASET.activities.find((a)=>a.id==='booth-sonatus')!;
    const leg=shuttleLeg(p,q,'2027-01-07',700,780)!;
    assert.match(leg.text,/Sands Avenue.*Central Plaza/);
    assert.match(leg.text,/배차 10분/);
    assert.match(leg.text,/이동시간은 미확인/);
    assert.equal(shuttleLeg(p,p,'2027-01-07',700,780),null);
    assert.equal(shuttleLeg(q,p,'2027-01-09',1020,1140),null);
  });
});
