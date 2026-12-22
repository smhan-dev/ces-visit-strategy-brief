// Product vocabulary, registrations and the scope of each claim belong to one event edition.
export const COMPANY_GOALS = [
  'explore',
  'compare',
  'integrate',
  'validate',
  'distribute',
  'buy',
  'co-develop',
  'license',
  'contract',
  'other',
] as const;
export type CompanyGoal = (typeof COMPANY_GOALS)[number];

export interface Evidence {
  text: string;
  source: string;
  section: string;
  checked?: string;
}

export interface Capability {
  goal: CompanyGoal;
  products: readonly string[];
  relatedProducts?: readonly string[];
  // This market describes where this company performs this role, not its HQ or booth.
  markets?: readonly string[];
  standards?: readonly string[];
  uses?: readonly string[];
  // Only explicit evidence can turn a general product into a comparable offering.
  profileItems?: readonly string[];
  occurrenceIds?: readonly string[];
  supportingRole?: boolean;
  evidence: Evidence;
  question: string;
}

export interface CompanyRegistration {
  id: string;
  name: string;
  directory: string;
  categories?: readonly string[];
  directoryOnly?: boolean;
  checked: string;
  product: Evidence;
  business?: Evidence | null;
  participation: Evidence | null;
  meeting: Evidence | null;
  locations: readonly string[];
  capabilities: readonly Capability[];
}

export interface CompanyCatalog {
  edition: string;
  version: string;
  vocabulary: Readonly<Record<string, readonly string[]>>;
  /** Only explicit equivalences from the event vocabulary. Other uses require exact evidence. */
  useCodes?: Readonly<Record<string, string>>;
  registrations: readonly CompanyRegistration[];
}

export interface CompanyRequest {
  edition: string;
  product: string;
  description: string;
  goal: CompanyGoal;
  requiredMarket?: string;
  requiredUse?: string;
  standard?: string;
  profileItem?: string;
  excluded?: readonly string[];
}

export interface CompanyMatch {
  key: string;
  company: CompanyRegistration;
  capability: Capability;
  missing: string[];
}

export function productKeys(
  catalog: CompanyCatalog,
  request: Pick<CompanyRequest, 'description' | 'product'>,
) {
  if (Object.hasOwn(catalog.vocabulary, request.product)) return new Set([request.product]);
  const normalize = (s: string) =>
    s
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\s·-]+/g, ' ')
      .trim();
  const description = normalize(request.description);
  const compact = description.replaceAll(' ', '');
  const matches: { key: string; start: number; end: number }[] = [];
  for (const [key, aliases] of Object.entries(catalog.vocabulary)) {
    for (const value of aliases) {
      const alias = normalize(value);
      if (!alias) continue;
      const english = /^[a-z0-9 ]+$/.test(alias);
      const text = english ? description : compact;
      const pattern = english
        ? '\\b' + alias.replaceAll(' ', ' ?') + '\\b'
        : alias.replaceAll(' ', '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      for (const hit of text.matchAll(new RegExp(pattern, 'g'))) {
        const start = english ? text.slice(0, hit.index).replaceAll(' ', '').length : hit.index!;
        matches.push({ key, start, end: start + hit[0].replaceAll(' ', '').length });
      }
    }
  }
  // Drop a broad term only where it is actually part of a more specific term.
  const terms = matches.filter(
    (m) =>
      !matches.some(
        (longer) =>
          longer.start <= m.start && longer.end >= m.end && (longer.start < m.start || longer.end > m.end),
      ),
  );
  return new Set(terms.map((m) => m.key));
}

