import {emitFacts} from './ces-facts-output.mjs';
// Usage: node scripts/import-ces-companies.mjs <기업근거.json> <전시사명부.json>
import fs from 'node:fs';
import {activeCompanies, ledgerPath, registration, directory as current} from './current-ces-directory.mjs';
const [factsPath = ledgerPath('company_evidence_2027'), directoryPath = ledgerPath('assignments')] = process.argv.slice(2);
const ledger = JSON.parse(fs.readFileSync(factsPath, 'utf8'));
const directory = JSON.parse(fs.readFileSync(directoryPath, 'utf8'));
if (ledger.edition !== 'CES 2027' || directory.event !== 'CES 2027') throw new Error('행사 회차를 확인하십시오.');
const byId = new Map(directory.exhibitors.map((row) => [row.exhibitor_id, row]));
if (byId.size !== directory.exhibitors.length) throw new Error('장소 원장의 등록 ID가 중복됩니다.');
const reviewedProducts = Object.create(null);
function evidence(fact) {
  if (!fact) return null;
  const url = new URL(fact.source);
  if (!fact.text || !fact.section || url.protocol !== 'https:' || url.username || url.password)
    throw new Error('사실의 근거를 확인하십시오.');
  return { text: fact.text, source: fact.source, section: fact.section, ...(fact.checked_at ? {checked:fact.checked_at.slice(0,10)} : {}) };
}
const rows = activeCompanies(ledger).map((row) => {
  const id = row.exhibitor_id;
  const reg = byId.get(id);
  // Registration and assignment snapshots have independent refresh dates.
  if (reg && reg.detail_url !== row.directory_url) throw new Error('전시 등록 불일치: ' + id);
  if (row.reviewed_products !== undefined) {
    if (!Array.isArray(row.reviewed_products) || !row.reviewed_products.length ||
        row.reviewed_products.some(key => typeof key !== 'string' || !key.trim()))
      throw new Error('검토한 제품 분류를 확인하십시오. ' + id);
    reviewedProducts[id] = [...new Set(row.reviewed_products)];
  }
  if (!evidence(row.product_or_role) || !row.checked_at) throw new Error('제품 근거 누락: ' + id);
  return {
    id,
    name: row.name,
    categories: registration(id)?.categories ?? [],
    directory: row.directory_url,
    checked: row.checked_at.slice(0, 10),
    locations: (reg?.locations ?? []).map((location) =>
      [location.site, location.booth_or_room].filter(Boolean).join(' · '),
    ),
    product: evidence(row.product_or_role),
    participation: evidence(row.ces_2027_activity),
    meeting: evidence(row.meeting_request),
    business: evidence(row.business_role_evidence),
  };
});
const text =
  '// 기업·전시사 원장에서 생성합니다. 조사 시점과 원문 위치를 유지합니다.\n' +
  'export const checkedVersion = ' +
  JSON.stringify(ledger.checked + ' / 명부 ' + current.checked.slice(0, 10)) +
  ';\nexport const reviewedProducts: Readonly<Record<string, string[]>> = ' +
  JSON.stringify(reviewedProducts, null, 2) +
  ';\nexport const companies = ' +
  JSON.stringify(rows, null, 2) +
  ';\n';
emitFacts('companyFacts.ts', text);
