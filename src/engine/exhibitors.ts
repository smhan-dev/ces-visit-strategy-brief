import { PRODUCT_LABELS } from '../data/labels.js';
import type {
  Activity,
  CounterpartId,
  DateId,
  NextStepId,
  OutcomeId,
  ProductCategoryId,
  RoleId,
  SourceRef,
  TopicId,
  ZoneId,
} from './types.js';
import { isIsoDate } from './time.js';

/*
 * 전시사(부스) 데이터. 세션 목록과 별도로 관리한다.
 * - facts: 공개 사실. 사실마다 근거 출처 ID를 단다(출처가 무엇을 뒷받침하는지 supports로 추적).
 * - operator: 운영자 해석(고객 제품 연결, 논의할 다음 단계, 현장 질문). 화면에서 사실과 구분해 표시한다.
 * 운영자가 넣은 값은 실행 시 validateExhibitorRecords로 다시 검사한다. 검사를 통과하지 못한 사실은 확정 사실로 쓰지 않는다.
 */

export type FactSupport = 'participation' | 'product' | 'location' | 'role';

export interface ExhibitorSourceRecord {
  id: string;
  label: string;
  /** 공식 출처 주소(HTTPS만) */
  url: string;
  /** 출처 확인일(YYYY-MM-DD) */
  verifiedAt: string;
  /** 이 출처가 뒷받침하는 사실 종류 */
  supports: FactSupport[];
  note?: string;
}

export type ExhibitorLocationRecord =
  | { status: 'confirmed'; zone: ZoneId; hall: string; booth: string; sourceIds: string[] }
  | { status: 'unconfirmed'; note: string };

export interface ExhibitorFactsRecord {
  id: string;
  /** 세션 데이터의 기업 ID와 연결할 때만 쓴다(세션 발표는 부스 근거가 아니다). */
  companyId?: string;
  name: string;
  eventYear: number;
  products: { text: string; sourceIds: string[] }[];
  location: ExhibitorLocationRecord;
  /**
   * 상대 유형 근거. basis
   * - official-statement: 공식 자료가 그 역할(유통·구매·검증 서비스)을 직접 밝힘
   * - exhibit: 전시 내용에서 확인한 사실(검증 도구 전시 등). 유통·구매 역할의 근거로는 쓰지 않는다.
   */
  roleEvidence: { role: CounterpartId; basis: 'official-statement' | 'exhibit'; text: string; sourceIds: string[] }[];
  sources: ExhibitorSourceRecord[];
}

export interface ExhibitorOperatorRecord {
  productLinks: { product: ProductCategoryId; text: string }[];
  /** 논의할 만한 다음 단계(앞일수록 우선) */
  nextSteps: NextStepId[];
  questions: { default: string } & Partial<Record<NextStepId, string>>;
  topics: TopicId[];
  roles: RoleId[];
  outcomes: OutcomeId[];
}

export interface ExhibitorRecord {
  facts: ExhibitorFactsRecord;
  operator: ExhibitorOperatorRecord;
}

/* ---------- 검증된 형태 ---------- */

export interface VerifiedSource {
  id: string;
  label: string;
  url: string;
  verifiedAt: string;
  supports: FactSupport[];
  note: string;
}

export type VerifiedLocation =
  | { confirmed: true; zone: ZoneId; hall: string; booth: string; sources: VerifiedSource[] }
  | { confirmed: false; reason: string };

export interface VerifiedExhibitor {
  id: string;
  activityId: string;
  companyId: string;
  name: string;
  eventYear: number;
  products: { text: string; sources: VerifiedSource[] }[];
  location: VerifiedLocation;
  roles: { role: CounterpartId; basis: 'official-statement' | 'exhibit'; text: string; sources: VerifiedSource[] }[];
  sources: VerifiedSource[];
  operator: ExhibitorOperatorRecord;
}

export interface ExhibitorIssue {
  id: string;
  rejected: boolean;
  problems: string[];
}

