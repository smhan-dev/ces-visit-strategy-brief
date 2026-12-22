/* 도메인 타입. 데이터(src/data)와 엔진(src/engine), UI(src/ui)가 함께 쓴다. */

export type DateId = (typeof import('../config.js').EVENT.supportedDates)[number];
export type ZoneId = string;
export type TopicId = 'sdv' | 'simulation' | 'physical-ai' | 'ai-engineering' | 'mobility-business'
  | keyof typeof import('../data/labels.js').PROGRAM_TOPIC_LABELS;
export type RoleId = 'unspecified' | 'bizdev' | 'tech' | 'exec';
export type OutcomeId = 'unspecified' | 'partner' | 'tech-review' | 'market';
export type IndustryId = 'oem-parts' | 'vehicle-software' | 'sensor-semi' | 'robotics' | 'other';
export type ActivityType = 'booth' | 'session' | 'invite';
export type HeldPass = 'none' | 'standard' | 'premium';
export type Delegation = 'none' | 'reviewing' | 'secured';
export type Priority = 'must' | 'nice';
export type TargetKind = 'booth' | 'session' | 'meeting';
/** 고객 제품·기술 분류(부스 발견의 제품 관련성 판단에 쓴다) */
export type ProductCategoryId = 'vehicle-sensor' | 'vehicle-software' | 'physical-ai' | 'food-analysis' | 'other';
/** 만나고 싶은 상대 유형 */
export type CounterpartId = 'buyer' | 'distributor' | 'validation-partner' | 'integration-partner' | 'product-provider' | 'other';
/** 현장에서 얻고 싶은 다음 단계 */
export type NextStepId = 'demo' | 'sample-supply' | 'joint-validation' | 'other';

export interface SourceRef {
  label: string;
  url: string;
}

export interface Company {
  id: string;
  name: string;
  /** 공개 출처에 근거한 한 줄 소개 */
  intro: string;
  /** 미팅 관련 공개 사실(확정 여부) */
  meetingFact: string;
  sources: SourceRef[];
}

export interface Track {
  id: string;
  name: string;
}

/** 공개된 시간 정보. 부스는 고정 시각이 없으므로 flexible. */
export type Timing =
  | { kind: 'fixed'; date: DateId; start: string; end: string }
  | { kind: 'flexible'; dates: DateId[]; hours?: {date: string; start: string; end: string}[] };

export interface Venue {
  zone: ZoneId | null;
  building: string;
  floor?: string;
  room?: string;
  booth?: string;
  stage?: string;
  disclosed: boolean;
}

export type Access =
  | { kind: 'standard' }
  | { kind: 'separate-ticket'; amount: number }
  /** confirmed: 고객이 해당 자격·초청을 확보했다고 입력함(남은 조건은 reason에 적는다) */
  | { kind: 'conditional'; reason: string; confirmed?: boolean }
  | { kind: 'track'; trackId: string; productUnverified?: boolean }
  | { kind: 'invite-only'; listedUnderStandardFilter: boolean };

/** 공개 사실 필드 */
export interface ActivityFacts {
  title: string;
  program?: {
    id: string;
    kind: string;
    publishedVenue: string | null;
    registrations: {id: string; name: string}[];
    locationHold: string | null;
    track: string | null;
    admission: string;
    externalFee?: number | null;
    includedAfterApproval?: boolean;
    conditions: string[];
  };
  /** 공개 정보에 근거한 한국어 설명 */
  descriptionKo: string;
  companyIds: string[];
  /** 관련 기업 참여 방식(예: Sonatus CMO 발표 참여) */
  companyNote?: string;
  timing: Timing;
  venue: Venue;
  access: Access;
  seating?: 'first-come';
  sources: SourceRef[];
  verifiedAt: string;
}

/** 기획자가 제안한 필드. 공개 사실과 섞지 않는다. */
export interface ActivityPlanner {
  /** 요청한 목적에 등록 또는 회차 근거로 연결된 우선순위. 1이 가장 높습니다. */
  objectiveRank?: number;
  topics: TopicId[];
  roles: RoleId[];
  outcomes: OutcomeId[];
  question: { default: string; byNextStep?: Partial<Record<NextStepId, string>> } & Partial<Record<RoleId, string>>;
  /** 전시사 부스: 고객 제품 분류별 ‘왜 맞는지’ 문장(운영자 해석) */
  fitByProduct?: Partial<Record<ProductCategoryId, string>>;
}

export interface Activity {
  id: string;
  type: ActivityType;
  facts: ActivityFacts;
  planner: ActivityPlanner;
}

