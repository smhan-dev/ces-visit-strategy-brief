import {
  COMPANY_GOALS,
  type Capability,
  type CompanyCatalog,
  type CompanyGoal,
  type CompanyRegistration,
  type Evidence,
} from '../../engine/companyMatch.js';
import { isIsoDate } from '../../engine/time.js';
import { profileVocabulary } from '../../headless/profile.js';
import type { Brief } from '../../engine/types.js';
import { checkedVersion, companies, reviewedProducts } from './companyFacts.js';

// 용어는 후보 검색에만 사용합니다. 거래 역할은 별도로 근거를 확인한 경우에만 연결합니다.
const vocabulary = {
  'food-analysis': [
    '식품 분석',
    '식품 검사',
    '식품 품질',
    '식품용 센서',
    '식품용 분광',
    'food inspection',
    'food quality',
    'food sensor',
  ],
  'vehicle-sensor': ['차량용 센서', '차량 센서', '차량용 인지 센서', '자동차 센서', 'automotive sensor', 'vehicle sensor'],
  'vehicle-software': ['차량 데이터', '차량 소프트웨어', 'SDV', 'vehicle software', 'vehicle data'],
  'physical-ai': ['로보틱스', '로봇', 'physical AI', 'robotics'],
  optics: ['분광 센서', '영상 센서', '광학 모듈', 'spectral imaging'],
  audio: ['오디오', '음성', '코덱', 'audio'],
  health: ['헬스케어', '의료기기', '병원'],
  power: ['전력', '전원 솔루션', 'power supply'],
  battery: ['배터리', '리튬이온', 'battery'],
  'battery-data': ['배터리 데이터', 'battery data'],
  fleet: ['차량 관제', '운행 관리', '텔레매틱스', 'telematics', 'fleet management'],
  'cold-chain': ['콜드체인', '저온 유통', 'cold chain'],
  'product-testing': ['제품 성능 검증', '제품 시험', '인증 시험', '제품 인증', 'product testing'],
  'automotive-testing': ['자동차 시험', '차량 시험', '자동차 인증', 'automotive testing'],
  'connected-testing': ['연결 기기 시험', '연결 기기 인증', 'connected technology testing'],
  'medical-device-testing': ['의료기기 시험', '의료기기 인증', 'medical device testing'],
  'phone-accessory': ['휴대전화 액세서리', '스마트폰 액세서리', '휴대폰 액세서리', 'mobile phone accessories', 'phone accessories'],
  charging: ['충전', 'charging'],
  electrification: ['전동화', 'electrification'],
  solar: ['태양광', 'solar power'],
  'fire-monitoring': ['화재 감지', '화재 경보', 'fire detection'],
  accessibility: ['접근성', '보행 보조', '수어', '휠체어'],
  connectivity: ['무선 통신', '무선 연결', 'wireless communication'],
  wearable: ['웨어러블', 'wearable'],
  'smart-home': ['스마트홈', 'smart home', 'Matter 호환'],
  iot: ['사물인터넷', 'IoT'],
  monitoring: ['시설 감시', '설비 감시'],
  intelligence: ['소비자 분석', '운영 분석', '데이터 분석'],
  computing: ['반도체', '칩 설계', 'semiconductor'],
  'edge-ai': ['엣지 AI', 'edge AI', '온디바이스 AI'],
  quantum: ['양자', 'quantum'],
  'photonic-computing': ['광자 컴퓨팅', '광자 기반 컴퓨팅', 'photonic computing'],
  content: ['음악', '콘텐츠'],
  kitchen: ['주방', 'kitchen'],
  fermentation: ['발효기', 'fermenter'],
  groceries: ['식재료', '식품 재고'],
  catering: ['급식', '식판 분석'],
  delivery: ['식품 배송', '자율배송', 'food delivery'],
  logistics: ['공급망', '수입 통관', '조달 지원'],
  risk: ['컴플라이언스', '위험 평가'],
} satisfies Record<string, readonly string[]>;
type Topic = keyof typeof vocabulary;

