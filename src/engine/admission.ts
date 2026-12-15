// Compare purchase options for one event and currency. Event-specific passes, access rules and prices are supplied by the caller.
export type BudgetPolicy = 'target' | 'limit';

interface PurchaseOption {
  spend: {known: number; unknown: readonly {positiveFee?: boolean}[]};
  unavailable: string | null;
  conditional: string | null;
}

export function comparePurchases<T extends PurchaseOption>(options: readonly T[], budget: number | null, policy: BudgetPolicy) {
  const available = options.filter((o) => !o.unavailable);
  const confirmed = available.filter((o) => !o.conditional && o.spend.unknown.length === 0)
    .sort((a, b) => a.spend.known - b.spend.known);
  const best = confirmed[0];
  const lower = Math.min(...available.map((o) => o.spend.known));
  const openLower = available.length > 0 && available.filter((o) => o.spend.known === lower)
    .every((o) => o.spend.unknown.some((u) => u.positiveFee));
  const upper = best?.spend.known ?? Infinity;
  const exceeds = budget !== null && (lower > budget || (lower === budget && openLower));
  const state = !available.length ? 'unavailable' :
    exceeds ? (policy === 'limit' ? 'over-limit' : 'over-target') :
    !best ? 'unconfirmed' :
    budget !== null && upper > budget ? (policy === 'limit' ? 'unconfirmed' : 'over-target') : 'confirmed';
  return {state, best, lower, openLower, upper, cheapestKnown: !!best && lower === upper} as const;
}

export function budgetPolicy(value?: BudgetPolicy): BudgetPolicy {
  return value === 'limit' ? 'limit' : 'target';
}

export function definitelyCheaper(a: {upper:number}, b: {lower:number; openLower:boolean}) {
  return a.upper < b.lower || (Number.isFinite(a.upper) && a.upper === b.lower && b.openLower);
}

export function requestedGroups<T extends {priority:'must'|'nice'}>(items: readonly T[]) {
  const required = items.filter((item) => item.priority === 'must');
  const groups: {title:string; items:readonly T[]}[] = [];
  if (required.length) groups.push({title:'필수 방문', items:required});
  if (items.length > required.length) groups.push({title:required.length ? '필수와 선택 방문 전체' : '선택 방문', items});
  return groups;
}
