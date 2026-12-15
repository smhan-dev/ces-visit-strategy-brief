import type { Activity, Company, Dataset, Track } from '../engine/types.js';
import { DATA_VERIFIED_AT } from '../config.js';
import { buildDataset, type DatasetBase } from '../engine/dataset.js';
import { validateExhibitorRecords, type VerifiedExhibitor } from '../engine/exhibitors.js';
import { scheduledBoothIds, CES_COMPANY_CATALOG } from '../events/ces2027/companyCatalog.js';
import { visitFacts } from '../events/ces2027/visitFacts.js';
import { EXHIBITOR_RECORDS } from './exhibitors.js';
import { sessionUrl } from './sources.js';

/*
 * CES 2027 모빌리티·차량 소프트웨어·피지컬 AI 공개 자료 (확인일 2026-11-26).
 * 전체 일정이나 실시간 정보가 아니다. 한 줄을 바꾸려면 해당 활동 객체의 facts만 고친다.
 * 부스(전시사)는 exhibitors.ts에서 관리하고, 여기서 검사 후 루트 계산용 활동으로 합친다.
 * facts = 공개 사실, planner = 기획자가 제안한 주제 분류·질문.
 */

const V = DATA_VERIFIED_AT;

export const COMPANIES: Company[] = [
  {
    id: 'sonatus',
    name: 'Sonatus',
    intro: '차량 소프트웨어 기업. CES 2027 부스에서 차량 데이터·AI 검증을 소개합니다.',
    meetingFact: '공개 부스는 Standard로 방문 가능. 담당팀 미팅은 해당 기업에 직접 문의할 수 있으며 현재 미팅은 확정되지 않았습니다.',
    sources: [{ label: 'Sonatus at CES 2027', url: 'https://www.sonatus.com/sonatus-at-ces-2027/' }],
  },
  {
    id: 'dspace',
    name: 'dSPACE',
    intro: '차량 시뮬레이션·HIL/SIL 검증 도구 기업. CES 2027 전시사로 등록돼 있습니다.',
    meetingFact: '공개 부스는 Standard로 방문 가능. 미팅은 확정되지 않았습니다.',
    sources: [
      {
        label: 'CES 전시사 페이지: dSPACE',
        url: 'https://exhibitors.ces.tech/8_0/exhibitor/exhibitor-details.cfm?exhid=0013A00001eXqrVQAS',
      },
      { label: 'dSPACE CES 2027 안내', url: 'https://www.dspace.com/en/inc/home/company/events/othertradeshows/ces-2027.cfm' },
    ],
  },
  {
    id: 'nvidia',
    name: 'NVIDIA',
    intro: 'AI 컴퓨팅 기업. ‘Inside the AI Factory’ 세션의 관련 기업으로 표기돼 있습니다.',
    meetingFact: '검토한 자료에 공개 부스·미팅 정보가 없습니다.',
    sources: [{ label: 'CES 일정: Inside the AI Factory', url: sessionUrl('inside-the-ai-factory-engineering-intelligence-at-scale') }],
  },
  {
    id: 'ptc',
    name: 'PTC',
    intro: '제품 개발 소프트웨어 기업. ‘Inside the AI Factory’ 세션의 관련 기업으로 표기돼 있습니다.',
    meetingFact: '검토한 자료에 공개 부스·미팅 정보가 없습니다.',
    sources: [{ label: 'CES 일정: Inside the AI Factory', url: sessionUrl('inside-the-ai-factory-engineering-intelligence-at-scale') }],
  },
  {
    id: 'ey',
    name: 'EY',
    intro: '글로벌 회계·컨설팅 기업. ‘The End of the Disposable Car’ 세션을 주관합니다.',
    meetingFact: '검토한 자료에 공개 부스·미팅 정보가 없습니다.',
    sources: [
      {
        label: 'CES 일정: The End of the Disposable Car',
        url: sessionUrl('the-end-of-the-disposable-car-ais-circular-mobility-future-presented-by-ey'),
      },
    ],
  },
  {
    id: 'sae',
    name: 'SAE International',
    intro: '모빌리티 엔지니어링 단체. 초청 전용 Executive Mobility Roundtable에 협력합니다.',
    meetingFact: '라운드테이블은 초청 전용이며 장소가 공개되지 않았습니다.',
    sources: [{ label: 'CES 일정: Executive Mobility Roundtable', url: sessionUrl('executive-mobility-roundtable-in-partnership-with-sae') }],
  },
  {
    id: 'aptiv',
    name: 'Aptiv',
    intro: '차량 기술 기업. 1/6 피지컬 AI 검증, 1/7 차량 내 맥락 인식 AI 세션을 주관합니다.',
    meetingFact: '검토한 자료에 공개 부스·미팅 정보가 없습니다.',
    sources: [
      {
        label: 'CES 일정: Trusting AI in the Real World',
        url: sessionUrl('trusting-ai-in-the-real-world-validating-physical-ai-at-scale-presented-by-aptiv'),
      },
      {
        label: 'CES 일정: Beyond the Prompt',
        url: sessionUrl('beyond-the-prompt-how-context-aware-ai-will-transform-the-vehicle-presented-by-aptiv'),
      },
    ],
  },
];