const ZONES: ZoneId[] = ['lvcc-west', 'lvcc-north', 'fontainebleau'];
const SUPPORTS: FactSupport[] = ['participation', 'product', 'location', 'role'];
const COUNTERPARTS: CounterpartId[] = ['buyer', 'distributor', 'validation-partner'];
const NEXT_STEPS: NextStepId[] = ['demo', 'sample-supply', 'joint-validation'];
const PRODUCTS: ProductCategoryId[] = ['vehicle-sensor', 'vehicle-software', 'physical-ai'];
const TOPICS: TopicId[] = ['sdv', 'simulation', 'physical-ai', 'ai-engineering', 'mobility-business'];
const ROLES: RoleId[] = ['bizdev', 'tech', 'exec'];
const OUTCOMES: OutcomeId[] = ['partner', 'tech-review', 'market'];

/** 확인된 HTTPS 주소만 돌려준다. 자격 증명·공백·잘못된 형식이면 null. */
export function safeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 500 || /\s/.test(raw)) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password || !u.hostname.includes('.')) return null;
  return u.href;
}

/** 세션 일정 페이지는 부스 참가·위치·전시 제품의 근거가 될 수 없다. */
export function isSessionPage(url: string): boolean {
  return /^https:\/\/(www\.)?ces\.tech\/schedule\//i.test(url);
}

const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() !== '' && v.length <= max ? v.trim() : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o as Record<string, unknown>)) deepFreeze(v);
  }
  return o;
}

/**
 * 운영자 데이터 검사. 필수 항목이 빠진 전시사는 제외하고, 근거가 깨진 사실은 버리거나 ‘미확인’으로 낮춘다.
 * 결과는 동결(freeze)해 고객 입력 처리 중에 바뀌지 않게 한다.
 */
