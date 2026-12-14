import type { Activity, Dataset, Recommendation, RouteOption } from './types.js';
import { comparePurchases, definitelyCheaper } from './admission.js';
import { activityLabel, usd } from './format.js';

const actOf = (ds: Dataset, id: string): Activity | undefined => ds.activities.find((a) => a.id === id);

/** ‘W218 발표’처럼 짧은 이름(긴 정식 세션명은 상세에서만 쓴다) */
export function shortActivityName(a: Activity, ds: Dataset): string {
  if (a.type === 'booth') return activityLabel(a, ds);
  if (a.facts.program && !a.facts.venue.room && !a.facts.venue.stage) return a.facts.title;
  const where = a.facts.venue.room ?? a.facts.venue.stage;
  return where ? `${where} 발표` : `${a.facts.title.split(':')[0]!.trim()} 발표`;
}

/**
 * 결과 첫 줄에 쓰는 한 문장. 선택을 가르는 사실을 앞에 둔다.
 * 예: ‘W218 발표는 Standard 패스로 입장할 수 없습니다.’
 * 결론을 낼 수 없는 상태(충돌·빈 결과)는 엔진의 원문을 그대로 쓴다.
 */
export function shortVerdict(rec: Recommendation, ds: Dataset): string {
  const o = rec.options[0];
  if (!o || rec.status !== 'ok') return rec.headline;
  const p = o.pass;
  if (p.pendingTrackIds?.length) return '개별 구매 상품과 추가금을 확인해야 합니다. 해당 회차는 Premium에 포함됩니다.';
  const ticketed = p.options.filter((opt) => opt.tickets?.length && !opt.unavailable);
  if (ticketed.length) {
    // 조건 없는 확정 금액, 대표단 조건부 금액, 미확인 추가금이 붙는 금액을 구분해 쓴다(첫 번째 구매 방법을 확정가처럼 쓰지 않는다).
    const cheapest = (xs: typeof ticketed) => [...xs].sort((a, b) => a.spend.known - b.spend.known)[0];
    const firm = cheapest(ticketed.filter((x) => !x.conditional && !x.spend.unknown.length));
    const cond = cheapest(ticketed.filter((x) => x.conditional && !x.spend.unknown.length));
    const open = cheapest(ticketed.filter((x) => x.spend.unknown.length));
    const lines = ['선택한 교육은 별도 구매가 필요합니다.'];
    if (firm) lines.push(`티켓을 포함한 추가 입장비는 ${usd(firm.spend.known)}입니다.`);
    if (cond && (!firm || cond.spend.known < firm.spend.known)) lines.push(`대표단 전용 경로를 이용할 수 있으면 조건부로 ${usd(cond.spend.known)}입니다.`);
    if (open && (!firm || open.spend.known < firm.spend.known))
      lines.push(`미확인 금액(${open.spend.unknown.map((u) => u.label).join(', ')})이 붙는 구매 방법은 확인된 금액만 ${usd(open.spend.known)}입니다.`);
    return lines.join(' ');
  }
  if (p.mode === 'standard-or-premium') {
    const needed = new Set(p.trackIds);
    const names = o.stops
      .map((s) => actOf(ds, s.activityId))
      .filter((a): a is Activity => !!a && a.facts.access.kind === 'track' && needed.has(a.facts.access.trackId))
      .map((a) => shortActivityName(a, ds).replace(/ 발표$/, ''));
    // 결론을 단정하지 않고, 선택을 가르는 사실을 말한다(추가금이 미확인이라 어느 안이 싸다고 단정할 수 없다).
    return `${names.join('·')} 발표는 Standard 패스로 입장할 수 없습니다.`;
  }
  if (p.mode === 'premium-only' && p.options[0]?.id === 'held-standard-upgrade') return `${p.phrase}로 계산합니다.`;
  if (p.mode === 'premium-only') return `서로 다른 유료 트랙 ${p.trackIds.length}개가 필요해 Premium으로 계산합니다.`;
  if (p.mode === 'held-covers' && p.alreadyPurchased?.length) return '보유 패스와 이미 구매한 상품으로 추가 입장비 없이 방문할 수 있습니다.';
  if (p.mode === 'held-covers') {
    const held = p.options[0]?.id === 'held-premium' ? 'Premium으로' : 'Standard로';
    return `보유한 ${held} 추가 입장비 없이 갈 수 있습니다.`;
  }
  const std = p.options[0];
  if (std?.conditional) return 'Standard 패스로 갈 수 있습니다. 대표단 전용 경로를 쓰면 조건부 무료입니다.';
  const price = std ? usd(std.spend.known) : '';
  if (rec.pendingMustCount) return `Standard 패스(${price})로 공개 일정의 필수 활동을 넣을 수 있습니다. 목록 밖 필수 ${rec.pendingMustCount}개는 확인이 필요합니다.`;
  return o.mustTotal > 0 ? `Standard 패스(${price})로 필수 일정을 모두 넣을 수 있습니다.` : `Standard 패스(${price})로 일정을 구성할 수 있습니다.`;
}

