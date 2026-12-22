import { matchCompanies, type CompanyGoal, type CompanyMatch } from '../../engine/companyMatch.js';
import { profileVocabulary } from '../../headless/profile.js';
import { cesChoices } from './choices.js';
import { CES_COMPANY_CATALOG as catalog } from './companyCatalog.js';
import { CES_DATASET } from './program.js';
import { programRows } from './programFacts.js';
import { visitChoices } from './visits.js';

export type Business = {
  sector: string;
  roles: string[];
  item: string;
  rolePending?: boolean;
};
type Purpose =
  | CompanyGoal
  | 'supply'
  | 'license'
  | 'co-develop'
  | 'contract'
  | 'compare'
  | 'trends'
  | 'funding-trends'
  | 'investor'
  | 'pitch'
  | 'scout'
  | 'meeting'
  | 'activities';
export interface Intent {
  goal: Purpose;
  businessId?: string;
  business?: Business;
  requiredUse?: string;
  products?: string[];
  markets?: string[];
  topics?: string[];
  categories?: string[];
  useSector?: boolean;
  standard?: string;
  rank?: number;
}

export function generalTour(intent: Intent) {
  return intent.goal === 'trends' && intent.topics?.length === 1 && intent.topics[0] === 'general' &&
    !intent.categories?.length && !intent.useSector;
}

export function checkBusiness(b: Business) {
  const v = profileVocabulary;
  if (!b || !Array.isArray(b.roles) || (b.rolePending !== undefined && typeof b.rolePending !== 'boolean'))
    throw new RangeError('business · 사업 역할을 확인하십시오.');
  if (typeof b.sector !== 'string' ||
      (!Object.hasOwn(v.sectors, b.sector) && !Object.hasOwn(v.exceptionOptions.sector, b.sector)))
    throw new RangeError('business.sector · 사업 분야를 확인하십시오.');
  if (typeof b.item !== 'string' ||
      (!Object.hasOwn(v.items, b.item) && !Object.hasOwn(v.exceptionOptions.item, b.item)))
    throw new RangeError('business.item · 대표 품목을 확인하십시오.');
  if (!b.roles.length || new Set(b.roles).size !== b.roles.length ||
      b.roles.some((id) => typeof id !== 'string' || !Object.hasOwn(v.roles, id)))
    throw new RangeError('business.roles · 이 품목에 해당하는 역할을 확인하십시오.');
}

const program = new Map(programRows.map((row) => [row.id, row]));
const sessions = CES_DATASET.activities.filter((a) => a.facts.program);
const unique = (a: string[] = []) => [...new Set(a)].sort();
const role: Partial<Record<Purpose, CompanyGoal>> = {
  explore: 'explore',
  compare: 'compare',
  'co-develop': 'co-develop',
  license: 'license',
  contract: 'contract',
  validate: 'validate',
  integrate: 'integrate',
  distribute: 'distribute',
  buy: 'buy',
  supply: 'buy',
};

export interface Opportunity {
  goal: Purpose;
  businessId?: string;
  rank: number;
  target: string;
  market?: string;
  suggestions?: { code: string; label: string }[];
  categoryLabel?: string;
  requiredUse?: string;
  standard?: string;
  direct: CompanyMatch[];
  conditional: CompanyMatch[];
  companyIds: string[];
  activityIds: string[];
  note: string;
}

