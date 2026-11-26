import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { discoverBooths } from '../src/engine/discover.js';
import { safeHttpsUrl, validateExhibitorRecords, type ExhibitorRecord } from '../src/engine/exhibitors.js';
import { buildMapModel } from '../src/engine/mapModel.js';
import { buildMemo } from '../src/engine/memo.js';
import { planFromBrief } from '../src/engine/plan.js';
import { parseInterestCompanies } from '../src/engine/names.js';
import { briefToDraft, validateAll } from '../src/engine/validate.js';
import { EXAMPLE_HANBIT, withSessionMust } from '../src/data/examples.js';
import { EXHIBITOR_RECORDS } from '../src/data/exhibitors.js';
import { SAMPLE_DATASET, SAMPLE_EXHIBITORS } from '../src/data/sample.js';
import { sanitizeDraft } from '../src/store.js';
import type { Brief, RouteOption } from '../src/engine/types.js';

const b = (over: Partial<Brief>): Brief => ({ ...EXAMPLE_HANBIT, ...over });
const ids = (o: RouteOption) => o.stops.map((s) => s.activityId);
const SONATUS = 'booth-sonatus';
const DSPACE = 'booth-dspace';
const SDV = 'session-sdv-scale';

/** 시나리오 A: 관심 기업명 없이 차량용 센서 / 기술 검증 파트너 / 공동 검증 논의 */
const A = b({
  companyName: '',
  productCategory: 'vehicle-sensor',
  productName: '',
  counterpart: 'validation-partner',
  nextStep: 'joint-validation',
  interestCompanies: [],
  targets: [],
});
/** 시나리오 B: A의 제품·날짜·예산 유지, 상대·다음 단계만 변경 */
const B = b({ ...A, counterpart: 'distributor', nextStep: 'sample-supply' });

/** 테스트 전용 합성 전시사(유통 근거 보유). 표본 데이터에는 넣지 않는다. */
const TEST_DISTRIBUTOR: ExhibitorRecord = {
  facts: {
    id: 'test-distributor',
    name: 'Test Distributor (테스트 전용)',
    eventYear: 2027,
    products: [{ text: '차량용 센서 유통', sourceIds: ['t1'] }],
    location: { status: 'confirmed', zone: 'lvcc-west', hall: 'LVCC West Hall', booth: '#9001', sourceIds: ['t1'] },
    roleEvidence: [{ role: 'distributor', basis: 'official-statement', text: '공식 자료에 해외 유통 파트너 모집을 밝힘(테스트 데이터).', sourceIds: ['t1'] }],
    sources: [{ id: 't1', label: 'test', url: 'https://example.com/test-distributor', verifiedAt: '2026-11-26', supports: ['participation', 'product', 'location', 'role'] }],
  },
  operator: {
    productLinks: [{ product: 'vehicle-sensor', text: '센서 유통 조건을 확인할 만합니다.' }],
    nextSteps: ['sample-supply'],
    questions: { default: '샘플 공급 조건은 무엇입니까?' },
    topics: [],
    roles: [],
    outcomes: [],
  },
};

describe('시나리오 A: 기술 검증 목적', () => {
  const d = discoverBooths(A, SAMPLE_EXHIBITORS);
  it('차량 센서 검증과 연결할 공식 근거가 있는 부스만 나온다', () => {
    assert.equal(d.status, 'ok');
    assert.deepEqual(d.candidates.map((c) => c.name), ['dSPACE']);
    const c = d.candidates[0]!;
    assert.equal(c.locationText, 'LVCC West Hall #4401');
    assert.ok(c.products.every((p) => p.sources.length > 0 && p.sources.every((s) => s.url.startsWith('https://') && s.verifiedAt === '2026-11-26')));
  });
  it('추천 이유와 현장 질문이 각각 있고, 협업·미팅을 확정처럼 쓰지 않는다', () => {
    const c = d.candidates[0]!;
    assert.match(c.whyFit, /우리 제품\(차량용 센서\)/);
    assert.match(c.whyFit, /차량 시뮬레이션·HIL\/SIL 검증/);
    assert.equal(c.question, '당사 센서 데이터를 귀사의 검증 환경에서 시험하려면 어떤 형식과 조건이 필요합니까?');
    const all = [c.whyFit, c.question, c.nextStepNote, ...c.roleEvidence.map((r) => r.text)].join(' ');
    assert.doesNotMatch(all, /확정됐|확정되었|미팅이 잡|협업이 확정|협업 확정/);
    assert.match(c.roleEvidence[0]!.text, /확인되지 않았습니다/);
  });
  it('Sonatus는 차량용 센서와 연결 근거가 없어 빠진다', () => {
    assert.ok(!d.candidates.some((c) => c.name === 'Sonatus'));
  });
});

