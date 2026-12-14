// Product vocabulary, registrations and the scope of each claim belong to one event edition.
export type CompanyGoal = 'explore' | 'integrate' | 'validate' | 'distribute' | 'buy' | 'other';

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
  supportingRole?: boolean;
  evidence: Evidence;
  question: string;
}

export interface CompanyRegistration {
  id: string;
  name: string;
  directory: string;
  categories?: readonly string[];
  checked: string;
  product: Evidence;
  participation: Evidence | null;
  meeting: Evidence | null;
  locations: readonly string[];
  capabilities: readonly Capability[];
}

export interface CompanyCatalog {
  edition: string;
  version: string;
  vocabulary: Readonly<Record<string, readonly string[]>>;
  registrations: readonly CompanyRegistration[];
}

export interface CompanyRequest {
  edition: string;
  product: string;
  description: string;
  goal: CompanyGoal;
  requiredMarket?: string;
  excluded?: readonly string[];
}

export interface CompanyMatch {
  key: string;
  company: CompanyRegistration;
  capability: Capability;
  missing: string[];
}

export function productKeys(catalog: CompanyCatalog, request: Pick<CompanyRequest,'description'|'product'>) {
  if (Object.hasOwn(catalog.vocabulary, request.product)) return new Set([request.product]);
  const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s·-]+/g, ' ').trim();
  const description = normalize(request.description);
  const compact = description.replaceAll(' ', '');
  const products = new Set<string>();
  for (const [key, aliases] of Object.entries(catalog.vocabulary)) {
    const matched = aliases.some((value) => {
      const alias = normalize(value);
      if (!alias) return false;
      // Abbreviations such as IoT must not match the end of an unrelated English word.
      if (/^[a-z0-9 ]+$/.test(alias))
        return new RegExp(`(^|[^a-z0-9])${alias.replaceAll(' ', ' ?')}($|[^a-z0-9])`).test(description);
      return compact.includes(alias.replaceAll(' ', ''));
    });
    if (matched) products.add(key);
  }
  return products;
}

export function matchCompanies(catalog: CompanyCatalog, request: CompanyRequest) {
  if (!catalog.edition || !catalog.version || request.edition !== catalog.edition) {
    throw new Error('요청한 행사와 기업 자료의 개최 회차가 일치하지 않습니다.');
  }
  const products = productKeys(catalog, request);
  const priority: CompanyMatch[] = [];
  const conditional: CompanyMatch[] = [];
  const seen = new Set<string>();
  for (const company of catalog.registrations) {
    if (!company.id || seen.has(company.id)) throw new Error('행사 내 기업 등록 ID가 비어 있거나 중복됐습니다.');
    seen.add(company.id);
    const key = catalog.edition + '/' + company.id;
    if (request.excluded?.includes(key)) continue;
    let best: CompanyMatch | undefined;
    for (const capability of company.capabilities) {
      if (capability.goal !== request.goal) continue;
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
      if (!direct) missing.push('요청 제품에 적용 가능한지 확인해야 합니다.');
      if (capability.supportingRole) {
        const product = request.description.trim();
        const role = request.goal === 'distribute'
          ? (product ? `‘${product}’ 같은 타사 완제품을 직접 유통하는지` : '타사 완제품을 직접 유통하는지')
          : '요청한 거래를 직접 맡는지';
        missing.push(`이 회사가 ${role} 확인해야 합니다.`);
      }
      if (request.requiredMarket && !capability.markets?.includes(request.requiredMarket)) {
        missing.push(`${request.requiredMarket} 시장에서 해당 역할을 수행하는지 확인해야 합니다.`);
      }
      if (!best || missing.length < best.missing.length) best = { key, company, capability, missing };
    }
    if (best) (best.missing.length ? conditional : priority).push(best);
  }
  const order = (a: CompanyMatch, b: CompanyMatch) =>
    a.missing.length - b.missing.length ||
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
