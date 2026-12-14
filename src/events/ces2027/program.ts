import {cesMovement,routeBooths} from './movement.js';
import { exhibitHours } from './visitFacts.js';
import { buildingZone, companyBooths } from './visits.js';
import { PROGRAM_TOPIC_LABELS } from '../../data/labels.js';
import { SAMPLE_DATASET } from '../../data/sample.js';
import type { Access, Activity, Dataset, DateId, TopicId, Venue } from '../../engine/types.js';
import { usd } from '../../engine/format.js';
import { programChecked, programRows } from './programFacts.js';
import type { ProgramRow } from './programTypes.js';

import { passFacts } from './passFacts.js';
import { isIsoDate } from '../../engine/time.js';

// Pre-contract snapshot: only products on the published price list are entitlements.
// New exports replace this list in full. Schedule labels alone never grant access.
const legacyProducts: readonly string[] = [
  'Artificial Intelligence',
  'Energy Future',
  'Enterprise Innovation',
  'Health',
  'Home Entertainment and Streaming',
  'Manufacturing',
  'Resilient Communities',
  'Retail',
  'Robotics',
  'Vehicle Tech and Advanced Mobility',
  'Wearables',
  'XR and Spatial Computing',
  'The Spoon: AgTech Summit',
  'The Spoon: Food Tech Summit',
  "Novaspace: Exploring Tomorrow's Space Technologies",
  'CONNECTIONS Summit: Business of Smart Home',
  'Quantum Means Business: A Quantum World Congress Program',
  'Digital Hollywood: AI & Super Creativity',
  'Connect2Car: Connected Vehicle Intelligence',
];
const productNames = (passFacts as { trackNames?: readonly string[] }).trackNames ?? legacyProducts;
export const trackId = (name: string) =>
  name === 'Connect2Car: Connected Vehicle Intelligence'
    ? 'connect2car'
    : name === 'Vehicle Tech and Advanced Mobility'
      ? 'vehicle-tech'
      : name;
const tracks = new Map(productNames.map((name) => [trackId(name), name]));

export function productFor(row: ProgramRow) {
  const label = row.trackProduct === undefined ? row.track : row.trackProduct;
  if (row.trackProduct === undefined && !row.trackEvidence)
    return label && productNames.includes(label) ? trackId(label) : null;
  if (label===null && !row.trackEvidence) return null;
  const invalid = () => new Error('회차 판매 상품과 연결 근거를 확인하십시오. '+row.id);
  if (!label || !productNames.includes(label) || row.access!=='유료 트랙') throw invalid();
  if (label !== row.track || row.trackEvidence) {
    const ref=row.trackEvidence;
    if (!ref?.source?.startsWith('https://') || !URL.canParse(ref.source) ||
      !ref.section?.trim() || !isIsoDate(ref.checked)) throw invalid();
    const url=new URL(ref.source);
    if (url.username || url.password) throw invalid();
  }
  return trackId(label);
}

function accessOf(row: ProgramRow): Access {
  if (row.access === '패스 포함') return { kind: 'standard' };
  if (row.access === '유료 트랙' && row.premiumExtra === 0) {
    const id = productFor(row);
    return id
      ? { kind: 'track', trackId: id }
      : { kind: 'track', trackId: 'unlinked/' + row.id, productUnverified: true };
  }
  if (row.access === '별도 교육' && row.standardExtra !== null && row.standardExtra === row.premiumExtra)
    return { kind: 'separate-ticket', amount: row.standardExtra };
  if (row.conditions.includes('초청 필요')) return { kind: 'invite-only', listedUnderStandardFilter: true };
  return {
    kind: 'conditional',
    reason: [row.access, ...row.conditions, '입장 조건 확인 후 방문할 수 있습니다.'].join(' · '),
  };
}

function admissionText(row: ProgramRow): string {
  const price = (v: number | null) => (v === null ? '추가금 미확인' : '추가금 ' + usd(v));
  if (row.access === '패스 포함') return 'Standard·Premium 포함';
  if (row.access === '유료 트랙') {
    const id = productFor(row);
    const item = id ? tracks.get(id) + ' 트랙 · Standard 추가금 미확인' : '개별 구매 상품과 추가금 확인 필요';
    return item + (row.premiumExtra === 0 ? ' · Premium 포함' : ' · Premium 적용 확인 필요');
  }
  if (row.access === '별도 유료 행사') return '별도 구매 · 티켓 가격 미확인';
  if (row.access === '주최자 별도 조건' && row.standardExtra !== null)
    return '주최자 별도 티켓 ' + usd(row.standardExtra);
  if (row.standardExtra === null && row.premiumExtra === null) return row.access;
  return row.standardExtra === row.premiumExtra
    ? row.access + ' · 두 패스 모두 ' + price(row.standardExtra)
    : row.access + ' · Standard ' + price(row.standardExtra) + ' · Premium ' + price(row.premiumExtra);
}
function venueOf(row: ProgramRow, previous?: Activity): Venue {
  if (!row.location || row.locationHold) return { zone: null, building: '', disclosed: false };
  // Preserve schematic room identifiers only while the actual published destination still matches.
  const known = previous?.facts.venue;
  const parts = row.location.split(',').map((s) => s.trim());
  const area = parts[0] === 'LVCC' ? 'LVCC ' + parts[1] : parts[0]!;
  const aliases: Record<string, string> = { 'LVCC North Hall': 'lvcc-north', 'LVCC West Hall': 'lvcc-west', Fontainebleau: 'fontainebleau' };
  const zone = buildingZone(aliases[area] ?? area);
  const room = known?.room || known?.stage;
  if (known?.zone === zone && room && parts.includes(room) && (!known.floor || parts.includes('Level ' + known.floor.replace('층', ''))))
    return { ...known };
  return { zone, building: row.location, disclosed: true };
}

