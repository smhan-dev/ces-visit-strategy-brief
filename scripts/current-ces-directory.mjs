// Use the same event snapshot for lookup, reviewed companies, serviceable visits and research routes.
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const outputs = fileURLToPath(new URL('../outputs/', import.meta.url));
const index = JSON.parse(readFileSync(join(outputs, 'CES-데이터-색인.json'), 'utf8'));
const records = new Map(index.datasets.map(d => [d.id, d]));
export const ledgerPath = id => join(outputs, records.get(id).file);
export const readLedger = id => JSON.parse(readFileSync(ledgerPath(id), 'utf8'));
export const directory = readLedger('directory');
const byId = new Map(directory.exhibitors.map(row => [row.exhibitor_id, row]));
if (directory.event !== 'CES 2027' || !directory.checked || byId.size !== directory.exhibitors.length ||
    byId.size !== records.get('directory').count || !byId.size ||
    directory.exhibitors.some(row => !/^[A-Za-z0-9_-]+$/.test(row.exhibitor_id ?? '') || !row.official_name?.trim()))
  throw new Error('현재 CES 전시 등록 원장의 회차·등록 수·표시명을 확인하십시오.');

export const registration = id => byId.get(id);
export function checkRegistrationLink(id, link) {
  if (link !== 'https://exhibitors.ces.tech/8_0/exhibitor/exhibitor-details.cfm?exhid=' + id)
    throw new Error('CES 공식 프로필과 전시 등록 ID가 다릅니다. ' + id);
}

export function activeCompanies(ledger) {
  if (ledger.edition !== directory.event) throw new Error('기업 근거와 명부의 개최 회차가 다릅니다.');
  const seen = new Set();
  return ledger.companies.filter(c => byId.has(c.exhibitor_id)).map(c => {
    const id = c.exhibitor_id;
    if (seen.has(id)) throw new Error('전시 등록 ID가 중복됩니다. ' + id);
    seen.add(id);
    checkRegistrationLink(id, c.directory_url);
    return {...c, name: byId.get(id).official_name};
  });
}