export function matchCompanies(catalog: CompanyCatalog, request: CompanyRequest) {
  if (!catalog.edition || !catalog.version || request.edition !== catalog.edition) {
    throw new Error('요청한 행사와 기업 자료의 개최 회차가 일치하지 않습니다.');
  }
  const products = productKeys(catalog, request);
  const useKey = (value: string) =>
    catalog.useCodes && Object.hasOwn(catalog.useCodes, value) ? catalog.useCodes[value]! : value;
  const requiredUse = request.requiredUse && useKey(request.requiredUse);
  const priority: CompanyMatch[] = [];
  const conditional: CompanyMatch[] = [];
  const seen = new Set<string>();
  // Keep the market attached to the same role and product. An unspecified
  // territory is a question, not evidence for a different known territory.
  const marketRank = ({capability}: CompanyMatch) =>
    !request.requiredMarket || capability.markets?.includes(request.requiredMarket)
      ? 0 : capability.markets?.length ? 2 : 1;
  const evidenceOrder = (a: CompanyMatch, b: CompanyMatch) =>
    marketRank(a) - marketRank(b) ||
    a.missing.length - b.missing.length ||
    Number(b.capability.goal === request.goal) - Number(a.capability.goal === request.goal) ||
    Number(!!a.capability.supportingRole) - Number(!!b.capability.supportingRole) ||
    [...products].filter(p => b.capability.products.includes(p)).length -
      [...products].filter(p => a.capability.products.includes(p)).length;
  for (const company of catalog.registrations) {
    if (!company.id || seen.has(company.id))
      throw new Error('행사 내 기업 등록 ID가 비어 있거나 중복됐습니다.');
    seen.add(company.id);
    const key = catalog.edition + '/' + company.id;
    if (request.excluded?.includes(key)) continue;
    let best: CompanyMatch | undefined;
    for (const capability of company.capabilities) {
      const adjacent = request.goal === 'compare' && capability.goal === 'explore';
      if (capability.goal !== request.goal && !adjacent) continue;
      if (
        !capability.evidence.text.trim() ||
        !capability.evidence.section.trim() ||
        !capability.evidence.source.startsWith('https://')
      )
        continue;
      const relevant = [...capability.products, ...(capability.relatedProducts ?? [])].some((p) =>
        products.has(p),
      );
      if (!relevant) continue;
      const direct = [...products].every((p) => capability.products.includes(p));
      const missing: string[] = [];
      if (
        adjacent ||
        (request.goal === 'compare' &&
          (!request.profileItem || !capability.profileItems?.includes(request.profileItem)))
      ) {
        missing.push('같은 용도와 제품 유형을 비교할 수 있는지 확인해야 합니다.');
      }
      if (request.standard && !capability.standards?.includes(request.standard))
        missing.push('요청 규격에 대한 별도 근거가 필요합니다.');
      if (requiredUse && !capability.uses?.some((value) => useKey(value) === requiredUse))
        missing.push('요청하신 사용 환경에 적용할 수 있는지 확인해야 합니다.');
      if (!direct) missing.push('요청 제품에 적용 가능한지 확인해야 합니다.');
      if (capability.supportingRole) {
        const product = request.description.trim();
        const role =
          request.goal === 'distribute'
            ? product
              ? `‘${product}’ 같은 타사 완제품을 직접 유통하는지`
              : '타사 완제품을 직접 유통하는지'
            : '요청한 거래를 직접 맡는지';
        missing.push(`이 회사가 ${role} 확인해야 합니다.`);
      }
      if (request.requiredMarket && !capability.markets?.includes(request.requiredMarket)) {
        missing.push(capability.markets?.length
          ? `확인된 시장은 ${capability.markets[0]}입니다. ${request.requiredMarket} 시장에서 같은 역할을 하는지는 미확인입니다.`
          : `${request.requiredMarket} 시장에서 해당 역할을 수행하는지 확인해야 합니다.`);
      }
      const candidate = { key, company, capability, missing };
      if (!best || evidenceOrder(candidate, best) < 0) best = candidate;
    }
    if (best) (best.missing.length ? conditional : priority).push(best);
  }
  const order = (a: CompanyMatch, b: CompanyMatch) =>
    evidenceOrder(a, b) ||
    a.company.name.localeCompare(b.company.name, 'ko') ||
    a.key.localeCompare(b.key, 'en');
  return {
    edition: catalog.edition,
    version: catalog.version,
    reviewed: catalog.registrations.length,
    priority: priority.sort(order),
    conditional: conditional.sort(order),
  };
}
export type CompanyMatches = ReturnType<typeof matchCompanies>;
