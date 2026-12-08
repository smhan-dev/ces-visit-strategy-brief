// 방향 1·3·4: 상한 직전·직후, 보유 트랙, 예산 경계, 반환값 모순
import { base, S, B, A, ds, summary, show, planCesVisit } from './h.js';
import { visitChoices } from '../src/events/ces2027/visits.js';
import { PLAN_CONFIG } from '../src/config.js';

const day7 = ds.activities.filter((a) => a.facts.timing.kind === 'fixed' && a.facts.timing.date === '2027-01-07');
const lw = (id: string) => A(id);

// P4 하루 5곳 상한: 서로 배치 가능한 필수 발표 5개 / 6개 (같은 West Hall, 시간 간격 충분)
const westStd = ['CES27-d398c1baf5343b2b' /*09:40-10:00*/, 'session-vehicle-data-value' /*11:00-11:40 T*/, 'CES27-220d0c2ce4b4c964' /*13:00-13:40 T*/, 'CES27-b403b96b75eca8f5' /*14:00-14:40 T*/, 'session-simulating-road' /*15:00-15:40 T*/, 'CES27-94448c49f40f630d' /*16:00-16:40 T*/];
for (const n of [5, 6]) {
  const p = planCesVisit(base({ targets: westStd.slice(0, n).map((id) => S(id)), availStart: '09:00', availEnd: '17:00' }));
  const o = p.rec.options[0]!;
  show(`P4 필수 ${n}개(서로 배치 가능)`, { status: p.rec.status, headline: p.rec.headline, conflicts: p.rec.conflicts, stops: o.stops.map((s) => s.activityId), skipped: o.skipped.map((s) => s.label + ' => ' + s.reason), options: p.rec.options.length });
}
// P4b 6개 중 하나가 다른 건물이면 이유가 '건물 이동'으로 바뀌는가
{
  const t = [...westStd.slice(0, 5), 'CES27-5a4a3b78ff8649be' /* lvcc-north 15:40-16:40 */].map((id) => S(id));
  const t2 = [...westStd.slice(0, 4), 'CES27-8af52f9d49b378fe' /* fontainebleau 15:50-16:20 */, 'CES27-94448c49f40f630d'].map((id) => S(id));
  for (const [label, targets] of [['North 포함', t], ['Fontainebleau 포함', t2]] as const) {
    const p = planCesVisit(base({ targets: [...targets], availStart: '09:00', availEnd: '17:00' }));
    const o = p.rec.options[0]!;
    show('P4b 필수 6개 ' + label, { status: p.rec.status, conflicts: p.rec.conflicts.map((c) => c.text), stops: o.stops.map((s) => s.activityId), skipped: o.skipped.map((s) => s.label + ' => ' + s.reason) });
  }
}

// P5 후보 풀 상한: 선택 발표 13개(서로 배치 가능 여부와 무관)
{
  const nice = day7.filter((a) => a.facts.venue.zone && ['standard'].includes(a.facts.access.kind)).slice(0, 14).map((a) => a.id);
  const p = planCesVisit(base({ targets: nice.map((id) => S(id, 'nice')), availStart: '09:00', availEnd: '18:00' }));
  const o = p.rec.options[0]!;
  show('P5 선택 14개', { stops: o.stops.map((s) => s.activityId), skippedReasons: o.skipped.map((s) => s.activityId + ' => ' + s.reason), poolNote: 'pool은 목표 12개까지만 탐색' });
}

// P6 보유 트랙: Standard + vehicle-tech 보유. 필수는 Standard 발표, vehicle-tech 발표는 선택
{
  const must = 'CES27-3f5258f49d1b02b4'; // 11:00-11:40 lvcc-west standard
  const niceT = 'session-vehicle-data-value'; // 11:00-11:40 같은 시간 vehicle-tech
  const p = planCesVisit(base({ heldPass: 'standard', ownedTracks: ['vehicle-tech'], targets: [S(must), S(niceT, 'nice')], availStart: '10:30', availEnd: '12:00' }));
  const o = p.rec.options[0]!;
  show('P6a 보유 트랙 발표가 시간 충돌로 빠질 때 사유', o.skipped.map((s) => s.activityId + ' => ' + s.reason));
  const q = planCesVisit(base({ heldPass: 'standard', ownedTracks: ['vehicle-tech'], targets: [S('CES27-717294bd8421df44')], availStart: '09:00', availEnd: '17:00' }));
  const oq = q.rec.options[0]!;
  show('P6b 보유 트랙 발표의 같은 날 다른 선택지 상태', oq.extras.filter((e) => A(e.activityId).facts.access.kind === 'track' && (A(e.activityId).facts.access as any).trackId === 'vehicle-tech').map((e) => [e.activityId, e.status, e.note]));
}

