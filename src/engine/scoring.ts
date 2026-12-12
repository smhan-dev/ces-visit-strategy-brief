import { OUTCOME_LABELS, ROLE_LABELS, TOPIC_LABELS } from '../data/labels.js';
import type { Activity, Brief, Dataset, Priority, Target } from './types.js';
import { typeNoun } from './format.js';

export interface Relevance {
  /** 규칙 기반 정렬 키. 화면에 점수로 노출하지 않는다. */
  score: number;
  reasons: string[];
  /** 지정하지 않아도 자동 후보가 될 근거(주제 겹침 또는 희망 기업 관련)가 있는가 */
  autoCandidate: boolean;
  target: Target | null;
}

/** 같은 종류·ID를 여러 번 지정하면 하나로 합친다. 하나라도 필수면 필수(입력 순서와 무관). */
export function mergeTargets(targets: readonly Target[]): Target[] {
  const out: Target[] = [];
  for (const t of targets) {
    const i = out.findIndex((x) => x.kind === t.kind && x.refId === t.refId);
    if (i < 0) out.push({ ...t });
    else if (t.priority === 'must') out[i] = { ...out[i]!, priority: 'must' };
  }
  return out;
}

export function findActivityTarget(brief: Brief, activityId: string): Target | null {
  return brief.targets.find((t) => (t.kind === 'booth' || t.kind === 'session') && t.refId === activityId) ?? null;
}

/** 희망 목록(부스·발표·미팅)에 등장한 기업 ID */
export function targetedCompanyIds(brief: Brief, ds: Dataset): Map<string, Priority> {
  const map = new Map<string, Priority>();
  const put = (id: string, p: Priority) => {
    if (map.get(id) !== 'must') map.set(id, p);
  };
  for (const t of brief.targets) {
    if (t.kind === 'meeting') put(t.refId, t.priority);
    else {
      const a = ds.activities.find((x) => x.id === t.refId);
      a?.facts.companyIds.forEach((c) => put(c, t.priority));
    }
  }
  return map;
}

/**
 * 고객 역할·목적·주제와 활동의 맞춤 정도. 근거 문장을 함께 돌려준다.
 * 가중치: 관심 지정 6, 희망 기업 관련 3, 주제 겹침 2(주제당), 역할 1, 목적 1.
 */
export function relevance(a: Activity, brief: Brief, ds: Dataset): Relevance {
  const target = findActivityTarget(brief, a.id);
  const reasons: string[] = [];
  let score = 0;
  const noun = typeNoun(a);

  if (target?.priority === 'must') reasons.push(a.type === 'booth' ? '부스 선택 단계에서 지정한 기업입니다.' : `필수로 지정한 ${noun}입니다.`);
  const objective = objectiveFor(a,brief);
  const fit = a.planner.fitByProduct?.[objective.productCategory];
  if (a.planner.objectiveRank) reasons.push(`${a.planner.objectiveRank}순위 출장 목적과 연결된 활동입니다.`);
  if (a.type === 'booth' && target && fit) reasons.push(fit);
  if (target?.priority === 'nice') {
    score += 6;
    reasons.push(`‘선택’으로 지정한 ${noun}입니다.`);
  }

  const companies = targetedCompanyIds(brief, ds);
  const related = a.facts.companyIds.filter((c) => companies.has(c));
  const relatedOther = related.length > 0 && !target;
  if (related.length > 0) score += 3;
  if (relatedOther) {
    const names = related.map((id) => ds.companies.find((c) => c.id === id)?.name ?? id);
    reasons.push(`희망 목록에 있는 기업(${names.join('·')})과 관련된 활동입니다.`);
  }

  const overlap = a.planner.topics.filter((t) => brief.interests.includes(t));
  score += overlap.length * 2;
  if (overlap.length > 0) reasons.push(`관심 기술(${overlap.map((t) => TOPIC_LABELS[t]).join(', ')})과 주제가 겹칩니다.`);

  const roleFit = a.planner.roles.includes(brief.role);
  const outcomeFit = a.planner.outcomes.includes(brief.outcome);
  if (roleFit) score += 1;
  if (outcomeFit) score += 1;
  const kindText = a.type === 'booth' ? '공개 부스(제품·담당자 접점)' : '세션';
  if (roleFit && outcomeFit) reasons.push(`${ROLE_LABELS[brief.role]} 담당의 ${OUTCOME_LABELS[brief.outcome]} 목적에 맞는 ${kindText}입니다.`);
  else if (roleFit) reasons.push(`${ROLE_LABELS[brief.role]} 담당 관점에 맞는 ${kindText}입니다.`);
  else if (outcomeFit) reasons.push(`${OUTCOME_LABELS[brief.outcome]} 목적에 맞는 ${kindText}입니다.`);

  return { score, reasons, autoCandidate: overlap.length > 0 || related.length > 0, target };
}

function objectiveFor(a: Activity, brief: Brief) {
  const rank = a.planner.objectiveRank;
  return rank && rank > 1 ? brief.additionalObjectives?.[rank - 2] ?? brief : brief;
}

/** 부스는 고객이 원하는 다음 단계별 질문을 먼저 쓰고, 세션은 역할별 질문을 쓴다. */
export function questionFor(a: Activity, brief: Brief): string {
  return a.planner.question.byNextStep?.[objectiveFor(a, brief).nextStep] ?? a.planner.question[brief.role] ?? a.planner.question.default;
}
