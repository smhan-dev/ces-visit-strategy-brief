import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { recommend } from '../src/engine/recommend.js';
import { classifySessions } from '../src/engine/sessionPicker.js';
import { emptyDraft, FIELD_STEP, reconcileErrors, validateAll, validateStep, briefToDraft, type BriefDraft } from '../src/engine/validate.js';
import { optionTitles, shortActivityName, shortVerdict } from '../src/engine/verdict.js';
import { planFromBrief } from '../src/engine/plan.js';
import { EXAMPLE_HANBIT, withSessionMust } from '../src/data/examples.js';
import { SAMPLE_DATASET } from '../src/data/sample.js';
import { PLAN_CONFIG } from '../src/config.js';

const ds = SAMPLE_DATASET;
const SDV = 'session-sdv-scale';
const EY = 'session-ey-disposable-car';
const act = (id: string) => ds.activities.find((a) => a.id === id)!;

describe('질문 순서: 목적 → 일정·예산 → 발표·미팅', () => {
  it('모든 오류의 단계가 FIELD_STEP과 같다', () => {
    const d: BriefDraft = { ...emptyDraft(), availEnd: '09:00', budgetText: 'abc', transportText: '-1', interestOtherOn: true, interestOther: '' };
    const { errors } = validateAll(d);
    assert.ok(errors.length >= 5);
    for (const e of errors) assert.equal(e.step, FIELD_STEP[e.field], `${e.field}`);
  });

  it('일정·예산 항목은 2단계, 목적 항목은 1단계', () => {
    for (const f of ['date', 'availStart', 'availEnd', 'registrationDate', 'budget', 'transport', 'meals'] as const) assert.equal(FIELD_STEP[f], 2, f);
    for (const f of ['productCategory', 'counterpart', 'nextStep', 'role', 'outcome'] as const) assert.equal(FIELD_STEP[f], 1, f);
  });

  it('빈 브리프 1단계 오류는 필수 질문 5개', () => {
    assert.deepEqual(
      validateStep(emptyDraft(), 1).map((e) => e.field),
      ['productCategory', 'counterpart', 'nextStep', 'role', 'outcome'],
    );
  });
});

describe('오류 다시 맞추기(reconcileErrors)', () => {
  it('고친 항목은 빠지고 남은 항목만 남는다', () => {
    const d = emptyDraft();
    const shown = validateStep(d, 1);
    const fixed = { ...d, counterpart: 'validation-partner' as const };
    const next = reconcileErrors(shown, validateStep(fixed, 1));
    assert.equal(next.length, shown.length - 1);
    assert.ok(!next.some((e) => e.field === 'counterpart'));
  });

  it('입력 중에는 보이지 않던 오류를 새로 만들지 않는다', () => {
    const d: BriefDraft = { ...briefToDraft(EXAMPLE_HANBIT), availEnd: '09:00' };
    const shown = validateStep(d, 2);
    assert.deepEqual(shown.map((e) => e.field), ['availEnd']);
    const typing = { ...d, budgetText: 'abc' };
    assert.ok(validateStep(typing, 2).some((e) => e.field === 'budget'), '제출하면 예산 오류가 생긴다');
    assert.deepEqual(reconcileErrors(shown, validateStep(typing, 2)).map((e) => e.field), ['availEnd']);
  });

  it('보이는 오류의 문구는 지금 값 기준으로 갱신한다', () => {
    const d: BriefDraft = { ...briefToDraft(EXAMPLE_HANBIT), budgetText: '' };
    const shown = validateStep(d, 2);
    const now = validateStep({ ...d, budgetText: 'abc' }, 2);
    const r = reconcileErrors(shown, now);
    assert.equal(r.length, 1);
    assert.equal(r[0]!.message, now.find((e) => e.field === 'budget')!.message);
  });
});

