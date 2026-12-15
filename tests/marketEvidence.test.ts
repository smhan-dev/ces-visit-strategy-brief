import { it } from 'node:test';
import assert from 'node:assert/strict';
import { planCesRequest, type CesRequest } from '../src/events/ces2027/headless.js';

function run(goal: CesRequest['primary']['goal'], product: string, markets?: string[], standard?: string) {
  return planCesRequest({
    requestId: 'market',
    registrationDate: '2026-12-14',
    heldPass: 'none',
    visitDays: [{ date: '2027-01-07', availStart: '09:00', availEnd: '17:00' }],
    primary: { goal, products: [product], markets, standard },
  });
}
it('Lau의 싱가포르 유통 근거는 미국 시장에 적용하지 않습니다', () => {
  const t = run('distribute', 'audio', ['싱가포르']);
  const p = t.plans.find((p) => p.id === t.recommendedPlanId)!;
  assert.equal(p.id, 'standard');
  assert.equal(p.price.confirmedUpper, 350);
  assert.equal(p.days[0]!.stops[0]!.place.booth, '30632');
  assert.deepEqual(p.days[0]!.stops[0]!.companyIds, ['0013A00001YWENkQAP']);
  const us = run('distribute', 'audio', ['미국']);
  assert.ok(us.goals[0]!.direct.every(m => m.company.id !== '0013A00001YWENkQAP'));
  assert.ok(us.goals[0]!.direct.some(m => m.company.id === '0013000000ii4tUAAQ'));
  const both = run('distribute', 'audio', ['싱가포르', '미국']);
  assert.equal(both.primaryStatus, 'covered');
  const partial = run('distribute', 'audio', ['싱가포르', '일본']);
  assert.equal(partial.primaryStatus, 'partial');
  assert.deepEqual(
    partial.objectives.filter((o) => o.status === 'scheduled').map((o) => o.market),
    ['싱가포르'],
  );
});
it('유통 경험과 방문 권한을 분리하며 제품 간 국가 근거를 섞지 않습니다', () => {
  for (const [product, name, markets] of [
    ['computing', 'TD Synnex', ['미국']],
    ['smart-home', 'Virtual Supply', undefined],
  ] as const) {
    const t = run('distribute', product, markets ? [...markets] : undefined);
    const match = t.goals[0]!.direct.find(m => m.company.name === name);
    assert.ok(match);
    assert.ok(t.plans.every(p => p.days.every(d => d.stops.every(s => !s.companyIds.includes(match.company.id)))));
    if (product === 'computing') assert.equal(t.recommendedPlanId, null);
  }
  assert.equal(run('distribute', 'computing', ['일본']).goals[0]!.direct.length, 0);
  assert.equal(run('distribute', 'smart-home', ['미국']).goals[0]!.direct.length, 0);
});
it('부스·협업 이력·공급사 접수만으로 매입을 권고하지 않습니다', () => {
  for (const [product, name] of [
    ['vehicle-sensor', 'Oshkosh'],
    ['connectivity', 'Serve Robotics'],
    ['computing', 'Newegg'],
  ] as const) {
    const t = run('buy', product);
    assert.ok(t.goals[0]!.conditional.some((m) => m.company.name.includes(name)));
    assert.equal(t.goals[0]!.direct.length, 0);
    assert.equal(t.recommendedPlanId, null);
  }
});
it('배터리 규격, 기술 통합, 사용권, 발표 연결을 개별 검증합니다', () => {
  const battery = run('validate', 'battery', [], 'IEC 62133-2');
  assert.deepEqual(battery.plans[0]!.days[0]!.stops.map(s => s.place.booth).sort(), ['13303', '14116']);
  assert.equal(run('validate', 'battery', [], '기타 미확인 규격').recommendedPlanId, null);
  assert.deepEqual(
    run('license', 'audio').goals[0]!.direct.map((m) => m.company.name),
    ['Bose Corporation', 'Cadence Design Systems Inc.', 'Legato', 'SoundHound AI', 'Whispp B.V.', 'Xperi'],
  );
  assert.equal(run('license', 'wearable').goals[0]!.direct[0]!.company.name, 'Eyeon Medtech BV');
  const health = run('integrate', 'health');
  assert.ok(health.goals[0]!.direct.some((m) => m.company.name === 'Withings'));
  assert.ok(health.checks.every((c) => c.timing.kind === 'flexible'));
});

it('일본의 특정 FPGA 유통과 햅틱 장갑 개발자 프로그램은 범용 거래로 확대하지 않습니다', () => {
  const kaga='0014V00003pQUBsQAO';
  const japan=run('distribute','computing',['일본']).goals[0]!;
  const proof=japan.conditional.find(m=>m.company.id===kaga);
  assert.ok(proof?.capability.supportingRole && proof.missing.length);
  assert.match(proof.capability.evidence.text,/FPGA/);
  assert.ok(!japan.direct.some(m=>m.company.id===kaga));
  const us=run('distribute','computing',['미국']).goals[0]!;
  assert.ok(us.conditional.some(m=>m.company.id===kaga && m.missing.some(reason=>reason.includes('미국'))));
  const xr=run('integrate','wearable').goals[0]!;
  assert.ok(xr.conditional.some(m=>m.company.id==='0014V00002JHpxWQAT' && m.missing.length));
  assert.ok(!xr.direct.some(m=>m.company.id==='0014V00002JHpxWQAT'));
});

it('미국 내 특정 브랜드 로봇 판매 이력은 신규 브랜드 수락이나 매입으로 확대하지 않습니다', () => {
  const id='001Pp00002c6UDdIAM';
  const channel = run('distribute','physical-ai',['미국']).goals[0]!;
  const lead = channel.conditional.find(m=>m.company.id===id);
  assert.ok(lead?.capability.supportingRole && lead.missing.length);
  assert.match(lead.capability.evidence.text,/Pudu/);
  assert.ok(!channel.direct.some(m=>m.company.id===id));
  const buyers=run('buy','physical-ai',['미국']).goals[0]!;
  assert.ok(![...buyers.direct,...buyers.conditional].some(m=>m.company.id===id));
});

it('도로 표시 로봇의 행사 예고만으로 시연 회차나 면담 수락을 만들지 않습니다', () => {
  const id='001Pp00002UvuxfIAB';
  const goal=run('explore','physical-ai').goals[0]!;
  const company=goal.direct.find(m=>m.company.id===id)?.company;
  assert.ok(company?.participation && !company.meeting);
  assert.match(company.participation.text,/도로 표시/);
  assert.ok(company.capabilities.every(c=>c.goal==='explore' && !c.occurrenceIds?.length));
});
