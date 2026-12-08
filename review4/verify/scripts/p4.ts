// 방향 2 합성 입력: 경계값 ±1분, 시간 의존 이동 근거, 마지막 셔틀
import { scheduleSet } from '../src/engine/schedule.js';
import { recommend } from '../src/engine/recommend.js';
import { PLAN_CONFIG } from '../src/config.js';
import { CES_DATASET } from '../src/events/ces2027/program.js';
import { cesMovement } from '../src/events/ces2027/movement.js';
import type { Activity, Brief, Dataset } from '../src/engine/types.js';
import type { ResolveMovement } from '../src/engine/movement.js';
import { base, A, show, S } from './h.js';

const tmpl = A('CES27-31f22b6abe1b5410');
const booth0 = A('booth-sonatus');
const fixed = (id: string, zone: string, start: string, end: string, date = '2027-01-07'): Activity => ({ ...tmpl, id, facts: { ...tmpl.facts, program: undefined, access: { kind: 'standard' }, venue: { zone, building: zone, disclosed: true }, timing: { kind: 'fixed', date: date as any, start, end } } });
const booth = (id: string, zone: string): Activity => ({ ...booth0, id, facts: { ...booth0.facts, venue: { zone, building: zone, disclosed: true, booth: id } } });
const hh = (x: number) => `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
const brief = (o: Partial<Brief> = {}) => base({ availStart: '09:00', availEnd: '13:30', ...o });

// B1 경계: 같은 홀 9/10/11분, 다른 홀 29/30/31분
{
  const rows: any[] = [];
  for (const [z2, req] of [['X', 10], ['Y', 30]] as const) {
    for (const d of [-1, 0, 1]) {
      const gap = req + d;
      const a = fixed('a', 'X', '10:00', '10:40'), b = fixed('b', z2, hh(640 + gap), hh(640 + gap + 30));
      const r1 = scheduleSet([a, b], brief(), PLAN_CONFIG, cesMovement);
      const ds: Dataset = { ...CES_DATASET, activities: [a, b], companies: [], tracks: [] };
      const rec = recommend(brief({ targets: [S('a'), S('b')] }), { dataset: ds });
      rows.push({ zone: z2, gap, schedule: !!r1, status: rec.status, conflict: rec.conflicts[0]?.text, skipped: rec.options[0]?.skipped.map((s) => s.reason), movement: rec.options[0]?.stops[1]?.movement?.status });
    }
  }
  show('B1 이동 여유 경계(고정-고정)', rows);
  // 부스 → 고정: 부스 창 시작이 10:30, 같은 홀 고정 발표 시작을 10:30+25+9/10/11
  const rows2: any[] = [];
  for (const d of [-1, 0, 1]) {
    const st = 630 + 25 + 10 + d;
    const b = booth('bx', 'X'), f = fixed('f', 'X', hh(st), hh(st + 30));
    const r = scheduleSet([b, f], brief({ availStart: '10:30', availEnd: hh(st + 30) }), PLAN_CONFIG, cesMovement);
    rows2.push({ fixedStart: hh(st), placed: r?.placed.map((p) => `${p.activity.id}@${hh(p.start)}`) ?? null });
  }
  show('B1b 부스→같은 홀 발표 경계', rows2);
}

// B2 시간 의존 이동 근거: 12:00 전 출발 50분, 12:00 이후 출발 10분(셔틀 운행 시작을 가정한 합성 근거)
{
  const src = { label: '합성 실측', url: 'https://example.org/t' };
  const resolve: ResolveMovement = (from, to, _day, depart) => from.facts.venue.zone === to.facts.venue.zone
    ? { minutes: 5, durationSource: src, steps: [{ text: '합성', sources: [src] }] }
    : { minutes: depart < 720 ? 50 : 10, durationSource: src, steps: [{ text: '합성', sources: [src] }] };
  const b = booth('bx', 'X'), f = fixed('f', 'Y', '12:30', '13:10');
  const br = brief({ availStart: '11:30', availEnd: '13:30' });
  const eng = scheduleSet([b, f], br, PLAN_CONFIG, resolve);
  // 독립 확인: 부스 시작 11:30~12:05를 5분 간격으로 모두 시도
  const manual = [] as string[];
  for (let s = 690; s + 25 <= 780; s += 5) {
    const dep = s + 25; const need = dep < 720 ? 50 : 10;
    if (dep + need <= 750) manual.push(`${hh(s)}-${hh(dep)} → 도착 ${hh(dep + need)}`);
  }
  show('B2 비FIFO 이동 근거: 엔진 / 전수 확인', { engine: eng?.placed.map((p) => `${p.activity.id}@${hh(p.start)}`) ?? null, feasibleStarts: manual });
  // FIFO(대기형) 근거: 12:00 첫 셔틀까지 기다린 뒤 10분 → 이른 배치가 항상 유리해야 함
  const fifo: ResolveMovement = (from, to, _d, depart) => from.facts.venue.zone === to.facts.venue.zone
    ? { minutes: 5, durationSource: src, steps: [] }
    : { minutes: Math.max(depart, 720) - depart + 10, durationSource: src, steps: [] };
  show('B2b FIFO 대기형 근거', scheduleSet([b, f], br, PLAN_CONFIG, fifo)?.placed.map((p) => `${p.activity.id}@${hh(p.start)}`) ?? null);
}

// B3 각 구간은 가능하지만 하루 전체로는 불가: F1(X 10:00-10:40) → 부스(Y) → F2(X 11:20)
{
  const f1 = fixed('f1', 'X', '10:00', '10:40'), f2 = fixed('f2', 'X', '11:20', '12:00'), by = booth('by', 'Y');
  const ds: Dataset = { ...CES_DATASET, activities: [f1, f2, by], companies: [], tracks: [] };
  const rec = recommend(brief({ availStart: '10:00', availEnd: '12:00', targets: [S('f1'), S('f2'), { kind: 'booth', refId: 'by', priority: 'must' }] }), { dataset: ds });
  show('B3 쌍별 가능·전체 불가', { status: rec.status, conflicts: rec.conflicts.map((c) => c.text), opts: rec.options.map((o) => [o.stops.map((s) => s.activityId), o.skipped.map((s) => s.reason)]) });
}

// B4 마지막 셔틀 이후 LVCC→Venetian 이동: 셔틀 운행 중/종료 후 판정 비교(합성 시각)
{
  const lv = fixed('lv', 'lvcc-west', '17:00', '18:00'), ve1 = fixed('ve', 'Venetian', '18:30', '19:00');
  const lv2 = fixed('lv2', 'lvcc-west', '17:40', '18:40'), ve2 = fixed('ve2', 'Venetian', '19:10', '19:40');
  const br = brief({ availStart: '16:00', availEnd: '20:00' });
  const r1 = scheduleSet([lv, ve1], br, PLAN_CONFIG, cesMovement);
  const r2 = scheduleSet([lv2, ve2], br, PLAN_CONFIG, cesMovement);
  const t1 = cesMovement(lv, ve1, br.date, 1080, 1110), t2 = cesMovement(lv2, ve2, br.date, 1120, 1150);
  show('B4 셔틀 운행 중(18:00 출발) / 종료 후(18:40 출발)', { during: { ok: !!r1, steps: t1.steps.map((s) => s.text) }, after: { ok: !!r2, steps: t2.steps.map((s) => s.text) } });
}
