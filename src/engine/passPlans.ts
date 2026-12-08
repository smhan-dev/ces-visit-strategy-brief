// 같은 희망 목록을 구매안별로 다시 계산해 나란히 비교한다(행사 공통 부분).
// 일정 배치·이동 판정·예산 비교는 여기서 하고, 상품명·트랙 전환·할인·초청 규칙은 행사 쪽 구매안 정의(PurchasePlanSpec)에 둔다.
import { PLAN_CONFIG } from '../config.js';
import { SAMPLE_DATASET } from '../data/sample.js';
import type { Brief, PassOption, RouteOption, SkippedItem } from './types.js';
import { budgetPolicy, comparePurchases } from './admission.js';
import { evaluateEligibility } from './eligibility.js';
import { findActivityTarget, mergeTargets, relevance } from './scoring.js';
import { createShared, recommend, type PurchasePlanSpec, type RecommendOptions, type RecommendShared } from './recommend.js';

export interface PassPlanResult {
  id: string;
  label: string;
  status: 'ok' | 'conflict' | 'empty';
  /** 지도·시간표가 그대로 쓸 수 있는 방문안(목적 우선). 넣을 수 있는 조합이 없으면 null */
  option: RouteOption | null;
  /** 방문 순서대로 나열한 활동 ID */
  activityIds: string[];
  mustTotal: number;
  mustMet: string[];
  mustMissed: string[];
  skipped: SkippedItem[];
  /** 이 구매안에서 고를 수 있는 구매 방법(보유분은 $0, 대표단 조건부·일반 등록 포함) */
  purchases: PassOption[];
  alreadyPurchased: string[];
  price: {
    /** confirmed: 예산 안 확정(예산 미정이면 금액 확정) / unconfirmed: 미확인 금액 때문에 판단 보류 / over-*: 확인된 금액만으로 초과 */
    state: ReturnType<typeof comparePurchases>['state'] | 'no-route';
    /** 확인된 최저 금액(미확인 추가금 제외) */
    knownLower: number | null;
    /** 미확인 금액 없이 확정된 최저 금액 */
    confirmedUpper: number | null;
    unknown: string[];
    conditional: boolean;
  };
  /** 앞선 구매안과 방문 활동이 같으면 그 구매안 ID(추가로 들어갈 수 있는 활동이 없다는 뜻) */
  sameStopsAs: string | null;
}

export interface PassPlanComparison {
  plans: PassPlanResult[];
  /** 같은 활동 묶음의 일정 배치를 구매안 사이에서 다시 쓴 횟수 */
  stats: RecommendShared['stats'];
}

/**
 * specs[0]은 실제 보유 상태에 가장 가까운 기본 구매안이다. 나머지는 기본안보다 더 많은 활동에 입장할 수 있을 때만 비교한다.
 * 각 구매안은 같은 시간·장소·필수 조건에서 후보를 다시 고르고, 그 구매안의 가격으로 예산을 판정한다.
 */
export function comparePassPlans(brief: Brief, specs: readonly PurchasePlanSpec[], opts: RecommendOptions = {}): PassPlanComparison {
  const shared = opts.shared ?? createShared();
  const ds = opts.dataset ?? SAMPLE_DATASET;
  const cfg = opts.config ?? PLAN_CONFIG;
  const merged: Brief = { ...brief, targets: mergeTargets(brief.targets) };
  const candidates = ds.activities.filter((a) => evaluateEligibility(a, merged, cfg).eligible &&
    (findActivityTarget(merged, a.id) !== null ||
      (a.type !== 'booth' && (!!opts.suggestedSessions?.has(a.id) || relevance(a, merged, ds).autoCandidate))));
  const base = specs[0];
  const meaningful = specs.filter((s, i) => i === 0 || candidates.some((a) => s.admits(a) && !base!.admits(a)));
  const policy = budgetPolicy(brief.budgetPolicy);
  const plans: PassPlanResult[] = [];
  for (const spec of meaningful) {
    const rec = recommend(brief, { ...opts, shared, purchasePlan: spec, quoteAdmission: spec.quote });
    const option = rec.options[0] ? { ...rec.options[0], title: spec.label } : null;
    const activityIds = option?.stops.map((s) => s.activityId) ?? [];
    const purchases = option?.pass.options ?? [];
    const decision = option ? comparePurchases(purchases, brief.budgetUsd, policy) : null;
    const lowest = purchases.filter((o) => !o.unavailable).sort((x, y) => x.spend.known - y.spend.known)[0];
    const sameKey = [...activityIds].sort().join('|');
    const earlier = plans.find((p) => p.option && option && [...p.activityIds].sort().join('|') === sameKey);
    plans.push({
      id: spec.id,
      label: spec.label,
      status: rec.status,
      option,
      activityIds,
      mustTotal: option?.mustTotal ?? rec.options[0]?.mustTotal ?? 0,
      mustMet: option?.mustMet ?? [],
      mustMissed: option?.mustMissed ?? [],
      skipped: option?.skipped ?? [],
      purchases,
      alreadyPurchased: option?.pass.alreadyPurchased ?? [],
      price: {
        state: decision?.state ?? 'no-route',
        knownLower: decision && Number.isFinite(decision.lower) ? decision.lower : null,
        confirmedUpper: decision && Number.isFinite(decision.upper) ? decision.upper : null,
        unknown: lowest?.spend.unknown.map((u) => u.label) ?? [],
        conditional: !!lowest?.conditional,
      },
      sameStopsAs: earlier?.id ?? null,
    });
  }
  return { plans, stats: shared.stats };
}