describe('시나리오 B: 해외 유통 목적(핵심)', () => {
  it('유통 역할 근거가 없으면 비어 있고 ‘검증된 후보 부족’ 사유를 한 줄로 보인다', () => {
    const d = discoverBooths(B, SAMPLE_EXHIBITORS);
    assert.equal(d.status, 'insufficient');
    assert.deepEqual(d.candidates, []);
    assert.ok(d.shortfall && !d.shortfall.includes('\n'));
    assert.match(d.shortfall!, /해외 유통사의 근거\(유통·판매 대행 역할\)를 한 곳도 확인하지 못했습니다/);
    assert.doesNotMatch(d.shortfall!, /dSPACE|Sonatus/, 'A의 후보 이름을 다시 보이지 않음');
  });
  it('A의 기업명을 관심 기업에 직접 넣어도, 우리 회사명·업종을 바꿔도 판정이 같다', () => {
    const base = discoverBooths(B, SAMPLE_EXHIBITORS);
    for (const variant of [
      { interestCompanies: ['dSPACE'] },
      { interestCompanies: ['dspace', 'Sonatus'] },
      { companyName: 'dSPACE', industry: 'sensor-semi' as const },
    ]) {
      const d = discoverBooths({ ...B, ...variant }, SAMPLE_EXHIBITORS);
      assert.equal(d.status, 'insufficient');
      assert.deepEqual(d.candidates, []);
      assert.equal(d.shortfall, base.shortfall);
    }
    const named = discoverBooths({ ...B, interestCompanies: ['dSPACE'] }, SAMPLE_EXHIBITORS);
    assert.equal(named.interestChecks[0]!.isCandidate, false);
    assert.match(named.interestChecks[0]!.text, /기업명을 입력한 것만으로 상대 유형을 인정하지 않습니다/);
  });
  it('A에서 담은 부스는 B 목적에서 선택·루트에 남지 않는다', () => {
    const p = planFromBrief({ ...B, targets: [{ kind: 'booth', refId: DSPACE, priority: 'must' }] });
    assert.deepEqual(p.selection.picked, []);
    assert.deepEqual(p.selection.dropped.map((x) => x.activityId), [DSPACE]);
    for (const o of p.rec.options) assert.ok(!ids(o).includes(DSPACE));
  });
  it('유통 근거를 갖춘 테스트 전시사 한 곳만 추천된다(테스트 데이터만)', () => {
    const v = validateExhibitorRecords([...EXHIBITOR_RECORDS, TEST_DISTRIBUTOR]);
    assert.equal(v.issues.filter((i) => i.rejected).length, 0);
    const d = discoverBooths(B, v.exhibitors);
    assert.deepEqual(d.candidates.map((c) => c.exhibitorId), ['test-distributor']);
    assert.ok(!SAMPLE_EXHIBITORS.some((e) => e.id === 'test-distributor'), '표본에는 넣지 않음');
    const p = planFromBrief({ ...B, targets: [{ kind: 'booth', refId: 'booth-test-distributor', priority: 'must' }] }, { exhibitors: v.exhibitors });
    assert.ok(ids(p.rec.options[0]!).includes('booth-test-distributor'));
  });
  it('후보가 없어도 필수 세션이 있으면 세션 중심 루트를 계산한다', () => {
    const p = planFromBrief({ ...B, targets: [{ kind: 'session', refId: SDV, priority: 'must' }] });
    assert.equal(p.discovery.status, 'insufficient');
    assert.equal(p.rec.status, 'ok');
    assert.ok(ids(p.rec.options[0]!).includes(SDV));
  });
});