const topicsByTrack: Record<string, TopicId[]> = {
  'Connect2Car: Connected Vehicle Intelligence': ['sdv'],
  'Vehicle Tech and Advanced Mobility': ['mobility-business'],
  'Artificial Intelligence': ['ai-engineering'],
};
// Keep the specialist interest narrower than the general AI category. The official
// topic and the published session title must both support an engineering connection.
function sessionTopics(row: ProgramRow, previous?: Activity): TopicId[] {
  const topics = new Set<TopicId>(previous?.planner.topics ?? topicsByTrack[row.track ?? ''] ?? []);
  for (const topic of row.topics) {
    if (Object.hasOwn(PROGRAM_TOPIC_LABELS, topic)) topics.add(topic as keyof typeof PROGRAM_TOPIC_LABELS);
  }
  if (topics.has('Artificial Intelligence') &&
      /\b(?:AI (?:stack|infrastructure|engineering)|AI at the edge|intelligent edge|data centers?|physical AI development|AI factory|AI inference)\b/i.test(row.title)) {
    topics.add('ai-engineering');
  }
  return [...topics];
}

// Eight selections saved by the original site use older identifiers. Match the verified occurrence, including repeat sessions at the same URL.
const savedIds: Record<string, string> = {
  'CES27-6df64c29cd8eb6a6': 'session-ai-factory', 'CES27-74f11a6f24778434': 'session-sdv-scale',
  'CES27-8176850d9f6fa016': 'session-ey-disposable-car', 'CES27-ae595f6c1bf2bdc4': 'invite-sae-roundtable',
  'CES27-39b2efcd837c31ed': 'session-aptiv-trusting-ai', 'CES27-18f574ebc1d06f79': 'session-vehicle-data-value',
  'CES27-dffa44af929f01e8': 'session-simulating-road', 'CES27-f96e5fc8cf14e1e9': 'session-aptiv-beyond-prompt',
};
const previousById = new Map(SAMPLE_DATASET.activities.map((a) => [a.id, a]));
const sessions: Activity[] = programRows.map((row) => {
  if (row.trackEvidence || row.trackProduct!==undefined) productFor(row);
  const previous = previousById.get(savedIds[row.id] ?? '');
  const access = accessOf(row);
  return {
    id: previous?.id ?? row.id,
    type: access.kind === 'invite-only' ? 'invite' : 'session',
    facts: {
      ...previous?.facts,
      title: row.title,
      descriptionKo: previous?.facts.descriptionKo ?? row.track ?? row.access,
      companyIds: previous?.facts.companyIds ?? [],
      companyNote: previous?.facts.companyNote ?? (row.registrations.length ? '관련 기업 · ' + row.registrations.map((r) => r.name).join(', ') : undefined),
      timing: { kind: 'fixed', date: row.date, start: row.start, end: row.end },
      venue: venueOf(row, previous),
      access,
      seating: row.conditions.includes('좌석 선착순') ? 'first-come' : previous?.facts.seating,
      program: { id: row.id, kind: row.eventType, registrations: row.registrations, publishedVenue: row.location,
        locationHold: row.locationHold, track: row.track, admission: admissionText(row), conditions: row.conditions,
        includedAfterApproval: row.access === '패스 등재·추가 조건' && row.standardExtra === 0 && row.premiumExtra === 0,
        externalFee: row.access === '주최자 별도 조건' && row.standardExtra === row.premiumExtra ? row.standardExtra : null },
      verifiedAt: row.checked,
      sources: [...row.sources.map((url, index) => ({
        label: index === 0 ? '회차 원문' : new URL(url).pathname.replace(/\/$/, '').split('/').at(-1) + ' · 근거 ' + index, url,
      })),...(row.trackEvidence&&productFor(row)?[{label:row.trackEvidence.section,url:row.trackEvidence.source}]:[])],
    },
    planner: {
      roles: [], outcomes: [],
      question: { default: '이 활동에서 확인한 내용 중 당사 사업에 적용할 수 있는 부분은 무엇입니까?' },
      ...previous?.planner,
      topics: sessionTopics(row, previous),
    },
  };
});

const legacyBooths: Activity[] = SAMPLE_DATASET.activities.filter((a) => a.type === 'booth').map((a) => ({
  ...a, facts: {...a.facts, timing: {kind:'flexible', dates:exhibitHours.map((w) => w.date as DateId), hours:exhibitHours},
    sources:[...a.facts.sources, {label:'전시장 운영시간', url:exhibitHours[0]!.source}]},
}));
export const CES_DATASET: Dataset = {
  label: 'CES 2027 방문 일정', verifiedAt: programChecked,
  companies: SAMPLE_DATASET.companies, tracks: [...tracks].map(([id, name]) => ({ id, name })),
  activities: [...sessions, ...legacyBooths, ...companyBooths, ...routeBooths], movement:cesMovement,
};
