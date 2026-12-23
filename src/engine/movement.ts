import type {Activity, SourceRef} from './types.js';

export interface MovementEvidence {
  minutes: number | null;
  durationSource?: SourceRef;
  steps: {text:string; sources:SourceRef[]}[];
}
export type ResolveMovement = (from: Activity, to: Activity, day: string, depart: number, start: number) => MovementEvidence;
/** allowance는 계획에 남길 여유, floor는 고객이 지정한 일정을 유지할 수 있는 최소 간격이다. 그 사이는 도착 미확인으로 남긴다. */
export function assessMovement(gap: number, allowance: number, evidence?: MovementEvidence, floor = allowance) {
  const duration = evidence?.minutes;
  const minutes = duration != null && Number.isFinite(duration) && duration >= 0 && evidence?.durationSource?.url
    ? duration : null;
  const required = minutes ?? allowance;
  const status = gap < 0 ? 'overlap' : gap < (minutes ?? Math.min(floor, allowance)) ? 'insufficient' : minutes === null ? 'unknown' : 'fits';
  return {status, gap, required, minutes, steps:evidence?.steps ?? []} as const;
}
export type Movement = ReturnType<typeof assessMovement>;

/**
 * 같은 계산 안에서 이동 근거를 다시 쓰기 위한 기억 장치.
 * 출발지→도착지 방향, 날짜, 출발 시각, 다음 일정 시작 시각을 모두 열쇠로 쓴다.
 * 같은 장소 쌍이라도 셔틀 운행 시간 전후처럼 시각이 다르면 따로 계산한다.
 */
export function memoMovement(resolve?: ResolveMovement): ResolveMovement | undefined {
  if (!resolve) return undefined;
  const byDay = new Map<string, Map<Activity, Map<Activity, Map<number, MovementEvidence>>>>();
  return (from, to, day, depart, start) => {
    let d = byDay.get(day);
    if (!d) byDay.set(day, (d = new Map()));
    let f = d.get(from);
    if (!f) d.set(from, (f = new Map()));
    let t = f.get(to);
    if (!t) f.set(to, (t = new Map()));
    const key = depart * 4096 + start;
    let evidence = t.get(key);
    if (evidence === undefined) t.set(key, (evidence = resolve(from, to, day, depart, start)));
    return evidence;
  };
}

export function movementSummary(m: Movement) {
  if (m.status === 'overlap') return '두 방문 시간이 겹칩니다.';
  if (m.minutes !== null) return `일정 사이 ${m.gap}분 · 확인된 이동시간 ${m.minutes}분 · ${m.status === 'fits' ? '이동 시간 확보' : '이동 시간 부족'}`;
  return `일정 사이 ${m.gap}분 · 계획용 여유 ${m.required}분 · ${m.status === 'insufficient' ? '계획용 여유 부족' : m.gap < m.required ? '계획용 여유 부족 · 도착 시각 미확인' : '도착 시각 미확인'}`;
}
