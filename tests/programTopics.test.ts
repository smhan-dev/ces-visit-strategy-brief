import assert from 'node:assert/strict';
import { it } from 'node:test';
import { EXAMPLE_HANBIT } from '../src/data/examples.js';
import { PROGRAM_TOPIC_LABELS } from '../src/data/labels.js';
import { CES_DATASET } from '../src/events/ces2027/program.js';
import { programRows } from '../src/events/ces2027/programFacts.js';
import { planCesTrip } from '../src/events/ces2027/trip.js';

const sessions = CES_DATASET.activities.filter(a => a.facts.program);
it('각 회차의 공식 분야를 보존하고 새 분야에 한국어 이름이 빠지면 알립니다', () => {
  const byOccurrence = new Map(sessions.map(a => [a.facts.program!.id, a]));
  const published = programRows.filter(row => row.topics.length);
  assert.ok(published.length > 300);
  for (const row of published) {
    const session = byOccurrence.get(row.id)!;
    const official = session.planner.topics.filter(t => Object.hasOwn(PROGRAM_TOPIC_LABELS, t));
    assert.deepEqual(official, [...new Set(row.topics)], row.id);
  }
  const saved = byOccurrence.get('CES27-74f11a6f24778434')!;
  assert.equal(saved.id, 'session-sdv-scale');
  assert.ok(saved.planner.topics.includes('sdv'));
  assert.equal(saved.facts.access.kind, 'track');
});

it('1월 7일의 AI 인프라 단독 의뢰에서 기술 회차를 찾고 일반 AI 행사를 일괄 포함하지 않습니다', () => {
  const trip = planCesTrip({
    ...EXAMPLE_HANBIT, date:'2027-01-07', availStart:'09:00', availEnd:'17:00',
    targets: [], interests:['ai-engineering'], productCategory:'other', productName:'',
    counterpart:'product-provider', budgetUsd:null,
  });
  const standard = trip.plans.find(plan => plan.id === 'standard')!;
  const selected = standard.days[0]!.stops;
  assert.ok(selected.length > 0);
  for (const stop of selected) {
    const activity = sessions.find(a => a.id === stop.activityId)!;
    assert.ok(activity.planner.topics.includes('Artificial Intelligence'));
    assert.equal(activity.facts.access.kind,'standard');
  }
  const commerce = sessions.find(a => a.id === 'CES27-e5be768d9c4f6409')!;
  assert.ok(commerce.planner.topics.includes('Artificial Intelligence'));
  assert.ok(!commerce.planner.topics.includes('ai-engineering'));
});

it('공식 분야로만 찾은 발표의 원문·입장 조건과 추천 사유가 이어집니다', () => {
  const trip = planCesTrip({
    ...EXAMPLE_HANBIT, date:'2027-01-07', availStart:'09:00', availEnd:'09:40',
    targets:[], interests:['Food Tech'], productCategory:'other', productName:'',
    counterpart:'product-provider', budgetUsd:null,
  });
  const paid = trip.plans.find(plan => plan.id === 'tracks')!;
  assert.equal(paid.price.state,'unconfirmed');
  assert.ok(paid.days[0]!.stops.some(stop => stop.activityId === 'CES27-0397740295b3c6c1'
    && stop.reasons.some(reason => reason.includes('식품 기술'))));
});
