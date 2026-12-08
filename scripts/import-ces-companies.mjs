// Usage: node scripts/import-ces-companies.mjs <기업근거.json> <전시사명부.json>
import fs from 'node:fs';
const [factsPath, directoryPath] = process.argv.slice(2);
if (!factsPath || !directoryPath) throw new Error('기업 근거와 전시 등록 원장을 차례로 지정하십시오.');
const ledger = JSON.parse(fs.readFileSync(factsPath, 'utf8'));
const directory = JSON.parse(fs.readFileSync(directoryPath, 'utf8'));
if (ledger.edition !== 'CES 2027' || directory.event !== 'CES 2027') throw new Error('행사 회차를 확인하십시오.');
const byId = new Map(directory.exhibitors.map((row) => [row.exhibitor_id, row]));
const used = new Set();
function evidence(fact) {
  if (!fact) return null;
  const url = new URL(fact.source);
  if (!fact.text || !fact.section || url.protocol !== 'https:' || url.username || url.password)
    throw new Error('사실의 근거를 확인하십시오.');
  return { text: fact.text, source: fact.source, section: fact.section, ...(fact.checked_at ? {checked:fact.checked_at.slice(0,10)} : {}) };
}
const rows = ledger.companies.map((row) => {
  const id = row.exhibitor_id;
  const reg = byId.get(id);
  if (
    !reg ||
    used.has(id) ||
    reg.official_name !== row.name ||
    reg.detail_url !== row.directory_url ||
    !reg.detail_url.startsWith('https://')
  )
    throw new Error('전시 등록 불일치: ' + id);
  used.add(id);
  if (!evidence(row.product_or_role) || !row.checked_at) throw new Error('제품 근거 누락: ' + id);
  return {
    id,
    name: reg.official_name,
    directory: reg.detail_url,
    checked: row.checked_at.slice(0, 10),
    locations: reg.locations.map((location) =>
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
  JSON.stringify(ledger.checked) +
  ';\nexport const companies = ' +
  JSON.stringify(rows, null, 2) +
  ';\n';
fs.writeFileSync(new URL('../src/events/ces2027/companyFacts.ts', import.meta.url), text);
