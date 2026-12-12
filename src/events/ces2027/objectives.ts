import { matchCompanies, productKeys, type CompanyMatch } from '../../engine/companyMatch.js';
import type { Brief, VisitObjective } from '../../engine/types.js';
import { CES_COMPANY_CATALOG as catalog, cesCompanyRequest } from './companyCatalog.js';

export const marketsOf = (value = '') => [
  ...new Set(
    value
      .split(/[,;·、，\n]/)
      .map((s) => s.trim())
      .filter(Boolean),
  ),
];

export function matchObjectives(brief: Brief) {
  const primary: VisitObjective = {
    productCategory: brief.productCategory,
    productName: brief.productName,
    counterpart: brief.counterpart,
    salesMarket: brief.salesMarket ?? '',
    nextStep: brief.nextStep,
    note: brief.primaryNote ?? '',
  };
  const groups = [primary, ...(brief.additionalObjectives ?? [])].map((objective, index) => {
    const req = cesCompanyRequest({ ...brief, ...objective });
    const markets = marketsOf(req.requiredMarket);
    const matches = (markets.length ? markets : [undefined]).map((market) => ({
      market,
      ...matchCompanies(catalog, { ...req, requiredMarket: market }),
    }));
    return {
      rank: index + 1,
      objective,
      matches,
      productTerms: [...productKeys(catalog, req)].map((key) => catalog.vocabulary[key]?.[0] ?? key),
    };
  });
  const rankByRegistration = new Map<string, number>();
  function collect(kind: 'priority' | 'conditional') {
    const out: CompanyMatch[] = [];
    for (const g of groups)
      for (const m of g.matches)
        for (const candidate of m[kind]) {
          if (rankByRegistration.has(candidate.company.id)) continue;
          rankByRegistration.set(candidate.company.id, g.rank);
          out.push(candidate);
        }
    return out;
  }
  return {
    groups,
    rankByRegistration,
    companyMatches: {
      edition: catalog.edition,
      version: catalog.version,
      reviewed: catalog.registrations.length,
      priority: collect('priority'),
      conditional: collect('conditional'),
    },
  };
}