export function validateExhibitorRecords(records: unknown, eventYear = 2027): { exhibitors: VerifiedExhibitor[]; issues: ExhibitorIssue[] } {
  const exhibitors: VerifiedExhibitor[] = [];
  const issues: ExhibitorIssue[] = [];
  const seen = new Set<string>();

  arr(records).forEach((raw, idx) => {
    const problems: string[] = [];
    const rec = obj(raw);
    const f = obj(rec?.facts);
    const op = obj(rec?.operator);
    const id = typeof f?.id === 'string' && /^[a-z0-9][a-z0-9-]{1,39}$/.test(f.id) ? f.id : null;
    const label = id ?? `#${idx + 1}`;
    const reject = (msg: string) => {
      problems.push(msg);
      issues.push({ id: label, rejected: true, problems });
    };
    if (!rec || !f || !op) return reject('facts·operator 항목이 없습니다.');
    if (!id) return reject('전시사 식별자(id)가 없거나 형식이 잘못됐습니다.');
    if (seen.has(id)) return reject('같은 식별자가 이미 있습니다.');
    const name = str(f.name, 80);
    if (!name) return reject('기업명(name)이 없습니다.');
    if (f.eventYear !== eventYear) return reject(`행사 연도(eventYear)가 ${eventYear}이 아닙니다.`);

    // 출처
    const sources: VerifiedSource[] = [];
    for (const s of arr(f.sources)) {
      const so = obj(s);
      const sid = str(so?.id, 60);
      const url = safeHttpsUrl(so?.url);
      const verifiedAt = typeof so?.verifiedAt === 'string' && isIsoDate(so.verifiedAt) ? so.verifiedAt : null;
      let supports = arr(so?.supports).filter((x): x is FactSupport => SUPPORTS.includes(x as FactSupport));
      if (!sid) {
        problems.push('id 없는 출처를 버렸습니다.');
        continue;
      }
      if (!url) {
        problems.push(`출처 ${sid}: HTTPS 공식 주소가 아니거나 형식이 잘못돼 버렸습니다.`);
        continue;
      }
      if (!verifiedAt) {
        problems.push(`출처 ${sid}: 확인일이 없거나 형식이 잘못돼 버렸습니다.`);
        continue;
      }
      if (isSessionPage(url) && supports.some((x) => x !== 'role')) {
        problems.push(`출처 ${sid}: 세션 일정 페이지는 부스 참가·위치·전시 제품 근거로 쓰지 않습니다.`);
        supports = supports.filter((x) => x === 'role');
      }
      if (supports.length === 0) {
        problems.push(`출처 ${sid}: 뒷받침하는 사실(supports)이 없어 버렸습니다.`);
        continue;
      }
      sources.push({ id: sid, label: str(so?.label, 120) ?? sid, url, verifiedAt, supports, note: str(so?.note, 300) ?? '' });
    }
    const pick = (ids: unknown, kind: FactSupport) =>
      arr(ids)
        .map((x) => sources.find((s) => s.id === x && s.supports.includes(kind)))
        .filter((x): x is VerifiedSource => !!x);

    if (!sources.some((s) => s.supports.includes('participation'))) return reject('행사 참가를 뒷받침하는 공식 출처가 없습니다.');

    const products: VerifiedExhibitor['products'] = [];
    for (const p of arr(f.products)) {
      const po = obj(p);
      const text = str(po?.text, 200);
      const ps = pick(po?.sourceIds, 'product');
      if (text && ps.length) products.push({ text, sources: ps });
      else problems.push('근거 출처가 없는 전시 제품·기술 항목을 버렸습니다.');
    }
    if (products.length === 0) return reject('공식 출처로 확인한 전시 제품·기술이 없습니다.');

    let location: VerifiedLocation = { confirmed: false, reason: '부스 위치가 공식 자료로 확인되지 않았습니다.' };
    const lo = obj(f.location);
    if (lo?.status === 'confirmed') {
      const zone = ZONES.includes(lo.zone as ZoneId) ? (lo.zone as ZoneId) : null;
      const hall = str(lo.hall, 60);
      const booth = typeof lo.booth === 'string' && /^#[0-9A-Z][0-9A-Z-]{1,9}$/.test(lo.booth) ? lo.booth : null;
      const ls = pick(lo.sourceIds, 'location');
      if (zone && hall && booth && ls.length) location = { confirmed: true, zone, hall, booth, sources: ls };
      else problems.push('부스 위치 항목(구역·홀·부스 번호·근거 출처)이 불완전해 ‘위치 미확인’으로 처리했습니다.');
    } else if (lo?.status === 'unconfirmed') {
      location = { confirmed: false, reason: str(lo.note, 200) ?? '부스 위치가 공식 자료로 확인되지 않았습니다.' };
    }

    const roles: VerifiedExhibitor['roles'] = [];
    for (const r of arr(f.roleEvidence)) {
      const ro = obj(r);
      const role = COUNTERPARTS.includes(ro?.role as CounterpartId) ? (ro!.role as CounterpartId) : null;
      const basis = ro?.basis === 'official-statement' || ro?.basis === 'exhibit' ? ro.basis : null;
      const text = str(ro?.text, 240);
      const rs = pick(ro?.sourceIds, 'role');
      if (!role || !basis || !text || rs.length === 0) {
        problems.push('역할·근거 종류·설명·근거 출처가 불완전한 상대 유형 근거를 버렸습니다.');
        continue;
      }
      if (role !== 'validation-partner' && basis !== 'official-statement') {
        problems.push(`${role}: 전시·기술 시연만으로는 유통·구매 역할을 인정하지 않아 버렸습니다.`);
        continue;
      }
      roles.push({ role, basis, text, sources: rs });
    }

    const qo = obj(op.questions);
    const qDefault = str(qo?.default, 240);
    if (!qDefault) return reject('현장 질문(operator.questions.default)이 없습니다.');
    const questions: ExhibitorOperatorRecord['questions'] = { default: qDefault };
    for (const n of NEXT_STEPS) {
      const q = str(qo?.[n], 240);
      if (q) questions[n] = q;
    }
    const productLinks = arr(op.productLinks)
      .map((x) => obj(x))
      .filter((x): x is Record<string, unknown> => !!x && PRODUCTS.includes(x.product as ProductCategoryId) && !!str(x.text, 240))
      .map((x) => ({ product: x.product as ProductCategoryId, text: str(x.text, 240)! }));
    const operator: ExhibitorOperatorRecord = {
      productLinks,
      nextSteps: arr(op.nextSteps).filter((x): x is NextStepId => NEXT_STEPS.includes(x as NextStepId)),
      questions,
      topics: arr(op.topics).filter((x): x is TopicId => TOPICS.includes(x as TopicId)),
      roles: arr(op.roles).filter((x): x is RoleId => ROLES.includes(x as RoleId)),
      outcomes: arr(op.outcomes).filter((x): x is OutcomeId => OUTCOMES.includes(x as OutcomeId)),
    };

    seen.add(id);
    const companyId = typeof f.companyId === 'string' && /^[a-z0-9-]{2,40}$/.test(f.companyId) ? f.companyId : id;
    exhibitors.push({ id, activityId: `booth-${id}`, companyId, name, eventYear, products, location, roles, sources, operator });
    if (problems.length) issues.push({ id, rejected: false, problems });
  });
  return deepFreeze({ exhibitors, issues });
}

