// 같은 희망 목록을 구매안별로 다시 계산해 나란히 비교한다(행사 공통 부분).
// 일정 배치·이동 판정·예산 비교는 여기서 하고, 상품명·트랙 전환·할인·초청 규칙은 행사 쪽 구매안 정의(PurchasePlanSpec)에 둔다.
import { PLAN_CONFIG } from '../config.js';
import { SAMPLE_DATASET } from '../data/sample.js';
import { PRICING } from '../data/pricing.js';
import type { Activity, Brief, PassOption, RouteOption, SkippedItem } from './types.js';
import { budgetPolicy, comparePurchases } from './admission.js';
import { evaluateEligibility } from './eligibility.js';
import { activityLabel, typeNoun } from './format.js';
import { findActivityTarget, mergeTargets, relevance } from './scoring.js';
import { createShared, recommend, type PurchasePlanSpec, type RecommendOptions, type RecommendShared } from './recommend.js';

export interface PassPlanPrice {
  /** confirmed: 예산 안 확정(예산 미정이면 금액 확정) / unconfirmed: 미확인 금액 때문에 판단 보류 / over-*: 확인된 금액만으로 초과 */
  state: ReturnType<typeof comparePurchases>['state'] | 'no-route';
  /** 확인된 최저 금액(미확인 추가금 제외) */
  knownLower: number | null;
  /** 미확인 금액 없이 확정된 최저 금액 */
  confirmedUpper: number | null;
  unknown: string[];
  conditional: boolean;
}

/** 같은 구매안의 다른 방문안. 절대 예산에서 대표안과 예산 판정이 다른 안을 함께 보존한다. */
export interface PassPlanAlternative {
  /** over-limit: 대표안보다 많이 담지만 절대 예산을 넘는 안 / within-limit: 필수를 덜 담지만 예산 안에서 확인된 안 */
  kind: 'over-limit' | 'within-limit';
  option: RouteOption;
  activityIds: string[];
  mustMet: string[];
  mustMissed: string[];
  price: PassPlanPrice;
}

export interface PassPlanResult {
  searchLimited: boolean;
  conflictOptions: RouteOption[];
  id: string;
  label: string;
  status: 'ok' | 'conflict' | 'empty';
  /** 지도·시간표가 그대로 쓸 수 있는 방문안(목적 우선, 절대 예산이면 같은 필수를 충족하는 예산 내 안 우선). 넣을 수 있는 조합이 없으면 null */
  option: RouteOption | null;
  /** 방문 순서대로 나열한 활동 ID */
  activityIds: string[];
  mustTotal: number;
  mustMet: string[];
  mustMissed: string[];
  /** 포기·제외한 활동과 사유. 넣을 수 있는 조합이 없어도 필수 활동과 그 사유는 남긴다. */
  skipped: SkippedItem[];
  /** 이 구매안에서 고를 수 있는 구매 방법(보유분은 $0, 대표단 조건부·일반 등록 포함) */
  purchases: PassOption[];
  /** 이 방문안에 실제로 필요한 최저 구매 방법의 이름(예: ‘보유 Standard’). 안 이름(label)은 검토한 구매안이다. */
  purchaseLabel: string | null;
  alreadyPurchased: string[];
  price: PassPlanPrice;
  /** 앞선 구매안과 방문 활동이 같으면 그 구매안 ID(추가로 들어갈 수 있는 활동이 없다는 뜻) */
  sameStopsAs: string | null;
  /** 기본안이 아닌데 방문 활동이 앞선 안과 같다: 이 구매안의 추가 구매는 방문을 바꾸지 않는다(추가 구매 실익 없음). */
  noExtraBenefit: boolean;
  budgetAlternative: PassPlanAlternative | null;
}

export interface PassPlanComparison {
  plans: PassPlanResult[];
  /** 같은 활동 묶음의 일정 배치를 구매안 사이에서 다시 쓴 횟수 */
  stats: RecommendShared['stats'];
}

