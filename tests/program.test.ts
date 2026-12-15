import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EVENT, PLAN_CONFIG } from '../src/config.js';
import { EXAMPLE_HANBIT } from '../src/data/examples.js';
import { SESSIONS } from '../src/data/sample.js';
import { evaluateEligibility } from '../src/engine/eligibility.js';
import { buildMapModel } from '../src/engine/mapModel.js';
import type { Activity, Brief, HeldPass } from '../src/engine/types.js';
import { shortVerdict } from '../src/engine/verdict.js';
import { planCesVisit } from '../src/events/ces2027/plan.js';
import { CES_DATASET as ds } from '../src/events/ces2027/program.js';
import { programRows } from '../src/events/ces2027/programFacts.js';

const sessions = ds.activities.filter((a) => a.facts.program);
function briefFor(activity: Activity, heldPass: HeldPass): Brief {
  const t = activity.facts.timing;
  if (t.kind !== 'fixed') throw new Error('고정 회차가 필요합니다.');
  return { ...EXAMPLE_HANBIT, interests: [], interestCompanies: [], registrationDate: '2026-12-07',
    date: t.date, availStart: '00:00', availEnd: '23:59', heldPass,
    targets: [{kind: 'session', refId: activity.id, priority: 'must'}] };
}

describe('CES 공개 일정에서 고객 방문안까지', () => {
  it('401회가 날짜별로 한 번씩 연결되고 기존 선택 8개가 유지됩니다', () => {
    assert.equal(new Set(sessions.map((a) => a.id)).size, 401);
    assert.deepEqual(EVENT.supportedDates.map((day) => sessions.filter((a) => a.facts.timing.kind === 'fixed' && a.facts.timing.date === day).length),
      [3, 49, 122, 140, 84, 3]);
    for (const old of SESSIONS) assert.ok(sessions.some((a) => a.id === old.id && old.facts.sources.some((source) => source.url === a.facts.sources[0]?.url)));
    for (const row of programRows) {
      const found = sessions.find((a) => a.facts.program?.id === row.id)!;
      assert.deepEqual(found.facts.timing, {kind: 'fixed', date: row.date, start: row.start, end: row.end});
      assert.equal(found.facts.sources[0]?.url, row.sources[0]);
      if (row.locationHold || !['패스 포함', '유료 트랙', '별도 교육'].includes(row.access)) {
        assert.equal(evaluateEligibility(found, briefFor(found, 'premium'), PLAN_CONFIG).eligible, false, row.id);
      }
    }
    assert.equal(sessions.filter((a) => a.facts.program?.locationHold).length, 24);
  });

  it('Premium 보유자가 각 회차를 하나씩 지정하면 341회가 방문안에 들어가고 60회는 근거와 함께 보류됩니다', () => {
    let placed = 0;
    for (const activity of sessions) {
      const brief = briefFor(activity, 'premium');
      const result = planCesVisit({...brief, budgetUsd: null}).rec;
      const included = result.options.some((o) => o.stops.some((s) => s.activityId === activity.id));
      const expected = activity.facts.venue.disclosed &&
        ['standard', 'track', 'separate-ticket'].includes(activity.facts.access.kind);
      assert.equal(included, expected, activity.facts.title);
      if (included) placed++;
      else assert.ok(result.exclusions.some((e) => e.activityId === activity.id && e.isTarget && e.reasons.length));
    }
    assert.equal(placed, 341);
    assert.equal(sessions.length - placed, 60);
  });

  it('검토한 기업 13곳과 회차 20개를 원장의 등록 번호로 연결합니다', () => {
    const linked = sessions.flatMap((a) => a.facts.program!.registrations.map((r) => ({r, a})));
    assert.equal(new Set(linked.map(({r}) => r.id)).size, 13);
    assert.equal(new Set(linked.map(({a}) => a.id)).size, 20);
    assert.equal(linked.length, 21);
    const health = linked.filter(({a}) => a.facts.program!.id === 'CES27-8e2bc83576d41861');
    assert.deepEqual(health.map(({r}) => r.id).sort(), ['0013000001KYVVKAA5', '0013A00001eZMptQAG']);
    const signapse = linked.find(({r}) => r.name === 'Signapse')!;
    assert.equal(signapse.a.facts.title, 'Accessibility Reimagined with AI');
    assert.ok(signapse.a.facts.sources[0]!.url.includes('/schedule/'));
  });

  it('The Invisible Health System은 시간·장소·패스를 따로 판단합니다', () => {
    const a = sessions.find((a) => a.facts.title === 'The Invisible Health System')!;
    const premium = planCesVisit(briefFor(a, 'premium')).rec.options[0]!;
    assert.ok(premium.stops.some((s) => s.activityId === a.id && s.start === 900));
    assert.equal(premium.pass.options[0]!.spend.known, 0);
    assert.equal(premium.pass.options[0]!.spend.unknown.length, 0);
    assert.equal(buildMapModel(premium, ds).orderOnly, true);
    const standard = planCesVisit(briefFor(a, 'standard')).rec.options[0]!;
    assert.ok(standard.pass.options[0]!.spend.unknown.length > 0);
    assert.equal(standard.pass.options[0]!.budget.status, 'undetermined');
  });

  it('1월 9일 별도 교육은 Premium에도 495달러이며 겹치는 두 회차에 중복 청구하지 않습니다', () => {
    const trainings = sessions.filter((a) => a.facts.access.kind === 'separate-ticket');
    assert.equal(trainings.length, 2);
    for (const held of ['none', 'standard', 'premium'] as const) {
      const brief = briefFor(trainings[0]!, held);
      brief.targets.push({kind: 'session', refId: trainings[1]!.id, priority: 'must'});
      const rec = planCesVisit(brief).rec;
      assert.equal(rec.status, 'conflict');
      for (const plan of rec.options) {
        assert.equal(plan.stops.length, 1);
        assert.equal(plan.pass.options[0]!.spend.known, held === 'none' ? 845 : 495);
        assert.equal(plan.costs[0]!.rows.find((r) => r.kind === 'addon')!.amount, 495);
        assert.equal(plan.costs[0]!.knownSubtotal, plan.pass.options[0]!.spend.known);
      }
    }
    const rec = planCesVisit(briefFor(trainings[0]!, 'premium')).rec;
    assert.match(shortVerdict(rec, ds), /495/);
  });

  it('초청 리셉션·미디어 전용·층 상충은 회차를 선택해도 확정 일정에서 빠집니다', () => {
    for (const a of [
      sessions.find((a) => a.facts.title === 'NielsenIQ Private Cocktail Reception')!,
      sessions.find((a) => a.facts.program!.admission === '미디어 전용')!,
      sessions.find((a) => a.facts.program!.locationHold === '층 표기 상충')!,
    ]) {
      const rec = planCesVisit(briefFor(a, 'premium')).rec;
      assert.ok(rec.exclusions.some((x) => x.activityId === a.id && x.isTarget));
      assert.ok(rec.options.every((o) => !o.stops.some((s) => s.activityId === a.id)));
    }
  });
});
