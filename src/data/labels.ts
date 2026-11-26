import type { CounterpartId, IndustryId, NextStepId, OutcomeId, ProductCategoryId, RoleId, TopicId, ZoneId } from '../engine/types.js';

export const TOPIC_LABELS: Record<TopicId, string> = {
  sdv: '차량 소프트웨어·데이터(SDV)',
  simulation: '시뮬레이션·검증(HIL/SIL)',
  'physical-ai': '피지컬 AI·AI 검증',
  'ai-engineering': 'AI 엔지니어링·인프라',
  'mobility-business': '모빌리티 사업모델',
};

export const ROLE_LABELS: Record<RoleId, string> = {
  bizdev: '사업개발',
  tech: '기술',
  exec: '경영',
};

export const OUTCOME_LABELS: Record<OutcomeId, string> = {
  partner: '파트너 발굴',
  'tech-review': '기술 검토',
  market: '시장 조사',
};

export const INDUSTRY_LABELS: Record<IndustryId, string> = {
  'oem-parts': '완성차·부품',
  'vehicle-software': '차량 소프트웨어',
  'sensor-semi': '센서·반도체',
  robotics: '로보틱스',
  other: '기타',
};

export const ZONE_LABELS: Record<ZoneId, string> = {
  'lvcc-west': 'LVCC West Hall',
  'lvcc-north': 'LVCC North Hall',
  fontainebleau: 'Fontainebleau Las Vegas',
};

export const ZONE_SHORT: Record<ZoneId, string> = {
  'lvcc-west': 'West Hall',
  'lvcc-north': 'North Hall',
  fontainebleau: 'Fontainebleau',
};

export const DATE_LABELS: Record<string, string> = {
  '2027-01-06': '2027년 1월 6일(수)',
  '2027-01-07': '2027년 1월 7일(목)',
};

export const DATE_SHORT: Record<string, string> = {
  '2027-01-06': '1/6(수)',
  '2027-01-07': '1/7(목)',
};

export const PRODUCT_LABELS: Record<ProductCategoryId, string> = {
  'vehicle-sensor': '차량용 센서',
  'vehicle-software': '차량 소프트웨어·데이터',
  'physical-ai': '피지컬 AI·로보틱스',
  other: '그 외 제품·기술',
};

export const COUNTERPART_LABELS: Record<CounterpartId, string> = {
  buyer: '바이어',
  distributor: '해외 유통사',
  'validation-partner': '기술 검증 파트너',
};

/** 상대 유형 근거가 무엇을 뜻하는지(근거 부족 문구에도 쓴다) */
export const COUNTERPART_EVIDENCE: Record<CounterpartId, string> = {
  buyer: '구매·조달 역할',
  distributor: '유통·판매 대행 역할',
  'validation-partner': '검증 환경·도구 보유',
};

export const NEXT_STEP_LABELS: Record<NextStepId, string> = {
  demo: '데모 확인',
  'sample-supply': '샘플 공급 협의',
  'joint-validation': '공동 검증 논의',
};
