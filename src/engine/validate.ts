import { PRODUCT_LABELS, COUNTERPART_LABELS } from '../data/labels.js';
import { DATA_VERIFIED_AT, registrationToday, EVENT } from '../config.js';
import type {
  Brief, VisitObjective,
  CounterpartId,
  DateId,
  Delegation,
  HeldPass,
  IndustryId,
  NextStepId,
  OutcomeId,
  ProductCategoryId,
  RoleId,
  Target,
  TopicId,
  UnlistedTarget,
} from './types.js';
import { isIsoDate, isValidHHMM, toMin } from './time.js';
import { parseInterestCompanies } from './names.js';

export { isIsoDate };

/** 폼 입력 상태. 숫자 칸은 잘못된 값도 단계 이동 중에 유지하려고 문자열로 둔다. */
export interface BriefDraft {
  additionalObjectives?: VisitObjective[];
  companyContext?: string;
  primaryNote?: string;
  companyName: string;
  productCategory: ProductCategoryId | '';
  productName: string;
  salesMarket: string;
  counterpart: CounterpartId | '';
  nextStep: NextStepId | '';
  interestCompaniesText: string;
  excludedBooths: string[];
  companyVisits: string[];
  excludedSessions: string[];
  industry: IndustryId | '';
  industryOther: string;
  interests: TopicId[];
  interestOtherOn: boolean;
  interestOther: string;
  role: RoleId | '';
  outcome: OutcomeId | '';
  targets: Target[];
  unlisted: UnlistedTarget[];
  /** New trip form. Missing on existing single-day drafts. */
  visitDays?: {date: DateId | ''; availStart: string; availEnd: string}[];
  date: DateId | '';
  availStart: string;
  availEnd: string;
  registrationDate: string;
  budgetText: string;
  budgetPolicy: 'target' | 'limit';
  optionalCompanyVisits: string[];
  ownedTracks: string[];
  ownedTickets: string[];
  confirmedAccess: string[];
  deniedAccess: string[];
  budgetUndecided: boolean;
  heldPass: HeldPass;
  delegation: Delegation;
  transportText: string;
  mealsText: string;
}

export type FieldId =
  | 'companyName'
  | 'productCategory'
  | 'salesMarket'
  | 'productName'
  | 'counterpart'
  | 'nextStep'
  | 'interestCompanies'
  | 'interests'
  | 'interestOther'
  | 'industryOther'
  | 'role'
  | 'outcome'
  | 'unlisted'
  | 'date'
  | 'availStart'
  | 'availEnd'
  | 'registrationDate'
  | 'budget'
  | 'transport'
  | 'meals';

export interface FieldError {
  field: FieldId;
  step: 1 | 2 | 3;
  message: string;
}

const PRODUCT_IDS: ProductCategoryId[] = Object.keys(PRODUCT_LABELS) as ProductCategoryId[];
const COUNTERPART_IDS: CounterpartId[] = Object.keys(COUNTERPART_LABELS) as CounterpartId[];
const NEXT_STEP_IDS: NextStepId[] = ['demo', 'sample-supply', 'joint-validation', 'other'];

