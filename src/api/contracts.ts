// 고객 화면과 운영자 화면이 공유하는 HTTP 계약입니다. 프로필은 신청 양식과 같은 자료형입니다.
export interface BusinessProfile {
  description?: string;
  id: string;
  sector: string;
  roles: string[];
  item: string;
  otherItems: string[];
  production: string;
  related: string[];
}
export interface Profile {
  englishName?: string;
  position?: string;
  phone?: string;
  technology?: string;
  regions?: string;
  customerGroups?: string[];
  company: string;
  person: string;
  email: string;
  job: string;
  stage: string;
  businesses: BusinessProfile[];
  website: string;
  overseas: string;
  memo: string;
}

export const profileChoices = {
  customerGroups: ['기업','소비자','공공기관','기타'],
  jobs: ['대표·경영', '사업개발', '영업', '마케팅', '연구개발·기술', '전략·기획', '구매·조달', '투자', '기타'],
  stages: ['연구개발', '시제품 완성', '고객 실증', '출시·매출 발생', '사업 확장', '해당 없음'],
  overseas: ['국내 중심', '해외 진출 준비', '해외 실증·협의', '해외 매출', '해외 거점 운영 중'],
};
// An earlier answer does not tell us which of the two jobs the person performs.
const legacyJob = '사업개발·영업';
export const acceptedJobs = [...profileChoices.jobs, legacyJob];
export function jobOptions(selected: readonly string[] = []) {
  return selected.includes(legacyJob) ? acceptedJobs : profileChoices.jobs;
}

export const apiRoot = '/api/v1';
export type Portal = 'customer' | 'operator';
export const statusNames = {
  pending: '검토 중',
  revise: '보완 요청',
  hold: '이용 보류',
  approved: '승인',
  rejected: '거절',
  withdrawn: '신청 철회',
} as const;
export type Status = keyof typeof statusNames;
export type Decision = 'approved' | 'revise' | 'hold' | 'rejected';
export const fieldNames = {
  englishName: '영문 기업명',
  position: '소속 부서·직책',
  phone: '연락처',
  technology: '핵심 기술과 경쟁력',
  regions: '주요 사업 지역',
  customerGroups: '주요 고객군',
  company: '기업명',
  person: '신청자',
  job: '담당 업무',
  businesses: '사업 분야·역할·품목',
  stage: '사업화 단계',
  website: '홈페이지 또는 소개서 주소',
  overseas: '해외 진출 현황',
  memo: '추가 설명',
} as const;
export type Field = keyof typeof fieldNames;
export interface Review {
  expectedRevision: number;
  decision: Decision;
  fields: Field[];
  customerMessage: string;
}
export interface Submission {
  consent: boolean;
  editionId: 'ces-2027';
  profile: Profile;
  expectedRevision: number;
}
export interface EventRecord {
  revision: number;
  version: number;
  status: Status;
  createdAt: string;
  fields: Field[];
  customerMessage: string;
}
export interface Application extends EventRecord {
  id: string;
  companyId: string;
  editionId: 'ces-2027';
  profile: Profile;
  history: EventRecord[];
}
export interface Account {
  hasSavedPlans: boolean;
  consent: {version:string; retention:string; policy:string};
  id: string;
  email: string;
  application: Application | null;
}
export interface ApplicationRow {
  version: number;
  email: string;
  delivery: ReviewFile['history'][number]['delivery'];
  id: string;
  company: string;
  person: string;
  status: Status;
  createdAt: string;
  revision: number;
}
export interface ReviewFile extends Application {
  versions: { version: number; profile: Profile; submittedAt: string }[];
  history: (EventRecord & { actor: string; delivery: 'pending' | 'sent' | 'failed' | 'superseded' })[];
}
export interface ApiError {
  code: string;
  message: string;
  field?: string;
}

export const roleNames = {
  review: '신청 검토',
  data: '행사 자료 검토',
  assign: '상담 배정',
  consult: '상담 담당',
  invest: '투자 검토',
} as const;
export type StaffRole = keyof typeof roleNames;
export interface StaffSession {
  failedNotices?: number;
  id: string;
  email: string;
  roles: StaffRole[];
  /** 권한을 가진 직원이 한 명도 없는 고객 업무와 이미 기다리는 건수. 모두 배정되어 있으면 null. */
  uncovered?: { roles: StaffRole[]; waiting: number } | null;
}
export const caseStages = {
  new: '신규 접수',
  reviewing: '검토 중',
  waiting: '회신 대기',
  done: '상담 완료',
} as const;
export const dealStages = {
  lead: '관심 기업',
  reviewing: '내부 검토',
  materials: '자료 요청',
  meeting: '미팅 검토',
  screening: '투자 심사',
  hold: '보류',
  closed: '종료',
} as const;
export const interestLevels = { unset: '미평가', low: '낮음', medium: '보통', high: '높음' } as const;
type PlanObjectives = { objectives: { rank: number; activityIds: string[] }[] };

// Trip-level coverage describes the preview. Other passes can include different visits.
export function planPrimaryStatus(plan: PlanObjectives) {
  const primary = plan.objectives.filter((objective) => objective.rank === 1);
  const covered = primary.filter((objective) => objective.activityIds.length > 0);
  if (!covered.length) return 'unmet';
  return covered.length === primary.length ? 'covered' : 'partial';
}

