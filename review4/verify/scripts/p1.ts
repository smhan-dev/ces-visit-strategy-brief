// 방향 1: 입력 순서·중복 지정·공동관·후보 상한
import { base, S, B, A, ds, summary, show, planCesVisit } from './h.js';
import { visitChoices } from '../src/events/ces2027/visits.js';
import { visitFacts } from '../src/events/ces2027/visitFacts.js';

const X = 'session-vehicle-data-value'; // 1/7 11:00-11:40 lvcc-west, vehicle-tech
const Y = 'CES27-31f22b6abe1b5410'; // 1/7 15:00-15:40 lvcc-north standard

// P1 같은 발표를 선택·필수로 두 번 지정: 순서만 바꿈
{
  const a = planCesVisit(base({ targets: [S(X, 'nice'), S(X, 'must'), S(Y)] }));
  const b = planCesVisit(base({ targets: [S(X, 'must'), S(X, 'nice'), S(Y)] }));
  show('P1a nice→must', { mustTotal: a.rec.options[0]?.mustTotal, stopMust: a.rec.options[0]?.stops.map((s) => [s.activityId, s.isMust, s.isNice]), judgment: a.rec.options[0]?.judgment, reqGroups: a.requestedPasses.groups.map((g) => [g.title, g.selection.map((i) => i.key + ':' + i.priority)]) });
  show('P1b must→nice', { mustTotal: b.rec.options[0]?.mustTotal, stopMust: b.rec.options[0]?.stops.map((s) => [s.activityId, s.isMust, s.isNice]), judgment: b.rec.options[0]?.judgment, reqGroups: b.requestedPasses.groups.map((g) => [g.title, g.selection.map((i) => i.key + ':' + i.priority)]) });
}

// P1c 같은 발표를 선택·필수로 지정했는데 그 발표가 다른 필수와 겹침 → 포기 표시가 순서에 따라 달라지는가
{
  const Z = 'CES27-3f5258f49d1b02b4'; // 11:00-11:40 lvcc-west standard (X와 동시간)
  const a = planCesVisit(base({ targets: [S(X, 'nice'), S(X, 'must'), S(Z)] }));
  const b = planCesVisit(base({ targets: [S(X, 'must'), S(X, 'nice'), S(Z)] }));
  show('P1c nice→must + 동시간 필수', { status: a.rec.status, headline: a.rec.headline, o: a.rec.options.map((o) => [o.stops.map((s) => s.activityId), o.mustMissed, o.judgment]) });
  show('P1c must→nice + 동시간 필수', { status: b.rec.status, headline: b.rec.headline, o: b.rec.options.map((o) => [o.stops.map((s) => s.activityId), o.mustMissed, o.judgment]) });
}

// P2 미팅 희망 중복: 순서 바꿈
{
  const a = planCesVisit(base({ targets: [B('booth-sonatus'), { kind: 'meeting', refId: 'sonatus', priority: 'must' }, { kind: 'meeting', refId: 'sonatus', priority: 'nice' }] }));
  const b = planCesVisit(base({ targets: [B('booth-sonatus'), { kind: 'meeting', refId: 'sonatus', priority: 'nice' }, { kind: 'meeting', refId: 'sonatus', priority: 'must' }] }));
  show('P2 meeting must→nice / nice→must', [a.rec.meetings.map((m) => m.priority), b.rec.meetings.map((m) => m.priority)]);
}

// P3 공동관: 한 기업 필수, 다른 기업 선택
{
  const sharedIds = visitFacts.filter((r) => r.places.some((p) => p.number === '62100')).map((r) => r.id);
  const food = base({ productCategory: 'food-analysis', counterpart: 'integration-partner', productName: '식품 검사기', heldPass: 'standard' });
  // 현재 의뢰에서 추천(우선·조건부)되는 기업 중 62100에 있는 기업
  const probe = planCesVisit(food);
  const rec = new Set([...probe.companyMatches.priority, ...probe.companyMatches.conditional].map((m) => m.company.id));
  const atPav = sharedIds.filter((id) => rec.has(id));
  show('P3 62100 기업 / 의뢰에서 추천된 기업', { sharedIds, atPav });
  // 같은 공동관에 두 추천 기업이 필요하므로 다른 의뢰도 시도
  const tries: [string, any][] = [];
  for (const counterpart of ['product-provider', 'integration-partner', 'validation-partner', 'distributor'] as const) {
    for (const productCategory of ['food-analysis', 'other', 'vehicle-software', 'vehicle-sensor'] as const) {
      for (const productName of ['식품 검사기', '전력 설비 감시', '컴플라이언스 위험 평가', '스마트홈 웨어러블', '데이터 분석']) {
        const b = base({ productCategory, counterpart, productName, heldPass: 'standard', salesMarket: '미국' });
        const m = planCesVisit(b).companyMatches;
        const ids = [...m.priority, ...m.conditional].map((x) => x.company.id).filter((id) => sharedIds.includes(id));
        if (ids.length >= 2) tries.push([`${counterpart}/${productCategory}/${productName}`, ids]);
      }
    }
  }
  show('P3 공동관 62100에 추천 기업이 2곳 이상인 의뢰', tries.slice(0, 5));
  if (tries.length) {
    const [key, ids] = tries[0]!;
    const [counterpart, productCategory, productName] = key.split('/');
    const b0 = base({ productCategory: productCategory as any, counterpart: counterpart as any, productName, heldPass: 'standard', salesMarket: '미국' });
    const v1 = visitChoices(ids[0]).find((v) => v.activityId)!;
    const v2 = visitChoices(ids[1]).find((v) => v.activityId)!;
    for (const [label, opt] of [['v1 필수, v2 선택', [v2.id]], ['v1 선택, v2 필수', [v1.id]]] as const) {
      const p = planCesVisit({ ...b0, companyVisits: [v1.id, v2.id], optionalCompanyVisits: [...opt] });
      const o = p.rec.options[0];
      show('P3 ' + label, {
        v1: [v1.companyName, v1.activityId], v2: [v2.companyName, v2.activityId],
        targets: p.selection.brief.targets.filter((t) => t.kind === 'booth'),
        stops: o?.stops.map((s) => ({ id: s.activityId, isMust: s.isMust, reasons: s.reasons, meetingNote: s.meetingNote, question: s.question })),
        stopActivityCompanyIds: o?.stops.map((s) => A(s.activityId).facts.companyIds),
        mustTotal: o?.mustTotal,
        requested: p.requestedPasses.items.filter((i) => i.kind === 'company').map((i) => [i.title, i.priority]),
      });
    }
    // 공동관이 다른 필수와 겹쳐 빠질 때 포기 표시가 어느 기업인지 알려주는가
    const p = planCesVisit({ ...b0, availStart: '10:30', availEnd: '11:00', companyVisits: [v1.id, v2.id], optionalCompanyVisits: [v2.id], targets: [] });
    show('P3 공동관 배치 불가 시 표시', { status: p.rec.status, headline: p.rec.headline, conflicts: p.rec.conflicts, exclusions: p.rec.exclusions.filter((e) => e.isTarget) });
  }
}