export interface Dataset {
  movement?: import('./movement.js').ResolveMovement;
  label: string;
  verifiedAt: string;
  companies: Company[];
  tracks: Track[];
  activities: Activity[];
}

export interface PriceTier {
  from: string | null;
  until: string;
  standard: number;
  premium: number;
}

export interface Pricing {
  currency: 'USD';
  tiers: PriceTier[];
  delegation: { standardFree: boolean; premiumDiscountRate: number };
  sources: SourceRef[];
}

export interface Target {
  kind: TargetKind;
  /** booth/session이면 활동 ID, meeting이면 기업 ID */
  refId: string;
  priority: Priority;
}

export interface UnlistedTarget {
  name: string;
  kind: TargetKind;
  priority: Priority;
}

export interface VisitObjective {
  productCategory: ProductCategoryId;
  productName: string;
  counterpart: CounterpartId;
  salesMarket: string;
  nextStep: NextStepId;
  note: string;
}

export interface Brief {
  additionalObjectives?: VisitObjective[];
  useExhibitHours?: boolean;
  companyContext?: string;
  primaryNote?: string;
  companyName: string;
  /** 우리 제품·기술 분류. 부스 후보의 제품 관련성 판단에 쓴다. */
  productCategory: ProductCategoryId;
  /** 제품명·한 줄 설명(선택). 그 외 제품 선택 시 행사별 제품 용어와 대조한다. */
  productName: string;
  salesMarket?: string;
  counterpart: CounterpartId;
  nextStep: NextStepId;
  /** 관심 기업명(선택). 이름이 일치해도 상대 유형 근거를 대신하지 않는다. */
  interestCompanies: string[];
  /** 부스 발견에서 제외한 부스 활동 ID */
  excludedBooths: string[];
  companyVisits?: string[];
  excludedSessions?: string[];
  industry: IndustryId | '';
  industryOther: string;
  interests: TopicId[];
  interestOther: string;
  role: RoleId;
  outcome: OutcomeId;
  targets: Target[];
  unlisted: UnlistedTarget[];
  date: DateId;
  availStart: string;
  availEnd: string;
  /** Local minutes unavailable on this brief's day, ordered by start. */
  blockedTimes?: readonly { start: number; end: number }[];
  registrationDate: string;
  /** null = 예산 미정 */
  budgetUsd: number | null;
  budgetPolicy?: import('./admission.js').BudgetPolicy;
  optionalCompanyVisits?: string[];
  ownedTracks?: string[];
  ownedTickets?: string[];
  confirmedAccess?: string[];
  deniedAccess?: string[];
  heldPass: HeldPass;
  delegation: Delegation;
  /** null = 입력하지 않음(미산정). 0과 다르다. */
  transportUsd: number | null;
  mealsUsd: number | null;
}

/* ---------- 엔진 결과 ---------- */

export type ExclusionCode =
  | 'denied'
  | 'excluded'
  | 'conditional-access'
  | 'other-day'
  | 'invite-only'
  | 'undisclosed-venue'
  | 'outside-hours'
  | 'blocked-time'
  | 'booth-no-slot';

export interface Exclusion {
  activityId: string;
  codes: ExclusionCode[];
  reasons: string[];
  isTarget: boolean;
  priority: Priority | null;
}

export interface UnknownItem {
  positiveFee?: boolean;
  label: string;
  reason: string;
}

export interface Money {
  known: number;
  unknown: UnknownItem[];
}

export type BudgetStatus = 'no-budget' | 'within' | 'over' | 'undetermined';

export interface BudgetCheck {
  status: BudgetStatus;
  budget: number | null;
  /** over일 때 확인된 금액 기준 초과액, within일 때 남는 금액 */
  diff: number | null;
  text: string;
}

export type PassOptionId =
  | 'held-external'
  | 'standard'
  | 'standard-tracks'
  | 'premium'
  | 'held-standard'
  | 'held-standard-tracks'
  | 'held-standard-upgrade'
  | 'held-premium'
  | 'public-standard' | 'public-standard-tracks' | 'public-premium';

export interface PassOption {
  id: PassOptionId;
  label: string;
  /** 짧은 표기(예: Standard, 트랙 추가, Premium) */
  shortLabel: string;
  /** 등록 예정일 기준 패스 정가. 보유 패스는 다시 청구하지 않으므로 null */
  listPrice: Money | null;
  /** 지금부터의 추가 입장비 지출 */
  spend: Money;
  tickets?: { label: string; amount: number }[];
  /** 조건부 적용 문구(대표단 초청 확보 가정 등) */
  conditional: string | null;
  notes: string[];
  budget: BudgetCheck;
  /** 판매 기간 밖 등 구매할 수 없는 경우 사유 */
  unavailable: string | null;
}

