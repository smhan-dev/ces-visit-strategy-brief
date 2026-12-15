import type { PlanConfig } from '../config.js';
import type { Activity, Dataset, Priority, Target, ZoneId } from './types.js';
import { compatible, type Placed } from './schedule.js';
import { isValidHHMM, toMin } from './time.js';

export interface SessionPickInput {
  date: string;
  availStart: string;
  availEnd: string;
  targets: Target[];
}

export interface SessionChoice {
  activity: Activity;
  priority: Priority | null;
  onDate: boolean;
  inviteOnly: boolean;
  outsideHours: boolean;
  /** 이미 필수로 고른 다른 발표 중 계획용 여유를 지키며 함께 들을 수 없는 것 */
  conflictsWith: string[];
}

const placedOf = (a: Activity): Placed | null => {
  const t = a.facts.timing;
  if (t.kind !== 'fixed' || !a.facts.venue.zone) return null;
  return { activity: a, start: toMin(t.start), end: toMin(t.end), zone: a.facts.venue.zone as ZoneId, fixed: true };
};

/**
 * 발표 고르기 화면용 분류. 선택한 방문일 발표를 앞에, 다른 날·초청 전용·가용 시간 밖·필수 발표와의 충돌은 표시만 한다.
 * 이미 고른 목표를 지우지 않는다(날짜를 바꿔도 남기고, 왜 넣을 수 없는지 보여 준다).
 */
export function classifySessions(input: SessionPickInput, ds: Dataset, cfg: PlanConfig): { onDate: SessionChoice[]; otherDate: SessionChoice[] } {
  const sessions = ds.activities.filter((a) => a.type !== 'booth' && a.facts.timing.kind === 'fixed');
  const prio = (id: string): Priority | null => input.targets.find((t) => t.kind === 'session' && t.refId === id)?.priority ?? null;
  const timesOk = isValidHHMM(input.availStart) && isValidHHMM(input.availEnd);
  const musts = sessions.filter((a) => prio(a.id) === 'must');
  const choices = sessions.map((a): SessionChoice => {
    const t = a.facts.timing as { date: string; start: string; end: string };
    const onDate = input.date !== '' && t.date === input.date;
    const me = placedOf(a);
    const conflictsWith = me
      ? musts
          .filter((m) => m.id !== a.id && (m.facts.timing as { date: string }).date === t.date)
          .filter((m) => {
            const other = placedOf(m);
            return other ? !compatible(me, other, cfg, t.date, ds.movement) : false;
          })
          .map((m) => m.id)
      : [];
    return {
      activity: a,
      priority: prio(a.id),
      onDate,
      inviteOnly: a.facts.access.kind === 'invite-only',
      outsideHours: onDate && timesOk ? toMin(t.start) < toMin(input.availStart) || toMin(t.end) > toMin(input.availEnd) : false,
      conflictsWith,
    };
  });
  const byTime = (x: SessionChoice, y: SessionChoice) => {
    const tx = x.activity.facts.timing as { date: string; start: string };
    const ty = y.activity.facts.timing as { date: string; start: string };
    return tx.date.localeCompare(ty.date) || tx.start.localeCompare(ty.start) || x.activity.id.localeCompare(y.activity.id);
  };
  return {
    onDate: choices.filter((c) => c.onDate).sort(byTime),
    otherDate: choices.filter((c) => !c.onDate).sort(byTime),
  };
}
