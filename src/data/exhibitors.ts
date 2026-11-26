import type { ExhibitorRecord } from '../engine/exhibitors.js';

/*
 * CES 2027 전시사(부스) 표본. 세션 목록(src/data/sample.ts)과 별도로 관리한다.
 * 한 건을 추가하면 부스 발견·루트 계산에 함께 반영된다. 필수 항목과 규칙은 README ‘전시사 추가’ 참고.
 *
 * 사실(facts)에는 공식 자료에서 확인한 내용만 넣는다. 부스 번호·사업 관계·확인일을 추정해 넣지 않는다.
 * 세션 발표 참여는 부스 참가 근거가 아니며, 전시·기술 시연은 유통·구매 역할의 근거가 아니다.
 */
export const EXHIBITOR_RECORDS: ExhibitorRecord[] = [
  {
    facts: {
      id: 'sonatus',
      companyId: 'sonatus',
      name: 'Sonatus',
      eventYear: 2027,
      products: [{ text: '차량 데이터·AI 검증', sourceIds: ['sonatus-ces2027'] }],
      location: { status: 'confirmed', zone: 'lvcc-west', hall: 'LVCC West Hall', booth: '#5925', sourceIds: ['sonatus-ces2027'] },
      roleEvidence: [
        {
          role: 'validation-partner',
          basis: 'exhibit',
          text: '차량 데이터 기반 AI 검증을 전시합니다(검증 도구 보유 근거). 협업 의향이나 미팅 가능 여부는 확인되지 않았습니다.',
          sourceIds: ['sonatus-ces2027'],
        },
      ],
      sources: [
        {
          id: 'sonatus-ces2027',
          label: 'Sonatus at CES 2027',
          url: 'https://www.sonatus.com/sonatus-at-ces-2027/',
          verifiedAt: '2026-11-26',
          supports: ['participation', 'product', 'location', 'role'],
          note: '원 브리프 기준: LVCC West #5925, 차량 데이터·AI 검증, Standard 공개 부스, 미팅은 별도 요청.',
        },
      ],
    },
    operator: {
      productLinks: [
        {
          product: 'vehicle-software',
          text: '차량 데이터를 활용하는 AI 검증 도구를 전시합니다. 현장에서는 외부 소프트웨어와 데이터를 연동하는 방법을 확인할 수 있습니다.',
        },
      ],
      nextSteps: ['demo', 'joint-validation'],
      questions: {
        default: '한국 협력사가 차량 데이터·AI 검증 분야 협업을 논의하려면 어떤 공식 문의 경로를 이용하면 됩니까?',
        demo: '부스 데모의 차량 데이터·AI 검증 흐름에서 외부 데이터는 어떤 형식으로 들어갑니까?',
        'joint-validation': '당사 차량 데이터를 귀사의 AI 검증 흐름에서 시험하려면 어떤 형식과 조건이 필요합니까?',
        'sample-supply': '검증 흐름에서 시험할 외부 데이터 샘플은 어떤 형식과 절차로 전달해야 합니까?',
      },
      topics: ['sdv', 'physical-ai'],
      roles: ['bizdev', 'tech'],
      outcomes: ['partner', 'tech-review'],
    },
  },
  {
    facts: {
      id: 'dspace',
      companyId: 'dspace',
      name: 'dSPACE',
      eventYear: 2027,
      products: [{ text: '차량 시뮬레이션·HIL/SIL 검증', sourceIds: ['dspace-ces-exhibitor', 'dspace-ces2027'] }],
      location: { status: 'confirmed', zone: 'lvcc-west', hall: 'LVCC West Hall', booth: '#4401', sourceIds: ['dspace-ces-exhibitor', 'dspace-ces2027'] },
      roleEvidence: [
        {
          role: 'validation-partner',
          basis: 'exhibit',
          text: '차량 시뮬레이션·HIL/SIL 검증 도구를 전시합니다(검증 환경 보유 근거). 공동 검증 의향이나 미팅은 확인되지 않았습니다.',
          sourceIds: ['dspace-ces-exhibitor', 'dspace-ces2027'],
        },
      ],
      sources: [
        {
          id: 'dspace-ces-exhibitor',
          label: 'CES 전시사 페이지: dSPACE',
          url: 'https://exhibitors.ces.tech/8_0/exhibitor/exhibitor-details.cfm?exhid=0013A00001eXqrVQAS',
          verifiedAt: '2026-11-26',
          supports: ['participation', 'product', 'location', 'role'],
          note: '원 브리프가 두 출처를 함께 근거로 제시했습니다. 사실별로 어느 페이지에 적혀 있는지는 출처를 열어 다시 확인해야 합니다.',
        },
        {
          id: 'dspace-ces2027',
          label: 'dSPACE CES 2027 안내',
          url: 'https://www.dspace.com/en/inc/home/company/events/othertradeshows/ces-2027.cfm',
          verifiedAt: '2026-11-26',
          supports: ['participation', 'product', 'location', 'role'],
          note: '원 브리프가 두 출처를 함께 근거로 제시했습니다. 사실별로 어느 페이지에 적혀 있는지는 출처를 열어 다시 확인해야 합니다.',
        },
      ],
    },
    operator: {
      productLinks: [
        {
          product: 'vehicle-sensor',
          text: '차량 시뮬레이션 검증 도구를 전시합니다. 현장에서는 센서 데이터의 입력 형식과 시험 조건을 확인할 수 있습니다.',
        },
        {
          product: 'vehicle-software',
          text: '차량 소프트웨어를 SIL/HIL 환경에서 검증하는 방법을 현장에서 확인할 수 있습니다.',
        },
      ],
      nextSteps: ['joint-validation', 'demo'],
      questions: {
        default: '당사 센서 데이터를 검증 환경에 넣으려면 어떤 형식이 필요합니까?',
        'joint-validation': '당사 센서 데이터를 귀사의 검증 환경에서 시험하려면 어떤 형식과 조건이 필요합니까?',
        demo: '부스 데모에서 외부 센서 입력은 어떤 방식으로 연결해 보여줍니까?',
        'sample-supply': '검증 환경에서 시험할 샘플 센서를 제공하려면 어떤 사양과 절차가 필요합니까?',
      },
      topics: ['simulation', 'sdv'],
      roles: ['tech', 'bizdev'],
      outcomes: ['tech-review', 'partner'],
    },
  },
];