export type PassMode = 'standard-only' | 'standard-or-premium' | 'premium-only' | 'held-covers';

export interface PassAnalysis {
  pendingTrackIds?: string[];
  alreadyPurchased?: string[];
  mode: PassMode;
  trackIds: string[];
  trackNames: string[];
  options: PassOption[];
  /** 트랙 추가금 합계가 이 금액 이상이면 Premium 입장비가 같거나 낮다 */
  breakEvenAddonUsd: number | null;
  /** 결론 문장용 패스 표현 */
  phrase: string;
  /** 짧은 표기 */
  shortLabel: string;
  tier: PriceTierInfo | null;
}

export interface PriceTierInfo {
  label: string;
  standard: number;
  premium: number;
}

export type CostRowStatus = 'known' | 'conditional' | 'unknown' | 'unestimated' | 'excluded';

export interface CostRow {
  kind: 'entry' | 'addon' | 'transport' | 'meals' | 'excluded';
  label: string;
  amount: number | null;
  status: CostRowStatus;
  note: string;
}

export interface CostBreakdown {
  passOptionId: PassOptionId;
  passLabel: string;
  rows: CostRow[];
  knownSubtotal: number;
  /** 미확인·미산정 항목 수(항공·숙박 등 미포함 항목 제외) */
  openItems: number;
  subtotalLabel: string;
}

export type StopTimeKind = 'official' | 'proposed';
export type Transition = 'start' | 'same-zone' | 'cross-zone';

export interface Stop {
  movement?: import('./movement.js').Movement;
  /** 1부터 시작하는 동선 번호. 시간표·지도·메모가 같은 번호를 쓴다. */
  number: number;
  activityId: string;
  start: number;
  end: number;
  timeKind: StopTimeKind;
  transition: Transition;
  /** 직전 정차지와의 계획용 여유(분) */
  bufferBeforeMin: number;
  isMust: boolean;
  isNice: boolean;
  reasons: string[];
  question: string;
  meetingNote: string | null;
}

export interface LunchSlot {
  start: number;
  end: number;
}

export type Perspective = 'purpose' | 'moves' | 'cost' | 'must-alt';

export interface SkippedItem {
  activityId: string;
  label: string;
  isMust: boolean;
  isNice: boolean;
  reason: string;
}

export interface ExtraItem {
  activityId: string;
  label: string;
  relation: string;
  status: 'addable' | 'conflict' | 'needs-track';
  note: string;
}

export interface RouteOption {
  id: string;
  perspectives: Perspective[];
  title: string;
  isPartial: boolean;
  mustMet: string[];
  mustMissed: string[];
  mustTotal: number;
  stops: Stop[];
  lunch: LunchSlot | null;
  lunchWarning: string | null;
  moves: number;
  sameZoneMoves: number;
  pass: PassAnalysis;
  costs: CostBreakdown[];
  skipped: SkippedItem[];
  extras: ExtraItem[];
  judgment: string;
  routeText: string[];
  /** 이 안에서 아직 확인되지 않은 항목(미확인 추가금, 선착순 좌석, 미팅 미확정 등) */
  unverified: string[];
}

export interface Conflict {
  text: string;
  relax: string;
}

export interface NeedsCheckItem {
  label: string;
  text: string;
}

export interface MeetingRequest {
  companyId: string;
  companyName: string;
  priority: Priority;
  text: string;
  inRouteStopNumber: number | null;
}

export type RecommendationStatus = 'ok' | 'conflict' | 'empty';

export type ReasonKind = 'access' | 'seat' | 'price' | 'breakeven' | 'meeting' | 'budget' | 'status';

export interface ReasonPoint {
  kind: ReasonKind;
  text: string;
}

export interface Recommendation {
  searchLimited?: boolean;
  /** 목록 밖에서 직접 입력한 필수 활동 수. 일정에 넣지 않고 확인 대기로 둔다. */
  pendingMustCount?: number;
  /** scope: 필수를 더 담지 못한 원인이면 'must', 필수 없이 선택 활동을 하나도 넣지 못하면 'selected' */
  budgetIssue?: {kind:'over-limit'|'unconfirmed'; scope:'must'|'selected'; text:string};
  status: RecommendationStatus;
  headline: string;
  reason: string;
  /** reason을 종류별로 나눈 것(화면에서 핵심 근거만 골라 보이는 데 쓴다) */
  reasonPoints: ReasonPoint[];
  options: RouteOption[];
  conflicts: Conflict[];
  exclusions: Exclusion[];
  needsCheck: NeedsCheckItem[];
  meetings: MeetingRequest[];
  assumptions: string[];
}
