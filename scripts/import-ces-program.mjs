import {emitFacts} from './ces-facts-output.mjs';
import {activeCompanies, ledgerPath, readLedger} from './current-ces-directory.mjs';
// node scripts/import-ces-program.mjs <방문활동.json> <목적지-대조.json> <기업근거.json>
import { readFileSync } from 'node:fs';

const [activitiesPath = ledgerPath('occurrences'), placesPath = ledgerPath('mapped_activities'),
  companyPath = ledgerPath('company_evidence_2027')] = process.argv.slice(2);
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const ledger = read(activitiesPath);
const places = read(placesPath);
if (ledger.timezone !== 'America/Los_Angeles' || ledger.currency !== 'USD' || places.event !== 'CES 2027')
  throw new Error('CES 2027 자료의 회차·통화·시간대를 확인하십시오.');
const companies = read(companyPath);
if (companies.edition !== places.event) throw new Error('기업 원장의 행사 회차가 다릅니다.');
const references = new Map();
for (const company of activeCompanies(companies)) {
  for (const ref of company.occurrence_refs ?? []) {
    const links = references.get(ref.id) ?? [];
    links.push({ id: company.exhibitor_id, name: company.name, ref });
    references.set(ref.id, links);
  }
}
const byId = new Map(places.activities.map((place) => [place.id, place]));
const seen = new Set();
function publicLink(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password ||
      [...url.searchParams.keys()].some((key) => !['date', 'ces', 'deluxe'].includes(key)))
    throw new Error('공개 출처 주소를 확인하십시오.');
  return url.href;
}
const products = new Set(readLedger('pass_prices').tracks.map(t => t.name));
function trackLink(row) {
  const name = row.track_product;
  const proof = row.track_evidence;
  if (name === undefined && proof === undefined) return {};
  if (row.access !== '유료 트랙') throw new Error('유료 트랙 회차를 확인하십시오. '+row.id);
  if (name === null && proof === undefined) return {trackProduct:null};
  if (!products.has(name)) throw new Error('판매 상품명을 확인하십시오. '+row.id);
  if (!proof && name === row.track) return {trackProduct:name};
  const checked = proof?.checked_at?.slice(0,10);
  if (!proof?.section?.trim() || !checked || !Number.isFinite(Date.parse(proof.checked_at)) ||
      !Number.isFinite(Date.parse(checked)) || new Date(checked).toISOString().slice(0,10)!==checked)
    throw new Error('판매 상품 연결 근거를 확인하십시오. '+row.id);
  return {trackProduct:name,trackEvidence:{source:publicLink(proof.source),section:proof.section,checked}};
}
const rows = ledger.activities.map((row) => {
  const place = byId.get(row.id);
  if (!place || seen.has(row.id) || !/^CES27-[a-f0-9]+$/.test(row.id) ||
      !/^2027-01-0[4-9]$/.test(row.date) || place.date !== row.date || place.start !== row.start ||
      place.title !== row.title || ![row.start, row.end].every((s) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s)) ||
      row.start >= row.end || !row.title || !row.detail_checked ||
      typeof place.hold_location !== 'boolean' || (!place.hold_location && !row.location))
    throw new Error('방문 회차와 장소 원장의 식별자·시각·장소를 확인하십시오.');
  seen.add(row.id);
  const topics = row.topics ?? [];
  if (!Array.isArray(topics) || topics.some(topic => typeof topic !== 'string' || !topic.trim()))
    throw new Error('활동의 공식 주제 분류를 확인하십시오. ' + row.id);
  const review = row.general_trends_review;
  if (review && (review.source !== row.url || !review.section || !review.summary || !Date.parse(review.checked)))
    throw new Error('기술 동향 검토의 원문과 시점을 확인하십시오. ' + row.id);
  const sources = [...new Set([row.url, ...row.sources].map(publicLink))];
  return {
    id: row.id, title: row.title, date: row.date, start: row.start, end: row.end,
    location: row.location, locationHold: place.hold_location ? place.lookup : null,
    ...trackLink(row),
    access: row.access, conditions: row.conditions, track: row.track, topics: [...new Set(topics)], eventType: row.event_type,
    standardExtra: row.standard_extra_usd, premiumExtra: row.premium_extra_usd,
    registrations: (references.get(row.id) ?? []).map(({ id, name, ref }) => {
      if (ref.date !== row.date || ref.location !== row.location || !sources.includes(publicLink(ref.source)))
        throw new Error('기업 자료와 회차의 날짜·장소·출처가 다릅니다.');
      return { id, name };
    }),
    ...(review ? {generalTrends: review} : {}),
    sources, checked: row.detail_checked.slice(0, 10),
  };
});
if ([...references.keys()].some((id) => !seen.has(id))) throw new Error('기업 근거가 가리키는 회차가 없습니다.');
if (!rows.length || places.activities.length !== seen.size || seen.size !== byId.size)
  throw new Error('활동 원장과 목적지 원장의 회차 수가 다릅니다.');
const quote = JSON.stringify;
const output = '// 방문 활동·목적지 원장에서 생성합니다. 수정 후 가져오기 명령을 다시 실행하십시오.\n' +
  "import type { ProgramRow } from './programTypes.js';\n" +
  'export const programChecked = ' + quote(ledger.as_of.slice(0, 10)) + ';\n' +
  'export const programRows: ProgramRow[] = [\n' + rows.map((row) => '  ' + quote(row)).join(',\n') + '\n];\n';
emitFacts('programFacts.ts', output);
