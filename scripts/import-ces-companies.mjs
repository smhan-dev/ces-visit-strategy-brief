import {emitFacts} from './ces-facts-output.mjs';
// Usage: node scripts/import-ces-companies.mjs <기업근거.json> <전시사명부.json>
import fs from 'node:fs';
import {visitCompanies, ledgerPath, registration, directory as current} from './current-ces-directory.mjs';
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
const goals = new Set(['explore','compare','integrate','validate','distribute','buy','co-develop','license','contract']);
const textValue = value => typeof value === 'string' && value.length > 0 && value.trim() === value;
const textList = value => Array.isArray(value) && value.every(textValue) && new Set(value).size === value.length;

// Omission keeps the previous role rules. An explicit empty array withdraws all reviewed roles.
// Only publish the allowlisted fields; drafts and internal notes are not evidence.
function roleFields(row) {
  if (row.reviewed_capabilities === undefined) return {};
  const fail = () => { throw new Error('기업 역할·제품·출처·회차 연결을 확인하십시오. ' + row.exhibitor_id); };
  if (!Array.isArray(row.reviewed_capabilities)) fail();
  const references = new Set((row.occurrence_refs ?? []).map(ref => ref.id));
  const reviewedCapabilities = row.reviewed_capabilities.map(claim => {
    if (!claim || !goals.has(claim.goal) || !textList(claim.products) || !claim.products.length ||
        !textValue(claim.question) || !textValue(claim.evidence?.text) || !textValue(claim.evidence.section) ||
        !textValue(claim.evidence.checked_at) || !textValue(claim.evidence.source)) fail();
    const proof = evidence(claim.evidence);
    const day = new Date(proof.checked);
    if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0,10) !== proof.checked ||
        !Number.isFinite(Date.parse(claim.evidence.checked_at))) fail();
    const result = {goal: claim.goal, products: claim.products, question: claim.question, evidence: proof};
    for (const key of ['relatedProducts','markets','standards','uses','profileItems','occurrenceIds']) {
      if (claim[key] === undefined) continue;
      if (!textList(claim[key])) fail();
      result[key] = claim[key];
    }
    if (claim.goal === 'compare' && !result.profileItems?.length) fail();
    if (result.occurrenceIds?.some(id => !references.has(id) || !/^CES27-[a-f0-9]+$/.test(id))) fail();
    if (claim.supportingRole !== undefined) {
      if (typeof claim.supportingRole !== 'boolean') fail();
      result.supportingRole = claim.supportingRole;
    }
    return result;
  });
  return {reviewedCapabilities};
}
const rows = visitCompanies(ledger).map((row) => {
  const id = row.exhibitor_id;
  const reg = byId.get(id);
  // Registration and assignment snapshots have independent refresh dates.
  if (reg && reg.detail_url !== row.directory_url) throw new Error('전시 등록 불일치: ' + id);
  if (row.reviewed_products !== undefined) {
    if (!Array.isArray(row.reviewed_products) ||
        row.reviewed_products.some(key => typeof key !== 'string' || !key.trim()))
      throw new Error('검토한 제품 분류를 확인하십시오. ' + id);
    reviewedProducts[id] = [...new Set(row.reviewed_products)];
  }
  if (!evidence(row.product_or_role) || !row.checked_at) throw new Error('제품 근거 누락: ' + id);
  return {
    id,
    name: row.name,
    ...(row.directory_only ? {directoryOnly:true} : {}),
    categories: registration(id)?.categories ?? [],
    directory: row.directory_url,
    checked: row.checked_at.slice(0, 10),
    locations: (reg?.locations ?? []).filter(location => !location.hold_location).map((location) =>
      [location.site, location.booth_or_room].filter(Boolean).join(' · '),
    ),
    product: evidence(row.product_or_role),
    participation: evidence(row.ces_2027_activity),
    meeting: evidence(row.meeting_request),
    business: evidence(row.business_role_evidence),
    ...roleFields(row),
  };
});
const text =
  '// 기업·전시사 원장에서 생성합니다. 조사 시점과 원문 위치를 유지합니다.\n' +
  'export const checkedVersion = ' +
  JSON.stringify(ledger.checked + ' / 명부 ' + current.checked.slice(0, 10)) +
  ';\nexport const reviewedProducts: Readonly<Record<string, string[]>> = ' +
  JSON.stringify(reviewedProducts, null, 2) +
  `;
type DirectoryRow = Omit<import('../../engine/companyMatch.js').CompanyRegistration, 'capabilities'> & {
  categories: string[];
  directoryOnly?: boolean;
  business: import('../../engine/companyMatch.js').Evidence | null;
  reviewedCapabilities?: unknown[];
};
export const companies: DirectoryRow[] = [];` +
  // Bound TypeScript's inferred union size as the exhibition directory grows.
  Array.from({length: Math.ceil(rows.length / 200)}, (_, i) =>
    '\ncompanies.push(...(' + JSON.stringify(rows.slice(i*200, i*200+200), null, 2) + ' satisfies DirectoryRow[]))'
  ).join(';') +
  ';\n';
emitFacts('companyFacts.ts', text);