// 전시 등록 ID별 제품 분류. 같은 분야에 있다는 이유로 미팅·협력 의향을 부여하지 않습니다.
const topics: Record<string, readonly Topic[]> = {
  '0014V00003F0chPQAR': ['vehicle-software'],
  '0013A00001eXqrVQAS': ['vehicle-sensor', 'vehicle-software'],
  '0013000001N9idyAAB': ['power', 'charging'],
  '0013000001KaMCFAA3': ['computing', 'iot'],
  '0014V00003OuDeHQAV': ['wearable', 'connectivity'],
  '001Pp00001Q9KMmIAN': ['optics'],
  '0013000001KaLvDAAV': ['computing', 'power', 'audio'],
  '0013A00001YWKaPQAX': ['physical-ai'],
  '0013000000JA0suAAD': ['audio'],
  '0013000001KaMcEAAV': ['connectivity'],
  '0013A00001W62OhQAJ': ['electrification'],
  '0013000001KaMTiAAN': ['optics'],
  '001Pp00001TRnBZIA1': ['photonic-computing'],
  '0013A00001eZMptQAG': ['health'],
  '001Pp000004s9GvIAI': ['health'],
  '001Pp00000XAjk5IAD': ['intelligence'],
  '0013000001KYVUxAAP': ['health', 'wearable'],
  '0013A00001a14TiQAI': ['health'],
  '0014V00003sqC7EQAU': ['smart-home'],
  '001Pp00002VSxrxIAD': ['power', 'solar'],
  '001Pp00001ZobREIAZ': ['content'],
  '001Pp00002VUouAIAT': ['optics', 'edge-ai'],
  '001Pp00002Wi6uJIAR': ['physical-ai'],
  '001Pp00001UHW8AIAX': ['health', 'accessibility'],
  '001Pp00000o2Te4IAE': ['computing', 'audio', 'edge-ai'],
  '001Pp00002Z4kofIAB': ['health', 'audio'],
  '0014V00002JHsRJQA1': ['monitoring', 'iot', 'edge-ai'],
  '0014V00003NBBl1QAH': ['battery'],
  '001Pp00002UWP94IAH': ['fire-monitoring', 'monitoring'],
  '001Pp00002UPYPFIA5': ['risk'],
  '001Pp00002NRk3yIAD': ['kitchen', 'fermentation'],
  '0014V00001gaXFvQAM': ['food-analysis', 'optics'],
  '001Pp00002WtCTLIA3': ['monitoring'],
  '001Pp00002GX9rxIAD': ['kitchen', 'groceries'],
  '0013A00001egVjNQAU': ['catering', 'health'],
  '001Pp00001audzAIAQ': ['delivery', 'physical-ai'],
  '001Pp00002HtmPNIAZ': ['logistics'],
  '001Pp00000nkM1KIAU': ['food-analysis'],
  '001Pp00002UlNmwIAF': ['accessibility'],
  '001Pp00001XpprNIAR': ['accessibility', 'physical-ai'],
  '001Pp00002UldZtIAJ': ['accessibility'],
  '001Pp00002UldbXIAR': ['accessibility'],
  '001Pp00002Rkwq3IAB': ['accessibility'],
  '001Pp00002bwfsWIAQ': ['accessibility', 'audio'],
  '0014V00003NBBl9QAH': ['accessibility', 'audio'],
  '001Pp000002LDHFIA4': ['accessibility'],
  '001Pp00002ZsTUXIA3': ['accessibility'],
  '0014V000046PtFSQA0': ['wearable'],
  '001Pp00002SIj0kIAD': ['accessibility'],
  '001Pp00002UPW9fIAH': ['intelligence'],
};
// Adjacent-use matches require confirmation. A battery material and a storage-site fire detector
// are both relevant to power facilities, but only the former is itself a battery component.
const relatedTopics: Record<string, readonly Topic[]> = {
  '001Pp00000cRQrnIAG': ['battery'],
  '0014V00003NBBl1QAH': ['power'],
  '001Pp00002UWP94IAH': ['power', 'battery'],
  '0013A00001W62OhQAJ': ['power'],
  '0014V000046PtFSQA0': ['connectivity'],
};