export function reviewRequired(
  trip: { decision: { limit: boolean } },
  plan: PlanObjectives & { selectable: boolean; price: { state: string } },
) {
  return (
    planPrimaryStatus(plan) === 'unmet' ||
    !plan.selectable ||
    (trip.decision.limit && plan.price.state !== 'confirmed')
  );
}

export const courseLabels = {
  business: '사업 기회 탐색',
  industry: '산업·기술 탐색',
  overview: 'CES 종합 관람',
} as const;
export type PlanCourse = keyof typeof courseLabels;

interface StoredPlanPrice {
  knownLower: number | null;
  confirmedUpper: number | null;
  unknown: string[];
  conditional: boolean;
  state: string;
}

interface StoredPlanSource {
  label: string;
  url: string;
}

interface StoredPlanEvidence {
  market?: string;
  source: { text: string; section: string; source?: string; checked?: string };
}

interface StoredExternalTicket {
  activityId: string;
  date: string;
  start: string;
  end: string;
  title: string;
  additional: number;
  owned: boolean;
  approved: boolean;
  sources?: StoredPlanSource[];
  checked?: string;
}

export interface VisitContext {
  partySize: number;
  attendeeRoles: string[];
  firstVisit: 'yes' | 'no' | 'unknown';
  totalBudgetUsd?: number;
  lodging?: string;
  support?: string;
  note?: string;
}

export interface BlockedTime { date: string; start: string; end: string }

export interface PlanRecord {
  visitContext?: VisitContext;
  blockedTimes?: BlockedTime[];
  id: string;
  createdAt: string;
  applicationId: string;
  version: number;
  company: string;
  optionId: string;
  review: boolean;
  label: string;
  purpose: string;
  course?: PlanCourse;
  courseLabel?: string;
  release?: Record<string, string>;
  ledger: string;
  rules: string;
  registrationDate: string;
  price: StoredPlanPrice;
  externalTickets?: StoredExternalTicket[];
  externalConflicts?: { id: string; overlaps: string[] }[];
  withExternal?: StoredPlanPrice | null;
  stops: {
    activityId: string;
    courseReason?: string;
    occurrenceId?: string;
    evidence?: StoredPlanEvidence[];
    sources?: StoredPlanSource[];
    checked?: string;
    admission: string;
    timeKind: string;
    date: string;
    start: string;
    end: string;
    title: string;
    place: string;
    questions: string[];
    travelUnknown: boolean;
  }[];
  warnings: string[];
}
export interface CaseStatus {
  id: string;
  createdAt: string;
  stage: keyof typeof caseStages;
  request: string;
  investmentRequested: boolean;
  investmentWithdrawn: boolean;
}
export interface CustomerHistory {
  email: string;
  currentVersion: number | null;
  plans: (PlanRecord & { consultation: CaseStatus | null })[];
}
export interface StaffMember {
  id: string;
  email: string;
}
export interface FollowUp {
  revision: number;
  stage: string;
  ownerId: string | null;
  owner: string | null;
  date: string;
  action: string;
  note: string;
  actor: string;
  createdAt: string;
  interest: keyof typeof interestLevels;
}
export interface CaseFile {
  person?: string;
  email?: string;
  id: string;
  companyId: string;
  company: string;
  createdAt: string;
  stage: string;
  ownerId: string | null;
  owner: string | null;
  date: string;
  action: string;
  revision: number;
  interest: keyof typeof interestLevels;
}
export interface CaseDetail extends CaseFile {
  history: FollowUp[];
  consultation?: { email: string; person: string; request: string; plan: PlanRecord };
  investment?: {
    businesses: BusinessProfile[];
    stage: string;
    overseas: string;
    website: string;
    requestedAt: string;
  };
}
export interface CompanyHistory {
  id: string;
  name: string;
  applications: {
    id: string;
    edition: string;
    version: number;
    status: Status;
    createdAt: string;
    stage: string;
  }[];
  cases: CaseFile[];
}

export interface Material {
  key: string;
  target: { kind: 'price' | 'session' | 'company' | 'role' | 'booth' | 'track'; id: string; field: string };
  name: string;
  detail: string;
  category: string;
  before: string;
  source: string;
  section: string;
  checked: string;
}
export interface SampleResult {
  saleHold: boolean;
  recommended: string | null;
  preview: string | null;
  price: PlanRecord['price'] | null;
  activities: string[];
  companies: string[];
  reason: string | null;
}
export interface ImpactReport {
  comparison: { before: SampleResult; after: SampleResult };
  impact: { count: number; earlier: number };
}
export interface ChangeRequest extends ImpactReport {
  id: string;
  proposal: Omit<Material, 'key'> & {
    after: string;
    reason: string;
    previousEvidence: Pick<Material, 'checked' | 'section' | 'source'>;
    version: Record<string, string>;
  };
  author: string;
  own: boolean;
  reviewer: string | null;
  createdAt: string;
  reviewedAt: string | null;
  verifiedAt: string | null;
  reason: string | null;
  state: 'pending' | 'approved' | 'returned' | 'cancelled' | 'verified';
  stale: boolean;
  canVerify: boolean;
}
export interface EventReview {
  trackNames: string[];
  version: Record<string, string>;
  rows: Material[];
  changes: ChangeRequest[];
}