describe('결과 첫 문장(shortVerdict)과 비교안 이름(optionTitles)', () => {
  const W218 = { kind: 'session' as const, refId: SDV, priority: 'must' as const };
  const DSPACE = { kind: 'booth' as const, refId: 'booth-dspace', priority: 'must' as const };
  const sensor = { ...EXAMPLE_HANBIT, productCategory: 'vehicle-sensor' as const, counterpart: 'validation-partner' as const, nextStep: 'demo' as const, availStart: '10:00', availEnd: '17:00', interests: [] };

  it('부스만 필수: Standard 금액을 밝힌다', () => {
    assert.equal(shortVerdict(recommend(EXAMPLE_HANBIT), ds), 'Standard 패스($149)로 필수 일정을 모두 넣을 수 있습니다.');
  });

  it('W218 필수: 추천을 단정하지 않고 선택을 가르는 사실을 말한다', () => {
    const r = recommend(withSessionMust(EXAMPLE_HANBIT));
    assert.equal(shortVerdict(r, ds), 'W218 발표는 Standard 패스로 입장할 수 없습니다.');
  });

  it('충돌·빈 결과는 엔진 원문을 그대로 쓴다', () => {
    const r = recommend({ ...EXAMPLE_HANBIT, interests: [], targets: [] });
    assert.equal(r.status, 'empty');
    assert.equal(shortVerdict(r, ds), r.headline);
  });

  it('발표를 빼는 더 싼 안이 있으면 ‘발표 유지’와 ‘비용 절감’으로 부른다', () => {
    const { rec } = planFromBrief({ ...sensor, targets: [W218, DSPACE] });
    assert.deepEqual(rec.options.map((o) => o.title), ['발표 유지', '비용 절감']);
    assert.equal(rec.options[0]!.moves, rec.options[1]!.moves, '두 안의 이동 횟수가 같으면 ‘이동 최소’라 부르지 않는다');
    assert.deepEqual(rec.options[1]!.mustMissed, [SDV]);
  });

  it('이동이 실제로 적은 안만 ‘이동 최소’', () => {
    const { rec } = planFromBrief({ ...EXAMPLE_HANBIT, targets: [...EXAMPLE_HANBIT.targets, W218] });
    const names = rec.options.map((o) => o.title);
    assert.deepEqual(names, ['발표 유지', '비용 절감', '이동 최소']);
    const moves = rec.options.find((o) => o.title === '이동 최소')!.moves;
    assert.ok(moves < rec.options[0]!.moves);
  });

  // 기대값 변경: 두 안이 같은 필수 일정을 모두 담으면 ‘필수 일정 유지’로는 차이를 설명할 수 없으므로
  // 기본안은 다른 안에 없는 활동으로 부른다(1·2차 검토의 안 이름 요구).
  it('필수를 빼는 안이 없으면 기본안은 더 담은 활동으로 부르고, 이름은 서로 겹치지 않는다', () => {
    const r = recommend(EXAMPLE_HANBIT);
    const t = optionTitles(r, ds);
    assert.equal(r.options.length, 2);
    assert.ok(r.options.every((o) => o.mustMissed.length === 0));
    assert.equal(t.get(r.options[0]!.id), 'Azure Ballroom 발표 포함');
    assert.equal(t.get(r.options[1]!.id), '이동 최소');
    assert.equal(new Set(t.values()).size, r.options.length);
    for (const v of t.values()) assert.doesNotMatch(v, /목적 우선|부분 충족/);
  });

  it('짧은 이름: 발표는 방(W218), 부스는 회사·번호', () => {
    assert.equal(shortActivityName(act(SDV), ds), 'W218 발표');
    assert.match(shortActivityName(act('booth-sonatus'), ds), /Sonatus 부스 #5925/);
  });
});

describe('발표 고르기 분류(classifySessions)', () => {
  const base = { date: '2027-01-06', availStart: '10:30', availEnd: '16:00' };

  it('방문일을 바꿔도 필수 발표를 지우지 않고 다른 날로 표시한다', () => {
    const targets = [{ kind: 'session' as const, refId: SDV, priority: 'must' as const }];
    const day = (act(SDV).facts.timing as { date: string }).date;
    const other = day === '2027-01-06' ? '2027-01-07' : '2027-01-06';
    const g = classifySessions({ ...base, date: other, targets }, ds, PLAN_CONFIG);
    const c = g.otherDate.find((x) => x.activity.id === SDV);
    assert.ok(c, '다른 날 목록에 남는다');
    assert.equal(c!.priority, 'must');
    assert.equal(c!.onDate, false);
  });

  it('같은 날 필수 발표와 시간이 겹치면 충돌로 표시한다', () => {
    const sdv = act(SDV).facts.timing as { date: string; start: string; end: string };
    const ey = act(EY).facts.timing as { date: string; start: string; end: string };
    assert.equal(sdv.date, ey.date, '두 발표가 같은 날(표본 전제)');
    const g = classifySessions({ ...base, date: sdv.date, availStart: '09:00', availEnd: '18:00', targets: [{ kind: 'session', refId: SDV, priority: 'must' }] }, ds, PLAN_CONFIG);
    const eyChoice = g.onDate.find((x) => x.activity.id === EY)!;
    const r = recommend({ ...withSessionMust(EXAMPLE_HANBIT), availStart: '09:00', availEnd: '18:00', targets: [{ kind: 'session', refId: SDV, priority: 'must' }, { kind: 'session', refId: EY, priority: 'must' }] });
    const together = r.options.some((o) => o.mustMet.includes(SDV) && o.mustMet.includes(EY));
    // 분류의 충돌 표시는 루트 엔진의 판단과 같아야 한다
    assert.equal(eyChoice.conflictsWith.includes(SDV), !together);
  });

  it('방문일 발표는 시간순, 가용 시간 밖은 표시만 한다', () => {
    const g = classifySessions({ ...base, availStart: '12:00', availEnd: '13:00', targets: [] }, ds, PLAN_CONFIG);
    const starts = g.onDate.map((c) => (c.activity.facts.timing as { start: string }).start);
    assert.deepEqual([...starts].sort(), starts);
    assert.ok(g.onDate.some((c) => c.outsideHours));
    assert.ok(g.onDate.every((c) => c.priority === null));
  });
});