interface RoleReview {
  goal: CompanyGoal;
  products: Topic[];
  relatedProducts?: Topic[];
  supportingRole?: boolean;
  /** 해당 역할의 활동 지역만 표시합니다. 지원 사례는 직접 판매 근거로 올리지 않습니다. */
  markets?: string[];
  sourceField: 'product' | 'business' | 'participation';
  question: string;
}
const roles: Record<string, RoleReview[]> = {
  '0013A00001YWGF4QAP': [
    {
      goal: 'integrate',
      products: ['iot', 'fleet', 'cold-chain'],
      sourceField: 'business',
      question: '당사의 장비를 기존 IoT 플랫폼에 연결하려면 어떤 인터페이스와 시험 조건이 필요합니까?',
    },
  ],
  '001Pp00000cRQrnIAG': [
    {
      goal: 'integrate',
      products: ['charging', 'battery-data'],
      relatedProducts: ['battery'],
      sourceField: 'business',
      question: '당사의 충전기나 배터리 구동 제품에 LiionIQ를 적용할 때 필요한 기술 조건과 라이선스 범위는 무엇입니까?',
    },
  ],
  '0014V00002JIK5CQAX': [
    {
      goal: 'validate',
      products: ['automotive-testing', 'medical-device-testing', 'connected-testing'],
      relatedProducts: ['vehicle-sensor', 'vehicle-software', 'health', 'connectivity', 'power'],
      sourceField: 'product',
      question: '당사 제품의 시험을 수행할 수 있는지, 적용 규격과 시험 설비를 확인할 수 있습니까?',
    },
  ],
  '0013000001KaNGeAAN': [
    {
      goal: 'validate',
      products: ['product-testing'],
      relatedProducts: ['automotive-testing', 'medical-device-testing', 'connected-testing'],
      sourceField: 'business',
      question: '당사의 제품 성능을 검증할 수 있는 시험 항목과 인증 범위를 어떻게 확인할 수 있습니까?',
    },
  ],
  '0013000001KaMvDAAV': [
    {
      goal: 'distribute',
      products: ['phone-accessory'],
      supportingRole: true,
      sourceField: 'business',
      question: '다른 제조사의 휴대전화 액세서리도 유통합니까? 신규 제품 검토 조건과 취급 국가를 확인할 수 있습니까?',
    },
  ],
  '001Pp00001TRnBZIA1': [
    {
      goal: 'explore',
      products: ['quantum'],
      sourceField: 'participation',
      question: '양자 인증과 키 분배 기술이 적용되는 환경과 검증 범위는 어디까지입니까?',
    },
  ],
  '0014V00001gaXFvQAM': [
    {
      goal: 'integrate',
      products: ['food-analysis', 'optics'],
      sourceField: 'business',
      question: '당사 식품 시료와 필요한 파장대를 기준으로 어떤 모듈과 통합 파트너를 검토할 수 있습니까?',
    },
  ],
  '001Pp00001Q9KMmIAN': [
    {
      goal: 'integrate',
      products: ['optics'],
      relatedProducts: ['food-analysis'],
      sourceField: 'participation',
      question: '측정하려는 식품과 필요한 파장대를 기준으로 귀사의 광학 부품을 시험할 수 있습니까?',
    },
  ],
  '001Pp00002HtmPNIAZ': [
    {
      goal: 'distribute',
      products: [],
      relatedProducts: ['food-analysis', 'kitchen', 'computing', 'optics', 'vehicle-sensor', 'physical-ai'],
      supportingRole: true,
      markets: ['유럽', 'Europe'],
      sourceField: 'business',
      question: '당사의 장비를 직접 유통합니까? 취급 품목과 계약 가능한 시장을 확인할 수 있습니까?',
    },
  ],
  '0014V00003F0chPQAR': [
    {
      goal: 'validate',
      products: ['vehicle-software'],
      sourceField: 'participation',
      question: '외부 차량 데이터를 검증 과정에 연결하려면 어떤 조건이 필요합니까?',
    },
  ],
  '0013A00001eXqrVQAS': [
    {
      goal: 'validate',
      products: ['vehicle-sensor', 'vehicle-software'],
      sourceField: 'product',
      question: '당사 센서 입력을 귀사의 가상 시험 환경에서 검증할 수 있습니까?',
    },
  ],
  '0014V00003NBBl9QAH': [
    {
      goal: 'integrate',
      products: ['audio'],
      sourceField: 'business',
      question: '당사 기기에 음성 재구성 기능을 적용하려면 어떤 개발·라이선스 조건이 필요합니까?',
    },
  ],
};
// Reviewed ledger keys supersede earlier classifications. Unknown keys never create a match.
export function approvedProducts(id: string, reviewed?: readonly string[]): readonly Topic[] {
  return reviewed?.filter((key): key is Topic => Object.hasOwn(vocabulary, key)) ?? topics[id] ?? [];
}

