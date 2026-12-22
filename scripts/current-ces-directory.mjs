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

// Only public exhibition floors with a verified booth number are destinations.
export function publicBoothZone(a) {
  const floor = a.map_url && new URL(a.map_url).searchParams.get('hallID');
  if (a.hold_location || !floor || !/^\d+[a-z]?$/i.test(a.location) || a.status !== '배정 및 같은 도면에서 동일 번호 확인') return null;
  if (/^LVCC, North Hall/.test(a.map_area)) return 'lvcc-north';
  if (/^LVCC, South Halls/.test(a.map_area)) return 'LVCC South Hall';
  const floors = { NN: 'lvcc-west', M: 'Venetian Expo Hall G', X: 'Venetian Expo Halls A–D' };
  return Object.hasOwn(floors, floor) ? floors[floor] : null;
}

// Field browsing only. Never derive a product, a role or a session from a category.
export function visitCompanies(ledger) {
  const rows = activeCompanies(ledger);
  const known = new Set(rows.map(r => r.exhibitor_id));
  const maps = readLedger('mapped_booths');
  if (maps.event !== directory.event) throw new Error('도면의 행사 회차를 확인하십시오.');
  for (const a of maps.assignments) {
    const id = a.exhibitor_id;
    const reg = registration(id);
    if (known.has(id) || !reg?.categories?.length || !publicBoothZone(a)) continue;
    checkRegistrationLink(id, a.detail_url);
    const checked_at = directory.category_checked;
    if (!checked_at) throw new Error('분야 확인일이 없습니다.');
    rows.push({
      exhibitor_id:id, name:reg.official_name, directory_url:a.detail_url, checked_at, directory_only:true,
      reviewed_products:[], reviewed_capabilities:[], channel:'행사 면담 미확인',
      product_or_role:{
        text:'CES 공식 명부에서 전시 분야와 부스 배정을 확인했습니다. 구체적인 전시 제품과 상담 가능 여부는 별도 확인이 필요합니다.',
        source:a.detail_url, section:'CES 2027 전시 등록 · Product Categories', checked_at,
      },
    });
    known.add(id);
  }
  return rows;
}