export const TRACKS: Track[] = [
  { id: 'connect2car', name: 'Connect2Car' },
  { id: 'vehicle-tech', name: 'Vehicle Tech and Advanced Mobility' },
];

/** 세션·초청 행사. 부스는 src/data/exhibitors.ts에서 따로 관리한다. */
export const SESSIONS: Activity[] = [
  {
    id: 'session-ai-factory',
    type: 'session',
    facts: {
      title: 'Inside the AI Factory: Engineering Intelligence at Scale',
      descriptionKo: '대규모 엔지니어링 AI(‘AI 팩토리’) 구축을 다루는 세션. NVIDIA·PTC 관련.',
      companyIds: ['nvidia', 'ptc'],
      companyNote: 'NVIDIA·PTC 관련 세션',
      timing: { kind: 'fixed', date: '2027-01-06', start: '10:00', end: '10:40' },
      venue: { zone: 'lvcc-north', building: 'LVCC North Hall', floor: '2층', room: 'N261', disclosed: true },
      access: { kind: 'standard' },
      sources: [{ label: 'CES 일정: Inside the AI Factory', url: sessionUrl('inside-the-ai-factory-engineering-intelligence-at-scale') }],
      verifiedAt: V,
    },
    planner: {
      topics: ['ai-engineering', 'physical-ai'],
      roles: ['tech', 'exec'],
      outcomes: ['market', 'tech-review'],
      question: { default: '발표에서 다룬 엔지니어링 AI 사례를 차량 개발 조직에 적용할 때 첫 단계는 무엇입니까?' },
    },
  },
  {
    id: 'session-sdv-scale',
    type: 'session',
    facts: {
      title: 'SDV at Scale: Why Standard Data Decides Who Ships Faster',
      descriptionKo: '표준 데이터가 SDV 출시 속도를 가르는 이유를 다루는 세션. Sonatus CMO가 발표에 참여합니다.',
      companyIds: ['sonatus'],
      companyNote: 'Sonatus CMO 발표 참여',
      timing: { kind: 'fixed', date: '2027-01-06', start: '11:00', end: '11:40' },
      venue: { zone: 'lvcc-west', building: 'LVCC West Hall', floor: '2층', room: 'W218', disclosed: true },
      access: { kind: 'track', trackId: 'connect2car' },
      seating: 'first-come',
      sources: [{ label: 'CES 일정: SDV at Scale', url: sessionUrl('sdv-at-scale-why-standard-data-decides-who-ships-faster') }],
      verifiedAt: V,
    },
    planner: {
      topics: ['sdv'],
      roles: ['bizdev', 'exec', 'tech'],
      outcomes: ['market', 'partner'],
      question: {
        default: '표준 데이터 체계를 먼저 갖춘 팀은 출시 속도에서 무엇이 달라졌습니까?',
        bizdev: '발표에서 말한 표준 데이터 체계에 외부 협력사가 참여하려면 어떤 조건이 필요합니까?',
      },
    },
  },
  {
    id: 'session-ey-disposable-car',
    type: 'session',
    facts: {
      title: "The End of the Disposable Car: AI's Circular Mobility Future",
      descriptionKo: 'AI와 순환형 모빌리티의 미래를 다루는 EY 주관 세션.',
      companyIds: ['ey'],
      companyNote: 'presented by EY',
      timing: { kind: 'fixed', date: '2027-01-06', start: '11:00', end: '11:40' },
      venue: { zone: 'lvcc-west', building: 'LVCC West Hall', floor: '2층', room: 'W232', disclosed: true },
      access: { kind: 'standard' },
      sources: [
        {
          label: 'CES 일정: The End of the Disposable Car',
          url: sessionUrl('the-end-of-the-disposable-car-ais-circular-mobility-future-presented-by-ey'),
        },
      ],
      verifiedAt: V,
    },
    planner: {
      topics: ['mobility-business'],
      roles: ['exec', 'bizdev'],
      outcomes: ['market', 'partner'],
      question: { default: '순환형 모빌리티 모델에서 부품·소프트웨어 공급사의 수익 구조는 어떻게 바뀝니까?' },
    },
  },
  {
    id: 'invite-sae-roundtable',
    type: 'invite',
    facts: {
      title: 'Executive Mobility Roundtable (in partnership with SAE)',
      descriptionKo: '모빌리티 경영진 라운드테이블. Standard 필터에도 보이지만 초청 전용이며 장소가 공개되지 않았습니다.',
      companyIds: ['sae'],
      companyNote: 'SAE 협력',
      timing: { kind: 'fixed', date: '2027-01-06', start: '12:00', end: '14:00' },
      venue: { zone: null, building: '장소 미공개', disclosed: false },
      access: { kind: 'invite-only', listedUnderStandardFilter: true },
      sources: [{ label: 'CES 일정: Executive Mobility Roundtable', url: sessionUrl('executive-mobility-roundtable-in-partnership-with-sae') }],
      verifiedAt: V,
    },
    planner: {
      topics: ['mobility-business'],
      roles: ['exec'],
      outcomes: ['partner'],
      question: { default: '참석 자격과 초청 절차는 어디에서 확인합니까?' },
    },
  },
  {
    id: 'session-aptiv-trusting-ai',
    type: 'session',
    facts: {
      title: 'Trusting AI in the Real World: Validating Physical AI at Scale',
      descriptionKo: '실제 환경에서 피지컬 AI를 대규모로 검증하는 방법을 다루는 Aptiv 주관 세션.',
      companyIds: ['aptiv'],
      companyNote: 'presented by Aptiv',
      timing: { kind: 'fixed', date: '2027-01-06', start: '13:10', end: '13:40' },
      venue: {
        zone: 'fontainebleau',
        building: 'Fontainebleau Las Vegas',
        floor: '4층',
        room: 'Azure Ballroom',
        stage: 'Discovery Stage',
        disclosed: true,
      },
      access: { kind: 'standard' },
      sources: [
        {
          label: 'CES 일정: Trusting AI in the Real World',
          url: sessionUrl('trusting-ai-in-the-real-world-validating-physical-ai-at-scale-presented-by-aptiv'),
        },
      ],
      verifiedAt: V,
    },
    planner: {
      topics: ['physical-ai', 'simulation'],
      roles: ['tech', 'exec'],
      outcomes: ['tech-review', 'market'],
      question: { default: '피지컬 AI를 실제 환경에서 검증할 때 어떤 지표로 신뢰성을 판단합니까?' },
    },
  },
  {
    id: 'session-vehicle-data-value',
    type: 'session',
    facts: {
      title: 'Turning Vehicle Data Into Value',
      descriptionKo: '차량 데이터를 사업 가치로 바꾸는 방법을 다루는 세션.',
      companyIds: [],
      timing: { kind: 'fixed', date: '2027-01-07', start: '11:00', end: '11:40' },
      venue: { zone: 'lvcc-west', building: 'LVCC West Hall', floor: '2층', room: 'W219', disclosed: true },
      access: { kind: 'track', trackId: 'vehicle-tech' },
      sources: [{ label: 'CES 일정: Turning Vehicle Data Into Value', url: sessionUrl('turning-vehicle-data-into-value') }],
      verifiedAt: V,
    },
    planner: {
      topics: ['sdv', 'mobility-business'],
      roles: ['bizdev', 'exec'],
      outcomes: ['market', 'partner'],
      question: { default: '차량 데이터로 수익을 만든 사례에서 데이터 소유·이용 동의는 어떻게 정리했습니까?' },
    },
  },
  {
    id: 'session-simulating-road',
    type: 'session',
    facts: {
      title: 'Simulating the Road Ahead',
      descriptionKo: '차량 시뮬레이션과 합성 데이터를 다루는 세션.',
      companyIds: [],
      timing: { kind: 'fixed', date: '2027-01-07', start: '15:00', end: '15:40' },
      venue: { zone: 'lvcc-west', building: 'LVCC West Hall', floor: '2층', room: 'W219', disclosed: true },
      access: { kind: 'track', trackId: 'vehicle-tech' },
      sources: [{ label: 'CES 일정: Simulating the Road Ahead', url: sessionUrl('simulating-the-road-ahead') }],
      verifiedAt: V,
    },
    planner: {
      topics: ['simulation'],
      roles: ['tech'],
      outcomes: ['tech-review'],
      question: { default: '합성 데이터로 검증한 결과를 실차 시험 결과와 어떻게 대조합니까?' },
    },
  },
  {
    id: 'session-aptiv-beyond-prompt',
    type: 'session',
    facts: {
      title: 'Beyond the Prompt: How Context-Aware AI Will Transform the Vehicle',
      descriptionKo: '차량 안에서 맥락을 인식하는 AI를 다루는 Aptiv 주관 세션.',
      companyIds: ['aptiv'],
      companyNote: 'presented by Aptiv',
      timing: { kind: 'fixed', date: '2027-01-07', start: '15:15', end: '15:45' },
      venue: { zone: 'lvcc-west', building: 'LVCC West Hall', floor: '1층', stage: 'Mobility Stage', disclosed: true },
      access: { kind: 'standard' },
      sources: [
        {
          label: 'CES 일정: Beyond the Prompt',
          url: sessionUrl('beyond-the-prompt-how-context-aware-ai-will-transform-the-vehicle-presented-by-aptiv'),
        },
      ],
      verifiedAt: V,
    },
    planner: {
      topics: ['physical-ai', 'sdv'],
      roles: ['tech', 'bizdev'],
      outcomes: ['market', 'tech-review'],
      question: { default: '맥락 인식 AI가 차량에서 쓰는 데이터 중 외부 공급사가 맡을 수 있는 범위는 어디까지입니까?' },
    },
  },
];

