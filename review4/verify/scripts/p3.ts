// 방향 1 보강: 상한 직후 사유, 후보 풀에서 빠진 목표, 공동관 포기 표시
import { base, S, B, A, ds, show, planCesVisit } from './h.js';
import { visitChoices } from '../src/events/ces2027/visits.js';

// P4c 필수 6개가 모두 함께 배치 가능하고 하나만 다른 건물: 사유가 '건물 이동'으로 나오는가
{
  const ids = ['CES27-4f5a06e0bfb089cb' /*W 09:00-09:40*/, 'CES27-f250de347e7f39b9' /*N 10:20-11:20*/, 'CES27-220d0c2ce4b4c964' /*W 13:00*/, 'CES27-b403b96b75eca8f5' /*W 14:00*/, 'session-simulating-road' /*W 15:00*/, 'CES27-94448c49f40f630d' /*W 16:00*/];
  const p = planCesVisit(base({ targets: ids.map((id) => S(id)), availStart: '09:00', availEnd: '17:00' }));
  const o = p.rec.options[0]!;
  show('P4c 필수 6개(1개만 North)', { status: p.rec.status, conflicts: p.rec.conflicts.map((c) => c.text + ' / ' + c.relax), stops: o.stops.map((s) => s.activityId), skipped: o.skipped.map((s) => s.label + ' => ' + s.reason), options: p.rec.options.map((x) => [x.title, x.stops.map((s) => s.activityId), x.mustMissed]) });
}

// P5b 선택 13개: 12개는 같은 시간대, 13번째(ID가 가장 뒤)는 빈 시간대 → 탐색 밖에서 '우선순위 낮음'으로 표시되는가
{
  const day = ds.activities.filter((a) => a.facts.timing.kind === 'fixed' && a.facts.timing.date === '2027-01-07' && a.facts.venue.zone && (a.facts.access.kind === 'standard' || a.facts.access.kind === 'track'));
  const at = (s: string) => day.filter((a) => (a.facts.timing as any).start <= s && (a.facts.timing as any).end > s);
  const clash = at('11:10').map((a) => a.id); // 11:10에 진행 중인 발표 전부(서로 겹침)
  const free = day.filter((a) => (a.facts.timing as any).start >= '14:00' && (a.facts.timing as any).start < '14:30').map((a) => a.id).sort();
  const late = free.at(-1)!; // ID 정렬상 가장 뒤
  const targets = [...clash.slice(0, 12), late].map((id) => S(id, 'nice'));
  const p = planCesVisit(base({ targets, availStart: '09:00', availEnd: '18:00' }));
  const o = p.rec.options[0]!;
  show('P5b 겹치는 선택 12개 + 빈 시간대 1개', {
    clashCount: clash.length, late, lateSortsAfterAll: [...clash.slice(0, 12)].every((id) => id.localeCompare(late) < 0),
    stops: o.stops.map((s) => s.activityId), lateSkipped: o.skipped.find((s) => s.activityId === late),
    stopsWithout12th: planCesVisit(base({ targets: [...clash.slice(0, 11), late].map((id) => S(id, 'nice')), availStart: '09:00', availEnd: '18:00' })).rec.options[0]!.stops.map((s) => s.activityId),
  });
}

// P3b 공동관 필수/선택이 시간 부족으로 빠질 때
{
  const b0 = base({ productCategory: 'other', counterpart: 'product-provider', productName: '전력 설비 감시', heldPass: 'standard', salesMarket: '미국' });
  const v1 = visitChoices('001Pp00002UWP94IAH').find((v) => v.activityId)!;
  const v2 = visitChoices('0014V00003NBBl1QAH').find((v) => v.activityId)!;
  const p = planCesVisit({ ...b0, availStart: '10:30', availEnd: '10:50', companyVisits: [v1.id, v2.id], optionalCompanyVisits: [v2.id] });
  show('P3b 공동관 배치 불가', { v: [v1.companyName, v2.companyName], status: p.rec.status, headline: p.rec.headline, conflicts: p.rec.conflicts.map((c) => c.text), exclusions: p.rec.exclusions.filter((e) => e.isTarget).map((e) => [e.activityId, e.priority, e.reasons]) });
  // 공동관 + 다른 필수 발표 충돌 → 포기 라벨
  const q = planCesVisit({ ...b0, date: '2027-01-07', availStart: '10:30', availEnd: '11:40', targets: [S('CES27-0fb7254414b69233')], companyVisits: [v1.id, v2.id], optionalCompanyVisits: [v2.id] });
  show('P3c 공동관과 Venetian 발표 충돌', { status: q.rec.status, opts: q.rec.options.map((o) => [o.stops.map((s) => s.activityId), o.skipped.map((s) => s.label + ' => ' + s.reason)]) });
}
