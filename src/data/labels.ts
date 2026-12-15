import type { CounterpartId, IndustryId, NextStepId, OutcomeId, ProductCategoryId, RoleId, TopicId, ZoneId } from '../engine/types.js';

// The original topic names are the keys published for individual CES sessions.
export const PROGRAM_TOPIC_LABELS = {
  Audio: '오디오',
  'Accessibility': '접근성',
  'AgTech': '농업 기술',
  'Artificial Intelligence': '인공지능',
  'Beauty Tech': '뷰티 기술',
  'Biotech': '바이오 기술',
  'Computing': '컴퓨팅',
  'Content & Entertainment': '콘텐츠·엔터테인먼트',
  'Creators': '크리에이터',
  'Cybersecurity': '사이버 보안',
  'Energy Future': '미래 에너지',
  'Enterprise': '기업용 기술',
  'Fashion Tech': '패션 기술',
  'Fintech': '금융 기술',
  'Food Tech': '식품 기술',
  'Future of Work': '미래의 일과 업무 환경',
  'Gaming & Esports': '게임·e스포츠',
  'Health': '헬스케어',
  'Home Entertainment & Office Hardware': '홈 엔터테인먼트·사무용 하드웨어',
  'Innovation for All': '모두를 위한 혁신',
  'Investment & Venture Capital': '투자·벤처캐피털',
  'IoT/Sensors': '사물인터넷·센서',
  'Lifestyle': '라이프스타일',
  'Longevity': '장수 기술',
  'Marketing & Advertising': '마케팅·광고',
  'Next G & Wireless': '차세대 통신·무선',
  'Policy': '정책',
  'Quantum': '양자 기술',
  'Research': '연구',
  'Resiliency': '회복탄력성',
  'Retail/E-Commerce': '소매·전자상거래',
  'Robotics': '로보틱스',
  'Smart Home & Appliances': '스마트홈·가전',
  'Sourcing & Manufacturing': '소싱·제조',
  'Space Tech': '우주 기술',
  'Sports': '스포츠',
  'Standards': '표준',
  'Startups': '스타트업',
  'Streaming': '스트리밍',
  'Sustainability': '지속가능성',
  'Vehicle Tech & Advanced Mobility': '차량 기술·첨단 모빌리티',
  'Video & Display': '영상·디스플레이',
  'Wearables': '웨어러블',
  "Women's Health Tech": '여성 건강 기술',
  'XR & Spatial Computing': '확장현실·공간 컴퓨팅',
} as const;

export const TOPIC_LABELS: Record<TopicId, string> = {
  sdv: '차량 소프트웨어·데이터(SDV)',
  simulation: '시뮬레이션·검증(HIL/SIL)',
  'physical-ai': '피지컬 AI·AI 검증',
  'ai-engineering': 'AI 엔지니어링·인프라',
  'mobility-business': '모빌리티 사업모델',
  ...PROGRAM_TOPIC_LABELS,
};

export const ROLE_LABELS: Record<RoleId, string> = {
  unspecified: '미지정',
  bizdev: '사업개발',
  tech: '기술',
  exec: '경영',
};

export const OUTCOME_LABELS: Record<OutcomeId, string> = {
  unspecified: '미지정',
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
  '2027-01-04': '2027년 1월 4일(월)',
  '2027-01-05': '2027년 1월 5일(화)',
  '2027-01-08': '2027년 1월 8일(금)',
  '2027-01-09': '2027년 1월 9일(토)',
  '2027-01-06': '2027년 1월 6일(수)',
  '2027-01-07': '2027년 1월 7일(목)',
};

export const DATE_SHORT: Record<string, string> = {
  '2027-01-04': '1/4(월)',
  '2027-01-05': '1/5(화)',
  '2027-01-08': '1/8(금)',
  '2027-01-09': '1/9(토)',
  '2027-01-06': '1/6(수)',
  '2027-01-07': '1/7(목)',
};

export const PRODUCT_LABELS: Record<ProductCategoryId, string> = {
  'vehicle-sensor': '차량용 센서',
  'vehicle-software': '차량 소프트웨어·데이터',
  'physical-ai': '피지컬 AI·로보틱스',
  'food-analysis': '식품 분석·검사 기기',
  other: '그 외 제품·기술',
};

export const COUNTERPART_LABELS: Record<CounterpartId, string> = {
  'integration-partner': '기술 통합 파트너',
  'product-provider': '제품·기술 관련 기업',
  buyer: '바이어',
  distributor: '해외 유통사',
  'validation-partner': '기술 검증 파트너',
  other: '기타 (직접 입력)',
};

/** 상대 유형 근거가 무엇을 뜻하는지(근거 부족 문구에도 쓴다) */
export const COUNTERPART_EVIDENCE: Record<CounterpartId, string> = {
  'integration-partner': '기술 통합 지원',
  'product-provider': '제품·기술 제공',
  buyer: '구매·조달 역할',
  distributor: '유통·판매 대행 역할',
  'validation-partner': '검증 환경·도구 보유',
  other: '기타 (직접 입력)',
};

export const NEXT_STEP_LABELS: Record<NextStepId, string> = {
  demo: '데모 확인',
  'sample-supply': '샘플 공급 협의',
  'joint-validation': '공동 검증 논의',
  other: '기타 (직접 입력)',
};