type RegistrationRow = Omit<CompanyRegistration, 'capabilities'> & {
  business: Evidence | null;
  reviewedCapabilities?: unknown;
};

// Product identifiers are stable across label changes. Do not infer use from a substring.
const useCodes: Record<string,string> = Object.fromEntries(
  Object.entries(profileVocabulary.items).map(([code, label]) => [label, code]),
);
Object.assign(useCodes, { 창고: 'P161', 병원: 'P107', 공장: 'P053' });

function parseCapabilities(id: string, value: unknown): Capability[] {
  const fail = (): never => {
    throw new Error('기업별 역할과 출처를 확인하십시오. ' + id);
  };
  if (!Array.isArray(value)) return fail();
  const validList = (v: unknown): v is string[] =>
    Array.isArray(v) && v.every((x) => typeof x === 'string' && x.length > 0 && x === x.trim());
  return value.map((row): Capability => {
    if (!row || typeof row !== 'object') return fail();
    const {
      goal,
      products,
      relatedProducts,
      markets,
      standards,
      uses,
      profileItems,
      occurrenceIds,
      supportingRole,
      evidence,
      question,
    } = row;
    if (
      !COMPANY_GOALS.includes(goal) ||
      goal === 'other' ||
      !validList(products) ||
      !products.length ||
      [relatedProducts, markets, standards, uses, profileItems, occurrenceIds].some(
        (v) => v !== undefined && !validList(v),
      ) ||
      [...products, ...(relatedProducts ?? [])].some((key) => !Object.hasOwn(vocabulary, key)) ||
      (goal === 'compare' && !profileItems?.length) ||
      uses?.some((value: string) => /^P[0-9]+$/i.test(value) && !Object.hasOwn(profileVocabulary.items, value)) ||
      profileItems?.some((key: string) => !Object.hasOwn(profileVocabulary.items, key)) ||
      (supportingRole !== undefined && typeof supportingRole !== 'boolean') ||
      typeof question !== 'string' ||
      !question.trim() ||
      !evidence ||
      occurrenceIds?.some((key: string) => !/^CES27-[a-f0-9]+$/.test(key)) ||
      ![evidence.text, evidence.section, evidence.source, evidence.checked].every(
        (x) => typeof x === 'string' && x.trim(),
      ) ||
      !isIsoDate(evidence.checked) ||
      !URL.canParse(evidence.source)
    )
      return fail();
    const url = new URL(evidence.source);
    if (url.protocol !== 'https:' || url.username || url.password) return fail();
    const { text, section, source, checked } = evidence;
    return {
      goal,
      products,
      relatedProducts,
      markets,
      standards,
      uses,
      profileItems,
      occurrenceIds: occurrenceIds ?? [],
      supportingRole,
      evidence: { text, section, source, checked },
      question,
    };
  });
}