/** 비교용 비용 순위: 가장 싼 패스 선택지의 확인된 금액. 미확인 추가금이 붙으면 같은 금액보다 뒤로 본다. */
function purchaseRange(o: RouteOption) {
  return comparePurchases(o.pass.options, null, 'target');
}

/**
 * 비교안 이름. 최적화 관점(목적 우선·이동 최소)이 아니라 안끼리 실제로 다른 점으로 부른다.
 * - 다른 안이 필수 일정을 빼면, 그것을 지키는 안은 ‘발표 유지’(빠지는 것이 발표일 때)·‘부스 유지’·‘필수 일정 유지’
 * - 필수 일정을 빼고 더 싼 안은 ‘비용 절감’, 더 적게 옮기는 안은 ‘이동 최소’, 그 밖에는 ‘W218 발표 제외’처럼 뺀 것으로
 * - 이동 횟수가 같으면 ‘이동 최소’라고 부르지 않는다
 */
export function optionTitles(rec: Recommendation, ds: Dataset): Map<string, string> {
  const out = new Map<string, string>();
  const opts = rec.options;
  const first = opts[0];
  if (!first) return out;
  const name = (id: string) => {
    const a = actOf(ds, id);
    return a ? shortActivityName(a, ds) : id;
  };
  const dropped = [...new Set(opts.flatMap((o) => o.mustMissed))].map((id) => actOf(ds, id)).filter((a): a is Activity => !!a);
  const keepName =
    dropped.length === 0 ? null : dropped.every((a) => a.type !== 'booth') ? '발표 유지' : dropped.every((a) => a.type === 'booth') ? '부스 유지' : '필수 일정 유지';
  const fulls = opts.filter((o) => o.mustMissed.length === 0);
  const fullCosts = fulls.map(purchaseRange);
  // 같은 필수 활동을 모두 충족하는 안끼리는 ‘필수 일정 유지’로 구별되지 않으므로 실제로 더 담은 활동으로 부른다.
  const idsOf = (o: RouteOption) => new Set(o.stops.map((s) => s.activityId));
  const extraName = (o: RouteOption, others: RouteOption[]) => {
    const extra = [...idsOf(o)].filter((id) => others.some((x) => !idsOf(x).has(id)));
    if (!extra.length) return null;
    return `${extra.slice(0, 2).map(name).join('·')}${extra.length > 2 ? ` 외 ${extra.length - 2}곳` : ''} 포함`;
  };
  opts.forEach((o, i) => {
    let t: string;
    if (o.mustMissed.length === 0) {
      if (i === 0) t = keepName ?? (fulls.length > 1 ? extraName(o, fulls.slice(1)) ?? (fulls.every((x, j) => j === 0 || o.moves < x.moves) ? '이동 최소' : '추천 일정')
        : o.mustTotal > 0 ? '필수 일정 유지' : '추천 일정');
      else if (o.moves < first.moves) t = '이동 최소';
      else if (definitelyCheaper(purchaseRange(o), purchaseRange(first))) t = '비용 절감';
      else if (o.stops.length < first.stops.length) t = '일정 간소';
      else t = extraName(o, [first]) ?? `대안 ${i}`;
    } else if (fullCosts.length && fullCosts.every((cost) => definitelyCheaper(purchaseRange(o), cost))) t = '비용 절감';
    else if (o.moves < first.moves && i > 0) t = '이동 최소';
    else t = `${o.mustMissed.map(name).join('·')} 제외`;
    let unique = t;
    for (let n = 2; [...out.values()].includes(unique); n++) unique = `${t} ${n}`;
    out.set(o.id, unique);
  });
  return out;
}

/** 이름을 바꾼 비교안(메모·화면·인쇄가 같은 이름을 쓰도록 계산 경로 한 곳에서 붙인다) */
export function withOptionTitles(rec: Recommendation, ds: Dataset): Recommendation {
  const titles = optionTitles(rec, ds);
  return { ...rec, options: rec.options.map((o) => ({ ...o, title: titles.get(o.id) ?? o.title })) };
}