/** 빈 칸은 null, 숫자가 아니거나 음수면 오류 문자열 */
export function parseUsd(text: string): { value: number | null; error: string | null } {
  const raw = text.trim();
  if (raw === '') return { value: null, error: null };
  // 쉼표는 올바른 천 단위 구분(1,000 · 12,500.50)일 때만 지운다. ‘$’·‘,’만 있거나 100,00처럼 어긋나면 오류로 돌려준다.
  const body = raw.replace(/^\$\s*/, '');
  if (!/^-?(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(body)) return { value: null, error: '숫자(USD)로 입력하십시오. 예: 300' };
  const t = body.replace(/,/g, '');
  const v = Number(t);
  if (v < 0) return { value: null, error: '0 이상 금액을 입력하십시오.' };
  if (v > 1_000_000) return { value: null, error: '1인 기준 금액은 1,000,000달러 이하로 입력하십시오.' };
  return { value: v, error: null };
}

export function emptyDraft(): BriefDraft {
  return {
    companyName: '',
    productCategory: '',
    productName: '',
    salesMarket: '',
    counterpart: '',
    nextStep: '',
    interestCompaniesText: '',
    excludedBooths: [],
    companyVisits: [], excludedSessions: [],
    industry: '',
    industryOther: '',
    interests: [],
    interestOtherOn: false,
    interestOther: '',
    role: '',
    outcome: '',
    targets: [],
    unlisted: [],
    date: '',
    availStart: '10:00',
    availEnd: '17:00',
    registrationDate: registrationToday(),
    budgetText: '', budgetPolicy: 'target', optionalCompanyVisits: [], ownedTracks: [], ownedTickets: [], confirmedAccess: [], deniedAccess: [],
    budgetUndecided: false,
    heldPass: 'none',
    delegation: 'none',
    transportText: '',
    mealsText: '',
  };
}

/**
 * 질문 순서: 1 방문 목적 → 2 일정·예산 → 3 발표·미팅(필요할 때만).
 * 날짜가 발표 후보를 제한하므로 일정을 발표보다 먼저 묻는다.
 */
export const FIELD_STEP: Record<FieldId, 1 | 2 | 3> = {
  productCategory: 1,
  counterpart: 1,
  nextStep: 1,
  role: 1,
  outcome: 1,
  interests: 1,
  interestOther: 1,
  companyName: 1,
  productName: 1,
  salesMarket: 1,
  industryOther: 1,
  interestCompanies: 1,
  date: 2,
  availStart: 2,
  availEnd: 2,
  registrationDate: 2,
  budget: 2,
  transport: 2,
  meals: 2,
  unlisted: 3,
};

/**
 * 이미 보여 준 오류만 다시 판정한다(입력 중에 새 오류를 늘어놓지 않는다).
 * 올바른 값이 된 항목은 빠지고, 여전히 틀린 항목은 최신 문구로 바뀐다.
 */
export function reconcileErrors(shown: FieldError[], current: FieldError[]): FieldError[] {
  const out: FieldError[] = [];
  for (const e of shown) {
    const now = current.find((c) => c.field === e.field);
    if (now && !out.some((x) => x.field === now.field)) out.push(now);
  }
  return out;
}

export function validateStep(draft: BriefDraft, step: 1 | 2 | 3): FieldError[] {
  return validateAll(draft).errors.filter((e) => e.step === step);
}

export function validateAll(draft: BriefDraft): { brief: Brief | null; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const push = (field: FieldId, step: 1 | 2 | 3, message: string) => errors.push({ field, step, message });

  if (draft.companyName.length > 60) push('companyName', 1, '회사명·별칭은 60자 이내로 입력하십시오.');
  if (!PRODUCT_IDS.includes(draft.productCategory as ProductCategoryId)) push('productCategory', 1, '우리 제품 또는 기술 분류를 하나 선택하십시오.');
  const additional = draft.additionalObjectives ?? [];
  for (const [i, goal] of additional.entries()) {
    if (!PRODUCT_IDS.includes(goal.productCategory) || !COUNTERPART_IDS.includes(goal.counterpart) ||
        !NEXT_STEP_IDS.includes(goal.nextStep) || goal.productName.length > 80 || goal.salesMarket.length > 160 ||
        goal.note.length > 400 || ((goal.counterpart === 'other' || goal.nextStep === 'other') && !goal.note.trim())) {
      push('counterpart', 1, `${i + 2}순위의 제품·상대·방문 목표와 기타 목적 설명을 확인하십시오.`);
    }
  }
  if ((draft.counterpart === 'other' || draft.nextStep === 'other') && !(draft.primaryNote?.trim() || draft.companyContext?.trim()))
    push('counterpart', 1, '직접 입력한 목적을 회사 특성·기타 목적에 적어 주십시오.');
  const salesMarket = (draft.salesMarket ?? '').trim();
  if (salesMarket.length > 160) push('salesMarket', 1, '판매 대상 시장은 160자 이내로 입력하십시오.');
  if (draft.productName.length > 80) push('productName', 1, '제품명·설명은 80자 이내로 입력하십시오.');
  if (!COUNTERPART_IDS.includes(draft.counterpart as CounterpartId)) push('counterpart', 1, '만나고 싶은 상대 유형을 하나 선택하십시오.');
  if (!NEXT_STEP_IDS.includes(draft.nextStep as NextStepId)) push('nextStep', 1, '현장에서 얻고 싶은 다음 단계를 하나 선택하십시오.');
  if (draft.interestCompaniesText.length > 300) push('interestCompanies', 1, '관심 기업명은 300자 이내로 입력하십시오.');
  else if (draft.interestCompaniesText.split(/[,\n]/).some((x) => x.trim().length > 60))
    push('interestCompanies', 1, '기업명 하나는 60자 이내로, 여러 개는 쉼표로 구분하십시오.');
  if (draft.interestOtherOn && draft.interestOther.trim() === '') push('interestOther', 1, '‘그 외 관심 분야’를 적거나 선택을 해제하십시오.');
  if (draft.industry === 'other' && draft.industryOther.trim() === '') push('industryOther', 1, '‘기타’ 업종을 입력하십시오.');
  if (!draft.role) push('role', 1, '방문자 역할을 하나 선택하십시오.');
  if (!draft.outcome) push('outcome', 1, '최우선 성과를 하나 선택하십시오.');

  for (const u of draft.unlisted) {
    if (u.name.trim() === '' || u.name.length > 60) {
      push('unlisted', 3, '목록 밖 회사 이름은 1~60자로 입력하십시오.');
      break;
    }
  }

  if (!draft.date || !(EVENT.supportedDates as readonly string[]).includes(draft.date)) {
    push('date', 2, '방문일을 1월 4일부터 9일 사이에서 선택하십시오.');
  }
  const startOk = isValidHHMM(draft.availStart);
  const endOk = isValidHHMM(draft.availEnd);
  if (!startOk) push('availStart', 2, '시작 시각을 HH:MM 형식으로 입력하십시오.');
  if (!endOk) push('availEnd', 2, '종료 시각을 HH:MM 형식으로 입력하십시오.');
  if (startOk && endOk && toMin(draft.availEnd) <= toMin(draft.availStart)) {
    push('availEnd', 2, '종료 시각이 시작 시각보다 늦어야 합니다.');
  }

  if (!isIsoDate(draft.registrationDate)) {
    push('registrationDate', 2, '등록 예정일을 YYYY-MM-DD 형식으로 입력하십시오.');
  } else if (draft.heldPass === 'none') {
    if (draft.registrationDate < DATA_VERIFIED_AT) {
      push('registrationDate', 2, `기준일(${DATA_VERIFIED_AT})보다 이른 날짜는 등록 예정일로 쓸 수 없습니다.`);
    } else if (draft.date && draft.registrationDate > draft.date) {
      push('registrationDate', 2, '등록 예정일은 방문일 당일까지 선택할 수 있습니다.');
    }
  }

  let budgetUsd: number | null = null;
  if (!draft.budgetUndecided) {
    if (draft.budgetText.trim() === '') push('budget', 2, '1인 입장 예산을 입력하거나 ‘미정’을 선택하십시오.');
    else {
      const p = parseUsd(draft.budgetText);
      if (p.error) push('budget', 2, p.error);
      else budgetUsd = p.value;
    }
  }
  const tr = parseUsd(draft.transportText);
  if (tr.error) push('transport', 2, tr.error);
  const ml = parseUsd(draft.mealsText);
  if (ml.error) push('meals', 2, ml.error);

  if (errors.length > 0) return { brief: null, errors };

  const brief: Brief = {
    companyName: draft.companyName.trim(),
    productCategory: draft.productCategory as ProductCategoryId,
    productName: draft.productName.trim(),
    ...(additional.length ? {additionalObjectives: additional.map(g => ({...g}))} : {}),
    ...(draft.primaryNote?.trim() ? {primaryNote:draft.primaryNote.trim()} : {}),
    ...(draft.companyContext?.trim() ? {companyContext:draft.companyContext.trim()} : {}),
    ...(salesMarket ? { salesMarket } : {}),
    counterpart: draft.counterpart as CounterpartId,
    nextStep: draft.nextStep as NextStepId,
    interestCompanies: parseInterestCompanies(draft.interestCompaniesText),
    ...(draft.companyVisits?.length ? {companyVisits: [...new Set(draft.companyVisits)]} : {}),
    ...(draft.excludedSessions?.length ? {excludedSessions: [...new Set(draft.excludedSessions)]} : {}),
    excludedBooths: [...new Set(draft.excludedBooths.filter((x) => typeof x === 'string'))],
    industry: draft.industry,
    industryOther: draft.industry === 'other' ? draft.industryOther.trim() : '',
    interests: [...draft.interests],
    interestOther: draft.interestOtherOn ? draft.interestOther.trim() : '',
    role: draft.role as RoleId,
    outcome: draft.outcome as OutcomeId,
    targets: draft.targets.map((t) => ({ ...t })),
    unlisted: draft.unlisted.map((u) => ({ ...u, name: u.name.trim() })),
    date: draft.date as DateId,
    availStart: draft.availStart,
    availEnd: draft.availEnd,
    registrationDate: draft.registrationDate,
    budgetUsd: draft.budgetUndecided ? null : budgetUsd,
    ...(budgetUsd !== null && draft.budgetPolicy === 'limit' ? {budgetPolicy:'limit' as const} : {}),
    ...(draft.optionalCompanyVisits?.length ? {optionalCompanyVisits: [...new Set(draft.optionalCompanyVisits.filter((id) => draft.companyVisits.includes(id)))]} : {}),
    ...(draft.heldPass === 'standard' && draft.ownedTracks?.length ? {ownedTracks: [...new Set(draft.ownedTracks)]} : {}),
    ...(draft.confirmedAccess?.length ? {confirmedAccess:[...new Set(draft.confirmedAccess.filter((id) => !draft.deniedAccess?.includes(id)))]} : {}),
    ...(draft.deniedAccess?.length ? {deniedAccess:[...new Set(draft.deniedAccess)]} : {}),
    ...(draft.ownedTickets?.length ? {ownedTickets: [...new Set(draft.ownedTickets)]} : {}),
    heldPass: draft.heldPass,
    delegation: draft.delegation,
    transportUsd: tr.value,
    mealsUsd: ml.value,
  };
  return { brief, errors: [] };
}

export function briefToDraft(b: Brief): BriefDraft {
  return {
    companyName: b.companyName,
    productCategory: b.productCategory,
    productName: b.productName,
    ...(b.additionalObjectives?.length ? {additionalObjectives:b.additionalObjectives.map(g=>({...g}))} : {}),
    ...(b.primaryNote ? {primaryNote:b.primaryNote} : {}),
    ...(b.companyContext ? {companyContext:b.companyContext} : {}),
    salesMarket: b.salesMarket ?? '',
    counterpart: b.counterpart,
    nextStep: b.nextStep,
    interestCompaniesText: b.interestCompanies.join(', '),
    excludedBooths: [...b.excludedBooths],
    companyVisits: [...(b.companyVisits ?? [])], excludedSessions: [...(b.excludedSessions ?? [])],
    industry: b.industry,
    industryOther: b.industryOther,
    interests: [...b.interests],
    interestOtherOn: b.interestOther !== '',
    interestOther: b.interestOther,
    role: b.role,
    outcome: b.outcome,
    targets: b.targets.map((t) => ({ ...t })),
    unlisted: b.unlisted.map((u) => ({ ...u })),
    date: b.date,
    availStart: b.availStart,
    availEnd: b.availEnd,
    registrationDate: b.registrationDate,
    budgetPolicy: b.budgetPolicy ?? 'target',
    confirmedAccess:[...(b.confirmedAccess ?? [])], deniedAccess:[...(b.deniedAccess ?? [])],
    optionalCompanyVisits: [...(b.optionalCompanyVisits ?? [])], ownedTracks: [...(b.ownedTracks ?? [])], ownedTickets: [...(b.ownedTickets ?? [])],
    budgetText: b.budgetUsd === null ? '' : String(b.budgetUsd),
    budgetUndecided: b.budgetUsd === null,
    heldPass: b.heldPass,
    delegation: b.delegation,
    transportText: b.transportUsd === null ? '' : String(b.transportUsd),
    mealsText: b.mealsUsd === null ? '' : String(b.mealsUsd),
  };
}