// Omission preserves legacy records. An explicit array is authoritative, including [] on withdrawal.
export function registrationFor(row: RegistrationRow, reviewed?: readonly string[]): CompanyRegistration {
  const {
    id,
    name,
    directory,
    categories,
    checked,
    locations,
    product,
    participation,
    meeting,
    business,
    reviewedCapabilities,
  } = row;
  if (row.directoryOnly && (reviewed?.length || !Array.isArray(reviewedCapabilities) ||
      reviewedCapabilities.length || meeting || participation || business || !categories?.length))
    throw new Error('전시 분야만 확인한 기업에 별도 근거가 필요한 정보가 있습니다.');
  const legacy = reviewedCapabilities === undefined;
  const capabilities: Capability[] = legacy ? [] : parseCapabilities(id, reviewedCapabilities);
  const explicit = new Set(
    capabilities
      .filter((c) => c.goal === 'explore')
      .flatMap((c) => [...c.products, ...(c.relatedProducts ?? [])]),
  );
  const products = approvedProducts(id, reviewed ?? (legacy ? undefined : [])).filter(
    (k) => !explicit.has(k),
  );
  if (products.length)
    capabilities.push({
      goal: 'explore',
      products,
      relatedProducts: legacy ? relatedTopics[id] : undefined,
      evidence: product,
      question: '당사 제품에 적용할 수 있는 범위와 후속 검토 절차는 무엇입니까?',
    });
  if (legacy)
    for (const { sourceField, ...review } of roles[id] ?? []) {
      const evidence = row[sourceField];
      const scope = reviewed ? review.products.filter((key) => reviewed.includes(key)) : review.products;
      if (evidence && (scope.length || (!reviewed && review.relatedProducts?.length)))
        capabilities.push({ ...review, products: scope, evidence });
    }
  return {
    id,
    name,
    directory,
    categories,
    checked,
    locations,
    product,
    participation,
    meeting,
    business,
    capabilities,
    ...(row.directoryOnly ? { directoryOnly: true } : {}),
  };
}

export const CES_COMPANY_CATALOG: CompanyCatalog = {
  edition: 'ces-2027',
  version: checkedVersion,
  vocabulary,
  useCodes,
  registrations: companies.map((c) => registrationFor(c, reviewedProducts[c.id])),
};
const goals: Record<Brief['counterpart'], CompanyGoal> = {
  'product-provider': 'explore',
  'integration-partner': 'integrate',
  'validation-partner': 'validate',
  distributor: 'distribute',
  buyer: 'buy',
  other: 'other',
};
// Prefer a complete product phrase to a broader substring, e.g. 배터리 데이터 and 배터리.
const normalized = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[\s·-]+/g, '');
const exactProduct = new Map(
  Object.entries(vocabulary).flatMap(([key, aliases]) => aliases.map(alias => [normalized(alias), key] as const)),
);

export function cesCompanyRequest(b: Brief) {
  return {
    edition: CES_COMPANY_CATALOG.edition,
    product: b.productCategory === 'other' ? exactProduct.get(normalized(b.productName)) ?? 'other' : b.productCategory,
    description: b.productName,
    goal: goals[b.counterpart],
    requiredMarket: ['distributor', 'buyer'].includes(b.counterpart) ? b.salesMarket : undefined,
    excluded: [
      ...b.excludedBooths,
      ...Object.entries(scheduledBoothIds)
        .filter(([, booth]) => b.excludedBooths.includes(booth))
        .map(([id]) => CES_COMPANY_CATALOG.edition + '/' + id),
    ],
  };
}

// 일정 계산기가 이미 지원하는 CES 부스 ID. 나머지 등록에는 시각·입장을 추정하지 않습니다.
export const scheduledBoothIds: Readonly<Record<string, string>> = {
  '0014V00003F0chPQAR': 'booth-sonatus',
  '0013A00001eXqrVQAS': 'booth-dspace',
};
