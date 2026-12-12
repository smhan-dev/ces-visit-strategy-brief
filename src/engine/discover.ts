import { COUNTERPART_EVIDENCE, COUNTERPART_LABELS, NEXT_STEP_LABELS, PRODUCT_LABELS } from '../data/labels.js';
import type { Brief, CounterpartId } from './types.js';
import { fitSentence, locationText, type VerifiedExhibitor, type VerifiedSource } from './exhibitors.js';
import { normName as norm } from './names.js';

export interface BoothCandidate {
  exhibitorId: string;
  activityId: string;
  name: string;
  /** 공식 사실 */
  products: { text: string; sources: VerifiedSource[] }[];
  locationText: string;
  locationConfirmed: boolean;
  locationSources: VerifiedSource[];
  roleEvidence: { text: string; basis: 'official-statement' | 'exhibit'; sources: VerifiedSource[] }[];
  /** 운영자 해석 */
  whyFit: string;
  /** whyFit 중 운영자 해석 문장만(공식 사실 부분 제외) */
  fitNote: string;
  question: string;
  nextStepMatch: boolean;
  nextStepNote: string;
  namedByCustomer: boolean;
  pickable: boolean;
  pickBlockReason: string | null;
}

export interface InterestCheck {
  input: string;
  matchedName: string | null;
  isCandidate: boolean;
  text: string;
}

export interface DiscoveryResult {
  status: 'ok' | 'insufficient';
  candidates: BoothCandidate[];
  /** 후보가 없을 때 검토한 자료에서 확인하지 못한 근거(한 줄) */
  shortfall: string | null;
  interestChecks: InterestCheck[];
  criteria: string;
  sampleSize: number;
}

function productOk(ex: VerifiedExhibitor, brief: Pick<Brief, 'productCategory'>): boolean {
  return brief.productCategory !== 'other' && ex.operator.productLinks.some((l) => l.product === brief.productCategory);
}

function roleEvidence(ex: VerifiedExhibitor, role: CounterpartId) {
  return ex.roles.filter((r) => r.role === role);
}

/**
 * 부스 발견. 판단 순서
 * 1) 전시 제품·기술이 고객 제품과 관련 있는가(운영자 연결 + 공식 전시 사실)
 * 2) 요청한 상대 유형을 뒷받침하는 공식 사실이 있는가
 * 두 조건을 모두 통과한 후보만 고객이 원하는 다음 단계로 정렬한다.
 * 기업명 일치·업종은 통과 조건이 아니다. 공용 전시사 목록은 읽기만 한다.
 */
export function discoverBooths(brief: Brief, exhibitors: readonly VerifiedExhibitor[]): DiscoveryResult {
  const named = new Set(brief.interestCompanies.map(norm));
  const isNamed = (ex: VerifiedExhibitor) => named.has(norm(ex.name)) || named.has(norm(ex.id));
  const product = PRODUCT_LABELS[brief.productCategory];
  const counterpart = COUNTERPART_LABELS[brief.counterpart];
  const step = NEXT_STEP_LABELS[brief.nextStep];

  const objectives = [brief, ...(brief.additionalObjectives ?? [])];
  const candidates: (BoothCandidate & { rank: number; order: number })[] = [];
  for (const ex of exhibitors) {
    // A product and the trading role must match the same objective. Use its follow-up question too.
    const order = objectives.findIndex(o => productOk(ex, o) && roleEvidence(ex, o.counterpart).length > 0);
    if (order < 0) continue;
    const objective = objectives[order]!;
    const desiredStep = NEXT_STEP_LABELS[objective.nextStep];
    const evidence = roleEvidence(ex, objective.counterpart);
    const idx = ex.operator.nextSteps.indexOf(objective.nextStep);
    const nextStepMatch = idx >= 0;
    candidates.push({
      exhibitorId: ex.id,
      activityId: ex.activityId,
      name: ex.name,
      products: ex.products.map((p) => ({ text: p.text, sources: [...p.sources] })),
      locationText: locationText(ex),
      locationConfirmed: ex.location.confirmed,
      locationSources: ex.location.confirmed ? [...ex.location.sources] : [],
      roleEvidence: evidence.map((r) => ({ text: r.text, basis: r.basis, sources: [...r.sources] })),
      whyFit: fitSentence(ex, objective.productCategory)!,
      fitNote: ex.operator.productLinks.find((l) => l.product === objective.productCategory)?.text ?? '',
      question: ex.operator.questions[objective.nextStep] ?? ex.operator.questions.default,
      nextStepMatch,
      nextStepNote: nextStepMatch
        ? `BLT 제안으로 ‘${desiredStep}’ 논의에 적합한 후보입니다.`
        : `‘${desiredStep}’ 논의에 대한 관련성이 낮아 후순위로 추천합니다.`,
      namedByCustomer: isNamed(ex),
      pickable: ex.location.confirmed,
      pickBlockReason: ex.location.confirmed ? null : `${ex.location.reason} 확정 동선에 넣지 않습니다.`,
      order,
      rank: nextStepMatch ? idx : 99,
    });
  }
  candidates.sort((a, b) => a.order - b.order || a.rank - b.rank || a.name.localeCompare(b.name));

  let shortfall: string | null = null;
  if (candidates.length === 0) {
    const n = exhibitors.length;
    if (brief.productCategory === 'other') {
      shortfall = `현재 등록된 전시사 ${n}곳의 자료에서 선택한 제품·기술과 연결되는 전시 내용을 확인하지 못했습니다.`;
    } else if (!exhibitors.some((ex) => productOk(ex, brief))) {
      shortfall = `검토한 자료(전시사 ${n}곳)에서 ‘${product}’와 연결되는 전시 제품·기술 근거를 확인하지 못했습니다.`;
    } else {
      shortfall = `검토한 전시사 ${n}곳의 공개 자료에서 ${counterpart} 역할(${COUNTERPART_EVIDENCE[brief.counterpart]})과 ‘${product}’ 관련성을 함께 확인하지 못했습니다.`;
    }
  }

  const interestChecks: InterestCheck[] = brief.interestCompanies.map((input) => {
    const ex = exhibitors.find((x) => norm(x.name) === norm(input) || norm(x.id) === norm(input));
    if (!ex) {
      return {
        input,
        matchedName: null,
        isCandidate: false,
        text: '검토한 자료에 없음. CES에 참가하지 않는다는 뜻이 아니며, CES 공식 전시사 목록에서 확인이 필요합니다.',
      };
    }
    if (candidates.some((c) => c.exhibitorId === ex.id)) {
      return { input, matchedName: ex.name, isCandidate: true, text: '관심 기업으로 입력했습니다. 이름 일치가 아니라 공식 근거로 후보가 됐습니다.' };
    }
    const why = !productOk(ex, brief)
      ? `우리 제품(${product})과 연결되는 전시 근거가 없어`
      : `${counterpart}의 근거(${COUNTERPART_EVIDENCE[brief.counterpart]})가 공식 자료에서 확인되지 않아`;
    return {
      input,
      matchedName: ex.name,
      isCandidate: false,
      text: `검토한 전시사지만 ${why} 후보에 넣지 않았습니다. 공개 자료에서 해당 역할을 추가로 확인해야 합니다.`,
    };
  });

  return {
    status: candidates.length > 0 ? 'ok' : 'insufficient',
    candidates: candidates.map((c) => {
      const out: BoothCandidate & { rank?: number; order?: number } = { ...c };
      delete out.rank;
      delete out.order;
      return out;
    }),
    shortfall,
    interestChecks,
    criteria: `${product} · ${counterpart} · ${step}`,
    sampleSize: exhibitors.length,
  };
}