describe('시나리오 C: 부스 제외와 필수 발표 유지', () => {
  const withBooth = b({
    targets: [
      { kind: 'booth', refId: SONATUS, priority: 'must' },
      { kind: 'booth', refId: SONATUS, priority: 'must' },
      { kind: 'booth', refId: SONATUS, priority: 'nice' },
      { kind: 'session', refId: SDV, priority: 'must' },
      { kind: 'meeting', refId: 'sonatus', priority: 'nice' },
    ],
  });
  const excluded: Brief = { ...withBooth, targets: withBooth.targets.filter((t) => t.kind !== 'booth'), excludedBooths: [SONATUS] };

  it('제외 전: 부스는 한 번만, W218 필수 발표와 트랙 요건 함께', () => {
    const p = planFromBrief(withBooth);
    assert.deepEqual(p.selection.picked, [SONATUS]);
    const o = p.rec.options[0]!;
    assert.equal(ids(o).filter((x) => x === SONATUS).length, 1);
    assert.ok(ids(o).includes(SDV));
    assert.equal(o.pass.mode, 'standard-or-premium');
    assert.deepEqual(o.pass.trackIds, ['connect2car']);
    assert.match(buildMemo(p.selection.brief, p.rec, o, p.dataset), /Sonatus 부스 #5925/);
  });

  it('제외 후: 부스는 시간표·지도·메모에서 빠지고 W218과 패스 요건은 남는다', () => {
    const p = planFromBrief(excluded);
    assert.deepEqual(p.selection.picked, []);
    for (const o of p.rec.options) {
      assert.ok(!ids(o).includes(SONATUS));
      assert.ok(buildMapModel(o, p.dataset).pins.every((pin) => pin.activityId !== SONATUS));
      assert.doesNotMatch(buildMemo(p.selection.brief, p.rec, o, p.dataset), /#5925/);
      assert.ok(o.extras.every((x) => x.activityId !== SONATUS));
    }
    const o = p.rec.options[0]!;
    assert.ok(ids(o).includes(SDV));
    assert.equal(o.stops.find((s) => s.activityId === SDV)!.isMust, true);
    assert.equal(o.pass.mode, 'standard-or-premium');
    assert.equal(o.pass.options.find((x) => x.id === 'standard-tracks')!.budget.status, 'undetermined');
  });

  it('제외가 담기보다 우선하고, 다시 담으면 한 번만 반영된다', () => {
    const conflicted = planFromBrief({ ...withBooth, excludedBooths: [SONATUS] });
    for (const o of conflicted.rec.options) assert.ok(!ids(o).includes(SONATUS));
    const again = planFromBrief({ ...excluded, excludedBooths: [], targets: [...excluded.targets, { kind: 'booth', refId: SONATUS, priority: 'must' }, { kind: 'booth', refId: SONATUS, priority: 'must' }] });
    for (const o of again.rec.options) assert.ok(ids(o).filter((x) => x === SONATUS).length <= 1);
    assert.equal(ids(again.rec.options[0]!).filter((x) => x === SONATUS).length, 1);
  });
});

describe('시나리오 D: 기존 가격·동선 계산 보존(같은 경로)', () => {
  it('Sonatus 부스만: Standard $149 / W218 필수: Connect2Car 또는 Premium, 예산 $300 판단 보류', () => {
    const booth = planFromBrief(EXAMPLE_HANBIT).rec.options[0]!;
    assert.equal(booth.pass.mode, 'standard-only');
    assert.equal(booth.pass.options[0]!.spend.known, 149);
    const sess = planFromBrief(withSessionMust(EXAMPLE_HANBIT)).rec.options[0]!;
    assert.deepEqual(sess.pass.options.map((p) => p.id), ['standard-tracks', 'premium']);
    assert.equal(sess.pass.options[0]!.budget.status, 'undetermined');
    assert.equal(sess.pass.options[1]!.budget.status, 'over');
  });
  it('예시와 직접 입력(같은 조건)은 같은 결과', () => {
    const direct = validateAll(briefToDraft(EXAMPLE_HANBIT)).brief!;
    assert.deepEqual(planFromBrief(direct).rec, planFromBrief(EXAMPLE_HANBIT).rec);
  });
});

describe('전시사 데이터 검사', () => {
  const base = TEST_DISTRIBUTOR;
  const variant = (f: (r: ExhibitorRecord) => void): ExhibitorRecord => {
    const r = JSON.parse(JSON.stringify(base)) as ExhibitorRecord;
    f(r);
    return r;
  };

  it('표본 전시사는 모두 통과하고 결과는 동결된다', () => {
    const v = validateExhibitorRecords(EXHIBITOR_RECORDS);
    assert.equal(v.issues.length, 0);
    assert.ok(Object.isFrozen(v.exhibitors) && Object.isFrozen(v.exhibitors[0]!.products[0]!));
    assert.throws(() => {
      (v.exhibitors[0] as unknown as { name: string }).name = 'changed';
    });
  });

  it('잘못된 출처 주소는 확정 사실로 쓰지 않는다', () => {
    for (const url of ['javascript:alert(1)', 'http://example.com/x', 'https://user:pw@example.com/', 'not a url', 'https://exa mple.com']) {
      const v = validateExhibitorRecords([variant((r) => (r.facts.sources[0]!.url = url))]);
      assert.equal(v.exhibitors.length, 0, url);
      assert.ok(v.issues[0]!.rejected);
    }
    assert.equal(safeHttpsUrl('https://www.ces.tech/schedule/x/'), 'https://www.ces.tech/schedule/x/');
    assert.equal(safeHttpsUrl('javascript:alert(1)'), null);
  });

  it('필수 필드가 빠진 전시사는 제외하고 화면 계산을 멈추지 않는다', () => {
    const broken = [
      variant((r) => ((r.facts as unknown as Record<string, unknown>).name = '')),
      variant((r) => (r.facts.eventYear = 2026)),
      variant((r) => (r.facts.products = [])),
      variant((r) => ((r.operator.questions as unknown as Record<string, unknown>).default = '')),
      variant((r) => (r.facts.sources[0]!.verifiedAt = '2026-13-40')),
      null,
      'garbage',
      { facts: {} },
    ];
    const v = validateExhibitorRecords([...EXHIBITOR_RECORDS, ...broken]);
    assert.deepEqual(v.exhibitors.map((e) => e.id), ['sonatus', 'dspace']);
    assert.equal(v.issues.filter((i) => i.rejected).length, broken.length);
    const d = discoverBooths(A, v.exhibitors);
    assert.deepEqual(d.candidates.map((c) => c.name), ['dSPACE']);
  });

  it('세션 일정 페이지는 부스 참가·위치 근거가 아니다', () => {
    const onlySession = validateExhibitorRecords([variant((r) => (r.facts.sources[0]!.url = 'https://www.ces.tech/schedule/some-talk/'))]);
    assert.equal(onlySession.exhibitors.length, 0);
    const locBySession = validateExhibitorRecords([
      variant((r) => {
        r.facts.sources.push({ id: 's2', label: 'session', url: 'https://www.ces.tech/schedule/some-talk/', verifiedAt: '2026-11-26', supports: ['location'] });
        r.facts.location = { status: 'confirmed', zone: 'lvcc-west', hall: 'LVCC West Hall', booth: '#9001', sourceIds: ['s2'] };
      }),
    ]);
    assert.equal(locBySession.exhibitors[0]!.location.confirmed, false);
  });

  it('전시·기술 시연만으로는 유통 역할을 인정하지 않는다', () => {
    const v = validateExhibitorRecords([variant((r) => (r.facts.roleEvidence[0]!.basis = 'exhibit'))]);
    assert.equal(v.exhibitors[0]!.roles.length, 0);
    assert.equal(discoverBooths(B, v.exhibitors).status, 'insufficient');
  });

  it('위치 미확인 부스는 후보로 보여도 담을 수 없고 확정 동선에 들어가지 않는다', () => {
    const v = validateExhibitorRecords([variant((r) => (r.facts.location = { status: 'unconfirmed', note: '부스 번호 미공개' }))]);
    const d = discoverBooths(B, v.exhibitors);
    assert.equal(d.candidates[0]!.pickable, false);
    assert.match(d.candidates[0]!.pickBlockReason!, /확정 동선에 넣지 않습니다/);
    const p = planFromBrief({ ...B, targets: [{ kind: 'booth', refId: 'booth-test-distributor', priority: 'must' }] }, { exhibitors: v.exhibitors });
    assert.deepEqual(p.selection.picked, []);
    for (const o of p.rec.options) assert.ok(!ids(o).includes('booth-test-distributor'));
  });

  it('고객 입력은 공용 전시사 목록을 바꾸지 못한다', () => {
    const before = JSON.stringify(SAMPLE_EXHIBITORS);
    const datasetBefore = JSON.stringify(SAMPLE_DATASET);
    for (const name of ['dSPACE', '<script>alert(1)</script>', '"; DROP', 'Sonatus']) {
      planFromBrief({ ...A, interestCompanies: [name], productName: name, companyName: name });
    }
    assert.equal(JSON.stringify(SAMPLE_EXHIBITORS), before);
    assert.equal(JSON.stringify(SAMPLE_DATASET), datasetBefore);
  });
});

describe('입력 처리 안전성', () => {
  it('꺾쇠·따옴표 텍스트는 그대로 평문으로 다루고, 80자를 넘으면 오류', () => {
    const odd = '<img src=x onerror="alert(1)"> \'센서\' & "모듈"';
    const v = validateAll({ ...briefToDraft(A), productName: odd });
    assert.equal(v.errors.length, 0);
    const p = planFromBrief(v.brief!);
    const memo = buildMemo(p.selection.brief, p.rec, p.rec.options[0]!, p.dataset);
    assert.ok(memo.includes(odd));
    assert.ok(validateAll({ ...briefToDraft(A), productName: 'x'.repeat(81) }).errors.some((e) => e.field === 'productName'));
  });
  it('관심 기업명은 중복 없이 최대 5개', () => {
    assert.deepEqual(parseInterestCompanies('dSPACE, dspace ,  Sonatus\nA,B,C,D'), ['dSPACE', 'Sonatus', 'A', 'B', 'C']);
    assert.deepEqual(parseInterestCompanies(''), []);
  });
  it('구버전 탭 저장값·손상값은 기본값과 병합하고 검증이 다시 묻는다', () => {
    const old = { companyName: '옛 입력', role: 'bizdev', outcome: 'partner', date: '2027-01-06', targets: [{ kind: 'booth', refId: SONATUS, priority: 'must' }, { kind: 'x' }, 'bad'], budgetText: 300 };
    const d = sanitizeDraft(old);
    assert.equal(d.companyName, '옛 입력');
    assert.equal(d.productCategory, '');
    assert.equal(d.budgetText, '', '숫자형 구값은 버림');
    assert.deepEqual(d.targets, [{ kind: 'booth', refId: SONATUS, priority: 'must' }]);
    const v = validateAll(d);
    assert.equal(v.brief, null);
    assert.ok(v.errors.some((e) => e.field === 'productCategory' && e.step === 1));
    assert.deepEqual(sanitizeDraft('garbage').targets, []);
    assert.deepEqual(sanitizeDraft(null).interests, []);
  });
});