export function opportunities(
  primary: Intent,
  extra: Intent[],
  defaultBusiness: Business | undefined,
  excluded: string[],
  directIds: string[],
) {
  const result: Opportunity[] = [];
  for (const [index, intent] of [primary, ...extra].entries()) {
    if (!intent || typeof intent.goal !== 'string' ||
        (intent.useSector !== undefined && typeof intent.useSector !== 'boolean'))
      throw new RangeError('goal · 방문 목적을 확인하십시오.');
    for (const field of ['products', 'markets', 'topics', 'categories'] as const) {
      const values = intent[field];
      if (
        values !== undefined &&
        (!Array.isArray(values) || values.some((key) => typeof key !== 'string' || !key.trim()))
      )
        throw new RangeError(field + ' · 방문 대상 목록을 확인하십시오.');
    }
    if (
      [intent.standard, intent.requiredUse, intent.businessId].some(
        (v) => v !== undefined && typeof v !== 'string',
      )
    )
      throw new RangeError('goal · 방문 조건을 확인하십시오.');
    const { goal } = intent;
    const business = intent.business ?? defaultBusiness;
    if (business) checkBusiness(business);
    const sector =
      business && Object.hasOwn(cesChoices.sectorBrowse, business.sector)
        ? cesChoices.sectorBrowse[business.sector as keyof typeof cesChoices.sectorBrowse]
        : undefined;

    const rank = index === 0 ? 1 : (intent.rank ?? 2);
    if (!Number.isSafeInteger(rank) || (index && rank < 2))
      throw new RangeError('rank · 추가 목적 순위를 확인하십시오.');
    const add = (target: string, note: string, details: Partial<Opportunity> = {}) => {
      result.push({
        goal,
        businessId: intent.businessId,
        rank,
        target,
        note,
        direct: [],
        conditional: [],
        companyIds: [],
        activityIds: [],
        ...details,
      });
    };
    if (goal === 'activities') {
      add('직접 선택', '직접 지정한 활동입니다.', { activityIds: directIds });
      continue;
    }
    if (goal === 'trends' || goal === 'funding-trends' || goal === 'scout') {
      const topics = unique([
        ...(intent.topics ?? []),
        ...(intent.useSector
          ? (sector?.topics ?? []).filter((t) => !Object.hasOwn(cesChoices.filters, t))
          : []),
        ...(goal === 'funding-trends' ? ['Investment & Venture Capital'] : []),
      ]);
      const categories = unique([
        ...(intent.categories ?? []),
        ...(intent.useSector ? (sector?.categoryIds ?? []) : []),
      ]);
      if (!topics.length && !categories.length) {
        if (goal === 'scout') categories.push('1|220');
        else add('분야 미정', '관심 분야를 한 가지 선택하십시오.');
      }
      for (const topic of topics) {
        if (topic !== 'general' && !Object.hasOwn(cesChoices.topics, topic))
          throw new RangeError('topics · 관심 주제를 확인하십시오.');
        const ids = sessions
          .filter((a) => {
            const row = program.get(a.facts.program!.id)!;
            return topic === 'general' ? !!row.generalTrends : row.topics.includes(topic);
          })
          .map((a) => a.id);
        add(
          topic,
          topic === 'general'
            ? '공식 초록에서 산업 전반의 동향을 다룹니다.'
            : 'CES 공식 프로그램에서 ‘' + cesChoices.topics[topic as keyof typeof cesChoices.topics] + '’ 주제를 다룹니다.',
          { activityIds: ids },
        );
      }
      for (const category of categories) {
        if (!Object.hasOwn(cesChoices.exhibitorCategories, category))
          throw new RangeError('categories · 공식 분야를 확인하십시오.');
        const companyIds = catalog.registrations
          .filter((c) => !excluded.includes(c.id) && c.categories?.includes(category))
          .map((c) => c.id);
        const categoryLabel =
          cesChoices.exhibitorCategories[category as keyof typeof cesChoices.exhibitorCategories].label;
        add(
          category,
          companyIds.length
            ? 'CES 공식 ‘' +
                categoryLabel +
                '’ 분야에 등록된 기업입니다.' +
                (goal === 'scout' ? ' 투자 유치 의향은 별도 확인이 필요합니다.' : '')
            : '해당 분야에서 검토한 방문 기업이 없습니다.',
          { categoryLabel, companyIds, activityIds: booths(companyIds) },
        );
      }
      continue;
    }
    if (!Object.hasOwn(role, goal)) {
      if (!['investor', 'pitch', 'meeting', 'other'].includes(goal))
        throw new RangeError('goal · 방문 목적을 확인하십시오.');
      add(goal, '요청하신 거래·모집 또는 면담을 뒷받침할 개별 근거를 확인해야 합니다.');
      continue;
    }
    const products = unique(intent.products);
    // Only exact reviewed equivalents can prefill the product being sold/compared.
    // Related services and component families remain search suggestions.
    if (!products.length && business && ['compare', 'distribute', 'buy', 'supply'].includes(goal)) {
      const exact: Record<string, string> = {
        P028: 'vehicle-sensor',
        P133: 'food-analysis',
        P024: 'phone-accessory',
        P085: 'battery-data',
        P131: 'fermentation',
        P146: 'delivery',
        P110: 'medical-device-testing',
        P037: 'connected-testing',
      };
      if (exact[business.item]) products.push(exact[business.item]!);
    }
    if (
      !products.length &&
      business &&
      goal === 'validate' &&
      Object.hasOwn(cesChoices.testTargets, business.item)
    )
      products.push(cesChoices.testTargets[business.item as keyof typeof cesChoices.testTargets]);
    if (!products.length) {
      const suggestions = business
        ? Object.entries(cesChoices.targets)
            .filter(([, v]) => (v.relatedProfileItems as readonly string[]).includes(business.item))
            .map(([code, v]) => ({ code, label: v.label }))
        : [];
      add(
        '대상 미정',
        '방문 대상을 선택하십시오.' +
          (suggestions.length ? ' 관련 분야 · ' + suggestions.map((s) => s.label).join(', ') : ''),
        { suggestions },
      );
      continue;
    }
    const markets = unique(intent.markets?.map((m) => m.trim()).filter(Boolean));
    for (const product of products)
      for (const market of markets.length ? markets : [undefined]) {
        if (!Object.hasOwn(cesChoices.targets, product)) {
          add(product, '등록된 탐색 대상과 연결되지 않았습니다. 관심 분야를 선택하십시오.', { market });
          continue;
        }
        const fieldUse =
          business &&
          business.roles.some((r) => r === 'R08' || r === 'R10') &&
          ['explore', 'integrate', 'buy'].includes(goal) &&
          cesChoices.fieldUseProducts.some((p) => p === product);
        const application =
          intent.requiredUse?.trim() ||
          (fieldUse
            ? profileVocabulary.items[business.item as keyof typeof profileVocabulary.items]
            : undefined);
        const standard = intent.standard?.trim() || undefined;
        const matches = matchCompanies(catalog, {
          edition: catalog.edition,
          product,
          description: cesChoices.targets[product as keyof typeof cesChoices.targets].label,
          requiredMarket: market,
          requiredUse: application,
          standard,
          profileItem: business?.item,
          goal: role[goal]!,
          excluded: excluded.map((id) => catalog.edition + '/' + id),
        });
        const hold =
          fieldUse && !application
            ? '필수 적용 환경을 확인해야 합니다.'
            : goal === 'validate' &&
                !matches.priority.length &&
                ![...Object.values(cesChoices.testTargets), ...cesChoices.testTargetsRequireChoice].some(
                  (key) => key === product,
                )
              ? '시험 대상을 구체적으로 선택하십시오.'
              : business?.rolePending && ['supply', 'buy', 'distribute', 'contract'].includes(goal)
                ? '해당 품목의 공급 역할을 확인해야 합니다.'
                : '';
        const direct = hold ? [] : matches.priority;
        const conditional = hold
          ? [...matches.conditional, ...matches.priority.map((m) => ({ ...m, missing: [hold] }))]
          : matches.conditional;
        const companyIds = direct.map((m) => m.company.id);
        const activityIds = unique([
          ...booths(companyIds),
          ...sessions
            .filter((a) => direct.some((m) => supportsOccurrence(m, a.facts.program!, product)))
            .map((a) => a.id),
        ]);
        const note =
          hold ||
          (companyIds.length
            ? activityIds.length
              ? goal === 'explore'
                ? '관련 제품이나 사업 분야를 공개 자료에서 확인했습니다. 현장 전시 품목은 별도로 확인해야 합니다.'
                : '제품과 역할의 근거를 확인했습니다.'
              : '방문 장소 또는 입장 조건을 확인해야 합니다.'
            : conditional.length
              ? (conditional[0]?.missing[0] ?? '거래 역할 또는 적용 범위를 확인해야 합니다.')
              : '요청 조건을 뒷받침하는 직접 근거가 없습니다.');
        add(product, note, {
          market,
          direct,
          conditional,
          companyIds,
          activityIds,
          requiredUse: application,
          standard,
        });
      }
  }
  const key = (o: Opportunity) =>
    JSON.stringify([o.rank, o.goal, o.target, o.market, o.businessId, o.requiredUse, o.standard]);
  return [...new Map(result.map((o) => [key(o), o])).values()].sort(
    (a, b) => a.rank - b.rank || key(a).localeCompare(key(b)),
  );
}

