import type { Activity, Dataset, Recommendation, RouteOption } from './types.js';
import { activityLabel, usd } from './format.js';

const actOf = (ds: Dataset, id: string): Activity | undefined => ds.activities.find((a) => a.id === id);

/** ‘W218 발표’처럼 짧은 이름(긴 정식 세션명은 상세에서만 쓴다) */
export function shortActivityName(a: Activity, ds: Dataset): string {
  if (a.type === 'booth') return activityLabel(a, ds);
  const where = a.facts.venue.room ?? a.facts.venue.stage;
  return where ? `${where} 발표` : `${a.facts.title.split(':')[0]!.trim()} 발표`;
}

/**
 * 결과 첫 줄에 쓰는 한 문장 판단. 무엇이 결론을 정했는지를 앞에 둔다.
 * 예: ‘W218 발표를 유지하면 Connect2Car 트랙 추가 또는 Premium이 필요합니다.’
 * 결론을 낼 수 없는 상태(충돌·빈 결과)는 엔진의 원문을 그대로 쓴다.
 */
export function shortVerdict(rec: Recommendation, ds: Dataset): string {
  const o = rec.options[0];
  if (!o || rec.status !== 'ok') return rec.headline;
  const p = o.pass;
  if (p.mode === 'standard-or-premium') {
    const names = o.stops
      .map((s) => actOf(ds, s.activityId))
      .filter((a): a is Activity => !!a && a.facts.access.kind === 'track')
      .map((a) => shortActivityName(a, ds).replace(/ 발표$/, ''));
    return `${names.join('·')} 발표를 유지하면 ${p.trackNames.join(' + ')} 트랙 추가 또는 Premium이 필요합니다.`;
  }
  if (p.mode === 'premium-only') return `서로 다른 유료 트랙 ${p.trackIds.length}개가 필요해 Premium이 맞습니다.`;
  if (p.mode === 'held-covers') {
    const held = p.options[0]?.id === 'held-premium' ? 'Premium으로' : 'Standard로';
    return `보유한 ${held} 추가 입장비 없이 갈 수 있습니다.`;
  }
  const std = p.options[0];
  if (std?.conditional) return 'Standard 패스로 갈 수 있습니다. 대표단 전용 경로를 쓰면 조건부 무료입니다.';
  const price = std ? usd(std.spend.known) : '';
  return o.mustTotal > 0 ? `Standard 패스(${price})로 필수 목표를 모두 담을 수 있습니다.` : `Standard 패스(${price})로 이 루트를 다닐 수 있습니다.`;
}

/** 비교표 첫 열: 이 안이 얻는 것과 포기하는 것(같은 축) */
export function tradeoff(o: RouteOption, ds: Dataset): { gains: string; gives: string } {
  const name = (id: string) => {
    const a = actOf(ds, id);
    return a ? shortActivityName(a, ds) : id;
  };
  const gains = o.mustMet.length ? o.mustMet.map(name).join(', ') : o.mustTotal === 0 ? '지정한 필수 목표 없음' : '필수 목표 없음';
  const gives = o.mustMissed.length ? `필수 ${o.mustMissed.map(name).join(', ')} 포기` : '필수 목표 포기 없음';
  return { gains, gives };
}
