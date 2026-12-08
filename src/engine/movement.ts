import type {Activity, SourceRef} from './types.js';

export interface MovementEvidence {
  minutes: number | null;
  durationSource?: SourceRef;
  steps: {text:string; sources:SourceRef[]}[];
}
export type ResolveMovement = (from: Activity, to: Activity, day: string, depart: number, start: number) => MovementEvidence;
export function assessMovement(gap: number, allowance: number, evidence?: MovementEvidence) {
  const duration = evidence?.minutes;
  const minutes = duration != null && Number.isFinite(duration) && duration >= 0 && evidence?.durationSource?.url
    ? duration : null;
  const required = minutes ?? allowance;
  const status = gap < 0 ? 'overlap' : gap < required ? 'insufficient' : minutes === null ? 'unknown' : 'fits';
  return {status, gap, required, minutes, steps:evidence?.steps ?? []} as const;
}
export type Movement = ReturnType<typeof assessMovement>;

export function movementSummary(m: Movement) {
  if (m.status === 'overlap') return '두 방문 시간이 겹칩니다.';
  if (m.minutes !== null) return `일정 사이 ${m.gap}분 · 확인된 이동시간 ${m.minutes}분 · ${m.status === 'fits' ? '이동 시간 확보' : '이동 시간 부족'}`;
  return `일정 사이 ${m.gap}분 · 계획용 여유 ${m.required}분 · ${m.status === 'insufficient' ? '계획용 여유 부족' : '도착 시각 미확인'}`;
}