// Only broad product exploration can use an equivalent official topic. A narrower
// product (e.g. a vehicle sensor) needs an explicit link, even on a mobility panel.
const explorationTopics: ReadonlyMap<string, keyof typeof cesChoices.topics> = new Map([
  ['accessibility', 'Accessibility'],
  ['audio', 'Audio'],
  ['health', 'Health'],
  ['quantum', 'Quantum'],
  ['wearable', 'Wearables'],
]);

export function supportsOccurrence(
  match: CompanyMatch,
  occurrence: { id: string; registrations: { id: string }[] },
  product?: string,
) {
  if (match.missing.length || !occurrence.registrations.some((r) => r.id === match.company.id)) return false;
  const { goal, products, occurrenceIds } = match.capability;
  if (product && !products.includes(product)) return false;
  if (occurrenceIds) return occurrenceIds.includes(occurrence.id);
  if (goal !== 'explore') return false;
  const topics = program.get(occurrence.id)?.topics;
  const targets = product ? [product] : products;
  return targets.length > 0 && targets.every(key => {
    const topic = explorationTopics.get(key);
    return !!topic && !!topics?.includes(topic);
  });
}

function booths(ids: string[]) {
  return unique(ids.flatMap((id) => visitChoices(id).flatMap((v) => (v.activityId ? [v.activityId] : []))));
}