// P7 동시간 별도 교육 두 개 필수 + 절대 상한 400 (Premium 보유)
{
  const tr = ds.activities.filter((a) => a.facts.access.kind === 'separate-ticket').map((a) => a.id);
  const p = planCesVisit(base({ date: '2027-01-09', availStart: '08:00', availEnd: '16:00', targets: tr.map((id) => S(id)), budgetUsd: 400, budgetPolicy: 'limit' }));
  show('P7 교육 2개 필수, 절대 상한 $400', { status: p.rec.status, headline: p.rec.headline, budgetIssue: p.rec.budgetIssue, conflicts: p.rec.conflicts.map((c) => c.text), req: p.requestedPasses.groups.map((g) => [g.state, g.lower]) });
  const one = planCesVisit(base({ date: '2027-01-09', availStart: '08:00', availEnd: '16:00', targets: [S(tr[0]!)], budgetUsd: 400, budgetPolicy: 'limit' }));
  show('P7 비교: 교육 1개 필수', { budgetIssue: one.rec.budgetIssue });
}

// P8 필수 없이 선택만 + 절대 상한 $0, 보유 패스 없음
{
  const p = planCesVisit(base({ heldPass: 'none', targets: [S('CES27-3f5258f49d1b02b4', 'nice')], budgetUsd: 0, budgetPolicy: 'limit' }));
  show('P8 선택 1개, 상한 $0', { status: p.rec.status, headline: p.rec.headline, budgetIssue: p.rec.budgetIssue, reason: p.rec.reason, req: p.requestedPasses.groups.map((g) => [g.state, g.lower]) });
  const q = planCesVisit(base({ heldPass: 'none', targets: [S('CES27-3f5258f49d1b02b4', 'nice')], budgetUsd: 348.99, budgetPolicy: 'limit' }));
  show('P8b 선택 1개, 상한 $348.99', { status: q.rec.status, headline: q.rec.headline, budgetIssue: q.rec.budgetIssue });
}

// P14 비정시 가용 시간: 부스 25분 창은 있으나 5분 격자에서 배치 불가
{
  for (const [s, e] of [['10:30', '10:55'], ['10:31', '10:56'], ['10:31', '10:57'], ['10:31', '10:59'], ['10:31', '11:00']]) {
    const p = planCesVisit(base({ date: '2027-01-07', targets: [B('booth-sonatus')], availStart: s, availEnd: e }));
    show(`P14 Sonatus 필수, ${s}-${e}`, { status: p.rec.status, headline: p.rec.headline, reason: p.rec.reason, exclusions: p.rec.exclusions.map((x) => x.codes), stops: p.rec.options[0]?.stops.map((x) => [x.start, x.end]) });
  }
}

// P16·P17 보유 Standard + 보유 트랙 2개 + 새 트랙 1개, 예산 $0 절대
{
  const health = 'CES27-8e2bc83576d41861';
  const p = planCesVisit(base({ heldPass: 'standard', ownedTracks: ['vehicle-tech', 'connect2car'], targets: [S(health)], availStart: '09:00', availEnd: '17:00' }));
  const o = p.rec.options[0]!;
  show('P16 보유 2트랙 + Health 1개', { mode: o.pass.mode, trackIds: o.pass.trackIds, phrase: o.pass.phrase, headline: p.rec.headline, reason: p.rec.reason, opts: o.pass.options.map((x) => [x.id, x.spend.known, x.spend.unknown.map((u) => [u.label, u.positiveFee])]) });
  for (const budget of [0, 0.01, 10000]) {
    const q = planCesVisit(base({ heldPass: 'standard', targets: [S(health)], budgetUsd: budget, budgetPolicy: 'limit', availStart: '09:00', availEnd: '17:00' }));
    show(`P17 보유 Standard, Health 필수, 절대 $${budget}`, { status: q.rec.status, headline: q.rec.headline, budgetIssue: q.rec.budgetIssue, req: q.requestedPasses.groups.map((g) => [g.state, g.lower, g.decision?.openLower]) });
  }
}

// P20 하루 5곳을 채운 안에 '추가 가능' 활동이 표시되는가
{
  const p = planCesVisit(base({ targets: westStd.slice(0, 5).map((id) => S(id)), availStart: '09:00', availEnd: '17:00' }));
  const o = p.rec.options[0]!;
  show('P20 5곳 안의 추가 가능 목록', { stops: o.stops.length, addable: o.extras.filter((e) => e.status === 'addable').slice(0, 5).map((e) => [e.activityId, e.note]), nAddable: o.extras.filter((e) => e.status === 'addable').length });
}

// P33 외부 티켓 행사: 입장 확보 입력 후 견적은 확정, 일정에서는 제외
{
  const fest = 'CES27-2365a195cf12e640';
  const p = planCesVisit(base({ heldPass: 'none', targets: [S(fest)], confirmedAccess: [fest], availStart: '09:00', availEnd: '23:00' }));
  show('P33 Global Hardware Festival 확보 입력', { status: p.rec.status, headline: p.rec.headline, excl: p.rec.exclusions.filter((e) => e.activityId === fest), req: p.requestedPasses.groups.map((g) => [g.state, g.lower, g.pass]) });
  const lounge = 'CES27-a13ba03b6880e26e';
  const q = planCesVisit(base({ date: '2027-01-06', heldPass: 'none', targets: [S(lounge)], confirmedAccess: [lounge], availStart: '09:00', availEnd: '23:00' }));
  show('P33b International Reception 확보 입력', { status: q.rec.status, stops: q.rec.options[0]?.stops.map((s) => s.activityId), req: q.requestedPasses.groups.map((g) => [g.state, g.lower]) });
}
