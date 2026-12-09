// Read the same edition snapshot for the site directory and the evidence-based recommendation imports.
import {readFileSync} from 'node:fs';

const outputs = new URL('../outputs/', import.meta.url);
const index = JSON.parse(readFileSync(new URL('CES-데이터-색인.json', outputs), 'utf8'));
export const directoryFile = new URL(index.datasets.find(d => d.id === 'directory').file, outputs);
export const directory = JSON.parse(readFileSync(directoryFile, 'utf8'));
const byId = new Map(directory.exhibitors.map(row => [row.exhibitor_id, row]));
if (directory.event !== 'CES 2027' || byId.size !== directory.exhibitors.length ||
    byId.size !== index.datasets.find(d => d.id === 'directory').count)
  throw new Error('현재 CES 전시 등록 원장의 회차·등록 수를 확인하십시오.');

export function activeCompanies(ledger) {
  if (ledger.edition !== directory.event) throw new Error('기업 근거와 명부의 개최 회차가 다릅니다.');
  return ledger.companies.filter(c => byId.has(c.exhibitor_id))
    .map(c => ({...c, name: byId.get(c.exhibitor_id).official_name}));
}