export function productsText(ex: VerifiedExhibitor): string {
  return ex.products.map((p) => p.text).join(' · ');
}

/** ‘왜 우리 회사에 맞는지’: 고객 제품 + 공식 자료의 전시 사실 + 운영자 해석 */
export function fitSentence(ex: VerifiedExhibitor, product: ProductCategoryId): string | null {
  const link = ex.operator.productLinks.find((l) => l.product === product);
  if (!link) return null;
  return `우리 제품(${PRODUCT_LABELS[product]})은 공식 자료에서 확인한 전시 내용(${productsText(ex)})과 연결됩니다. ${link.text}`;
}

export function locationText(ex: VerifiedExhibitor): string {
  return ex.location.confirmed ? `${ex.location.hall} ${ex.location.booth}` : '부스 위치 미확인';
}

/** 검증된 전시사 → 루트 계산용 부스 활동. 위치 미확인이면 장소 비공개로 두어 확정 동선에 들어가지 않는다. */
export function boothActivity(ex: VerifiedExhibitor, dates: readonly DateId[]): Activity {
  const used = new Map<string, VerifiedSource>();
  for (const p of ex.products) p.sources.forEach((s) => used.set(s.id, s));
  if (ex.location.confirmed) ex.location.sources.forEach((s) => used.set(s.id, s));
  const srcs = [...used.values()];
  const sources: SourceRef[] = srcs.map((s) => ({ label: s.label, url: s.url }));
  const verifiedAt = srcs.map((s) => s.verifiedAt).sort().at(-1) ?? '';
  const fitByProduct: Partial<Record<ProductCategoryId, string>> = {};
  for (const l of ex.operator.productLinks) fitByProduct[l.product] = fitSentence(ex, l.product) ?? undefined;
  const byNextStep: Partial<Record<NextStepId, string>> = {};
  for (const n of NEXT_STEPS) if (ex.operator.questions[n]) byNextStep[n] = ex.operator.questions[n];
  const loc = ex.location;
  return {
    id: ex.activityId,
    type: 'booth',
    facts: {
      title: `${ex.name} 부스`,
      descriptionKo: `${productsText(ex)} 전시. 공개 부스 방문(Standard).`,
      companyIds: [ex.companyId],
      timing: { kind: 'flexible', dates: [...dates] },
      venue: loc.confirmed
        ? { zone: loc.zone, building: loc.hall, booth: loc.booth, disclosed: true }
        : { zone: null, building: '부스 위치 미확인', disclosed: false },
      access: { kind: 'standard' },
      sources,
      verifiedAt,
    },
    planner: {
      topics: [...ex.operator.topics],
      roles: [...ex.operator.roles],
      outcomes: [...ex.operator.outcomes],
      question: { default: ex.operator.questions.default, byNextStep },
      fitByProduct,
    },
  };
}