/** 구매안 목록, 또는 후보 활동(지정 목표 + 근거 있는 자동 후보)을 받아 구매안을 만드는 함수 */
export type PurchasePlanSource = readonly PurchasePlanSpec[] | ((candidates: readonly Activity[]) => readonly PurchasePlanSpec[]);

const cheapest = (purchases: readonly PassOption[]) => purchases.filter((o) => !o.unavailable)
  .sort((x, y) => x.spend.known - y.spend.known || x.spend.unknown.length - y.spend.unknown.length)[0];

function priceOf(option: RouteOption | null, budget: number | null, policy: ReturnType<typeof budgetPolicy>): PassPlanPrice {
  return priceOfPurchases(option?.pass.options ?? null, budget, policy);
}

export function priceOfPurchases(options: readonly PassOption[] | null, budget: number | null, policy: ReturnType<typeof budgetPolicy>): PassPlanPrice {
  const purchases = options ?? [];
  const decision = options ? comparePurchases(purchases, budget, policy) : null;
  const lowest = cheapest(purchases);
  return {
    state: decision?.state ?? 'no-route',
    knownLower: decision && Number.isFinite(decision.lower) ? decision.lower : null,
    confirmedUpper: decision && Number.isFinite(decision.upper) ? decision.upper : null,
    unknown: lowest?.spend.unknown.map((u) => u.label) ?? [],
    conditional: !!lowest?.conditional,
  };
}

/**
 * specs[0]은 실제 보유 상태에 가장 가까운 기본 구매안이다. 나머지는 기본안보다 더 많은 활동에 입장할 수 있을 때만 비교한다.
 * 각 구매안은 같은 시간·장소·필수 조건에서 후보를 다시 고르고, 그 구매안의 가격으로 예산을 판정한다.
 */