// The original two saved booth IDs are aliases for live registrations. Do not resurrect
// a removed registration or an outdated location through a saved example or draft.
const currentRecords = EXHIBITOR_RECORDS.flatMap(record => {
  const id = Object.entries(scheduledBoothIds).find(([, booth]) => booth === 'booth-' + record.facts.id)?.[0];
  if (!id) return [record];
  const company = CES_COMPANY_CATALOG.registrations.find(c => c.id === id);
  const location = record.facts.location;
  if (!company || location.status !== 'confirmed') return [];
  const current = visitFacts.find(v => v.id === id);
  if (!current?.places.some(p => p.zone === location.zone && '#' + p.number === location.booth)) return [];
  return [{ ...record, facts: { ...record.facts, name: company.name } }];
});
const VALIDATED = validateExhibitorRecords(currentRecords);
/** 검사를 통과한 전시사(동결됨) */
export const SAMPLE_EXHIBITORS: readonly VerifiedExhibitor[] = VALIDATED.exhibitors;
/** 운영 데이터 검사에서 나온 문제(필수 항목 누락·잘못된 출처 등) */
export const EXHIBITOR_ISSUES = VALIDATED.issues;

export const SAMPLE_BASE: DatasetBase = {
  label: 'CES 2027 모빌리티·차량 소프트웨어·피지컬 AI 공개 자료',
  verifiedAt: V,
  companies: COMPANIES.flatMap(c => {
    if (!EXHIBITOR_RECORDS.some(r => r.facts.companyId === c.id)) return [c];
    const active = SAMPLE_EXHIBITORS.find(e => e.companyId === c.id);
    return active ? [{...c, name: active.name}] : [];
  }),
  tracks: TRACKS,
  sessions: SESSIONS,
  dates: ['2027-01-06', '2027-01-07'],
};

export const SAMPLE_DATASET: Dataset = buildDataset(SAMPLE_BASE, SAMPLE_EXHIBITORS);
