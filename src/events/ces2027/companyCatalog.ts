import type { Capability, CompanyCatalog, CompanyGoal, Evidence } from '../../engine/companyMatch.js';
import type { Brief } from '../../engine/types.js';
import { checkedVersion, companies } from './companyFacts.js';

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
  'vehicle-sensor': ['차량용 센서', '차량 센서', 'automotive sensor'],
  'vehicle-software': ['차량 데이터', '차량 소프트웨어', 'SDV'],
  'physical-ai': ['로보틱스', '로봇', 'physical AI'],
  optics: ['분광 센서', '영상 센서', '광학 모듈', 'spectral imaging'],
  audio: ['오디오', '음성', '코덱', 'audio'],
  health: ['헬스케어', '의료기기', '병원'],
  power: ['전력', '배터리', '충전'],
  accessibility: ['접근성', '보행 보조', '수어', '휠체어'],
  connectivity: ['무선 통신', '웨어러블', '스마트홈'],
  monitoring: ['시설 감시', '설비 감시'],
  intelligence: ['소비자 분석', '운영 분석', '데이터 분석'],
  computing: ['반도체', '엣지 AI', '양자'],
  content: ['음악', '콘텐츠'],
  kitchen: ['발효기', '식재료', '급식', '식품 배송'],
  logistics: ['공급망', '수입 통관', '조달 지원'],
  risk: ['컴플라이언스', '위험 평가'],
} satisfies Record<string, readonly string[]>;
type Topic = keyof typeof vocabulary;

// 전시 등록 ID별 제품 분류. 같은 분야에 있다는 이유로 미팅·협력 의향을 부여하지 않습니다.
const topics: Record<string, readonly Topic[]> = {
  '0014V00003F0chPQAR': ['vehicle-software'],
  '0013A00001eXqrVQAS': ['vehicle-sensor', 'vehicle-software'],
  '0013000001N9idyAAB': ['power'],
  '0013000001KaMCFAA3': ['computing'],
  '0014V00003OuDeHQAV': ['connectivity'],
  '001Pp00001Q9KMmIAN': ['optics'],
  '0013000001KaLvDAAV': ['computing', 'power'],
  '0013A00001YWKaPQAX': ['physical-ai'],
  '0013000000JA0suAAD': ['audio'],
  '0013000001KaMcEAAV': ['connectivity'],
  '0013A00001W62OhQAJ': ['power'],
  '0013000001KaMTiAAN': ['optics'],
  '001Pp00001TRnBZIA1': ['computing'],
  '0013A00001eZMptQAG': ['health'],
  '001Pp000004s9GvIAI': ['health'],
  '001Pp00000XAjk5IAD': ['intelligence'],
  '0013000001KYVUxAAP': ['health'],
  '0013A00001a14TiQAI': ['health'],
  '0014V00003sqC7EQAU': ['connectivity'],
  '001Pp00002VSxrxIAD': ['power'],
  '001Pp00001ZobREIAZ': ['content'],
  '001Pp00002VUouAIAT': ['optics'],
  '001Pp00002Wi6uJIAR': ['physical-ai'],
  '001Pp00001UHW8AIAX': ['health', 'accessibility'],
  '001Pp00000o2Te4IAE': ['computing', 'audio'],
  '001Pp00002Z4kofIAB': ['health', 'audio'],
  '0014V00002JHsRJQA1': ['monitoring'],
  '0014V00003NBBl1QAH': ['power'],
  '001Pp00002UWP94IAH': ['power', 'monitoring'],
  '001Pp00002UPYPFIA5': ['risk'],
  '001Pp00002NRk3yIAD': ['kitchen'],
  '0014V00001gaXFvQAM': ['food-analysis', 'optics'],
  '001Pp00002WtCTLIA3': ['monitoring'],
  '001Pp00002GX9rxIAD': ['kitchen'],
  '0013A00001egVjNQAU': ['kitchen', 'health'],
  '001Pp00001audzAIAQ': ['kitchen', 'physical-ai'],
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
  '0014V000046PtFSQA0': ['connectivity'],
  '001Pp00002SIj0kIAD': ['accessibility'],
  '001Pp00002UPW9fIAH': ['intelligence'],
};
interface RoleReview {
  goal: CompanyGoal;
  products: Topic[];
  relatedProducts?: Topic[];
  supportingRole?: boolean;
  sourceField: 'product' | 'business' | 'participation';
  question: string;
}
const roles: Record<string, RoleReview[]> = {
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
export const CES_COMPANY_CATALOG: CompanyCatalog = {
  edition: 'ces-2027',
  version: checkedVersion,
  vocabulary,
  registrations: companies.map((c) => {
    const capabilities: Capability[] = [
      {
        goal: 'explore',
        products: topics[c.id] ?? [],
        evidence: c.product,
        question: '당사 제품에 적용할 수 있는 범위와 후속 검토 절차는 무엇입니까?',
      },
    ];
    for (const { sourceField, ...review } of roles[c.id] ?? []) {
      const evidence: Evidence | null = c[sourceField];
      if (evidence) capabilities.push({ ...review, evidence });
    }
    return { ...c, capabilities };
  }),
};
const goals: Record<Brief['counterpart'], CompanyGoal> = {
  'product-provider': 'explore',
  'integration-partner': 'integrate',
  'validation-partner': 'validate',
  distributor: 'distribute',
  buyer: 'buy',
  other: 'other',
};
export function cesCompanyRequest(b: Brief) {
  return {
    edition: CES_COMPANY_CATALOG.edition,
    product: b.productCategory,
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