export function comparePassPlans(brief: Brief, source: PurchasePlanSource, opts: RecommendOptions = {}): PassPlanComparison {
  const shared = opts.shared ?? createShared();
  const ds = opts.dataset ?? SAMPLE_DATASET;
  const cfg = opts.config ?? PLAN_CONFIG;
  const merged: Brief = { ...brief, targets: mergeTargets(brief.targets) };
  const excludedBooths = new Set(merged.excludedBooths);
  const targetOf = (a: Activity) => a.type === 'booth' && excludedBooths.has(a.id) ? null : findActivityTarget(merged, a.id);
  const desired = ds.activities.filter((a) => targetOf(a));
  const requiredIds = desired.filter((a) => targetOf(a)?.priority === 'must').map((a) => a.id);
  // recommend의 후보 풀과 같은 기준: 지정 목표, 또는 고객이 빼지 않은 근거 있는 자동 후보(부스 제외)
  const candidates = ds.activities.filter((a) => evaluateEligibility(a, merged, cfg).eligible &&
    (targetOf(a) !== null ||
      (a.type !== 'booth' && !merged.excludedSessions?.includes(a.id) &&
        (!!opts.suggestedSessions?.has(a.id) || relevance(a, merged, ds).autoCandidate))));
  const specs = typeof source === 'function' ? source(candidates) : source;
  const base = specs[0];
  const meaningful = specs.filter((s, i) => i === 0 || candidates.some((a) => s.admits(a) && !base!.admits(a)));
  const policy = budgetPolicy(brief.budgetPolicy);
  const limited = policy === 'limit' && brief.budgetUsd !== null;
  const plans: PassPlanResult[] = [];
  for (const [index, spec] of meaningful.entries()) {
    const recOpts = { ...opts, shared, purchasePlan: spec, quoteAdmission: spec.quote };
    const rec = recommend(brief, recOpts);
    const titled = (o: RouteOption): RouteOption => ({ ...o, title: spec.labelFor?.(o) ?? spec.label });
    let option = rec.options[0] ? titled(rec.options[0]) : null;
    let budgetAlternative: PassPlanAlternative | null = null;
    let searchLimited = !!rec.searchLimited;
    // 절대 예산: 같은 구매안으로 같은 수의 필수를 충족하는 예산 내 안이 있으면 그 안을 대표로 두고, 초과안은 대안으로 보존한다.
    // 미확인 가격을 예산 초과로 단정하지 않는다.
    // 활동 없이 이 구매안만 사도 확인된 금액이 상한을 넘으면(활동을 더해도 금액은 줄지 않는다) 예산 내 안은 없으므로 찾지 않는다.
    const floorOver = () => comparePurchases(spec.quote([], brief, ds, opts.pricing ?? PRICING).options, brief.budgetUsd, policy).state === 'over-limit';
    if (limited && option && priceOf(option, brief.budgetUsd, policy).state === 'over-limit' && !floorOver()) {
      const constrained = recommend(brief, { ...recOpts, enforceBudgetLimit: true });
      searchLimited ||= !!constrained.searchLimited;
      const within = constrained.options[0];
      if (within && within.id !== option.id) {
        const alt = (o: RouteOption, kind: PassPlanAlternative['kind']): PassPlanAlternative => ({
          kind, option: o, activityIds: o.stops.map((s) => s.activityId),
          mustMet: o.mustMet, mustMissed: o.mustMissed, price: priceOf(o, brief.budgetUsd, policy),
        });
        if (within.mustMet.length >= option.mustMet.length) {
          budgetAlternative = alt(option, 'over-limit');
          option = titled(within);
        } else budgetAlternative = alt(titled(within), 'within-limit');
      }
    }
    const activityIds = option?.stops.map((s) => s.activityId) ?? [];
    const purchases = option?.pass.options ?? [];
    const sameKey = [...activityIds].sort().join('|');
    const earlier = plans.find((p) => p.option && option && [...p.activityIds].sort().join('|') === sameKey);
    // 넣을 수 있는 조합이 없을 때도 필수 활동과 사유를 남긴다(구매안 사이에서 필수 수를 같은 기준으로 센다).
    const skipped: SkippedItem[] = option?.skipped ?? desired.map((a) => {
      const eligibility = evaluateEligibility(a, merged, cfg);
      const access = a.facts.access;
      const track = access.kind === 'track' ? ds.tracks.find((t) => t.id === access.trackId)?.name ?? access.trackId : '';
      const reason = !eligibility.eligible ? eligibility.reasons.join(' ')
        : !spec.admits(a) ? `‘${spec.label}’ 구매안에는 ${track ? `${track} 트랙이 포함되지 않아` : '이 활동의 입장이 포함되지 않아'} 넣을 수 없습니다.`
          : rec.conflicts[0]?.text ?? '이 구매안으로 함께 배치할 수 있는 조합이 없습니다.';
      const isMust = targetOf(a)?.priority === 'must';
      const label = `${isMust ? '필수' : '선택'} ${typeNoun(a)} ${isMust ? '포기' : '제외'}: ${activityLabel(a, ds)}`;
      return { activityId: a.id, label, isMust, isNice: !isMust, reason };
    }).sort((x, y) => Number(y.isMust) - Number(x.isMust));
    plans.push({
      id: spec.id,
      label: option?.title ?? spec.label,
      status: rec.status,
      searchLimited,
      conflictOptions: rec.options.filter(o => o.id !== option?.id && o.id !== budgetAlternative?.option.id &&
        o.mustMet.some(id => option?.mustMissed.includes(id))).map(titled),
      option,
      activityIds,
      mustTotal: option?.mustTotal ?? requiredIds.length,
      mustMet: option?.mustMet ?? [],
      mustMissed: option?.mustMissed ?? requiredIds,
      skipped,
      purchases,
      purchaseLabel: cheapest(purchases)?.label ?? null,
      alreadyPurchased: option?.pass.alreadyPurchased ?? [],
      price: priceOf(option, brief.budgetUsd, policy),
      sameStopsAs: earlier?.id ?? null,
      noExtraBenefit: index > 0 && !!earlier,
      budgetAlternative,
    });
  }
  return { plans, stats: shared.stats };
}
